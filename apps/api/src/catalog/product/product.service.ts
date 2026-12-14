import { ensureDecantVariant } from "./decant-variant";
import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import ExcelJS from "exceljs";
import { AttributeType, AttributeVariantMode, EstadoProforma, Prisma, UnidadVariante } from "@app/database";
import { getPagination, slugify } from "@app/shared";
import { PrismaService } from "../../common/prisma.service";
import { filtroProductoPorPalabras, palabrasBusqueda } from "../../common/busqueda";
import { rethrowPrismaError } from "../../common/prisma-errors";
import { deleteFromR2 } from "../../common/r2-storage";
import { CategoryService } from "../category/category.service";
import { AttributeService } from "../attribute/attribute.service";
import { SettingsService } from "../../settings/settings.service";
import { CreateProductDto } from "./dto/create-product.dto";
import { UpdateProductDto } from "./dto/update-product.dto";
import { ProductAttributeValueInputDto } from "./dto/product-attribute-value.dto";
import { CreateProductVariantDto, UpdateProductVariantDto } from "./dto/product-variant.dto";
import { CreateVariantOptionValueDto, UpdateVariantOptionValueDto } from "./dto/product-variant-option-value.dto";
import { generateUniqueEntityCode } from "../entity-code";
import { computeCatalogPrice, computeFinalBs, withPrice } from "../product-price";
import { expireFlashOffers } from "../expire-flash-offers";
import { transitoCompras } from "../../modules/almacenes/transito-compras.util";

const includeDetails = {
  brand: true,
  category: true,
  attributeValues: { include: { attribute: true, option: true } },
  variantOptionValues: { include: { attribute: true } },
  variants: {
    include: {
      options: { include: { optionValue: { include: { attribute: true } } } },
      // Solo lo necesario para sumar stockDisponible/stockReservado (ver withStock) — a diferencia
      // de browse.service.ts (catálogo público), acá SÍ se exponen las cantidades: es el panel admin.
      stock: { select: { cantidadFisica: true, cantidadReservada: true } },
    },
  },
} as const;

/** Suma el stock físico/reservado de TODAS las variantes y almacenes del producto — Productos y el
 * buscador de proformas solo necesitan un total a simple vista, no el desglose por almacén (que
 * recién importa al elegir almacén en la proforma). Saca el detalle crudo por variante antes de
 * responder, mismo criterio que browse.service.ts con hasStock. */
function withStock<T extends { variants: { stock: { cantidadFisica: number; cantidadReservada: number }[] }[] }>(product: T) {
  let disponible = 0;
  let reservado = 0;
  for (const variant of product.variants) {
    for (const s of variant.stock) {
      disponible += s.cantidadFisica - s.cantidadReservada;
      reservado += s.cantidadReservada;
    }
  }
  return {
    ...product,
    // Cada variante lleva SU stock (suma de sus almacenes): la fila de un producto con variantes de precio propio muestra
    // el de la variante elegida, no el total del producto.
    variants: product.variants.map(({ stock, ...rest }) => ({
      ...rest,
      stockDisponible: stock.reduce((n, s) => n + s.cantidadFisica - s.cantidadReservada, 0),
      stockReservado: stock.reduce((n, s) => n + s.cantidadReservada, 0),
    })),
    stockDisponible: disponible,
    stockReservado: reservado,
  };
}

/** Stock de un producto (todas sus variantes) y desglose por variante. */
export type StockProducto = {
  disponible: number;
  reservado: number;
  /** Lo que viaja y todavía no está apartado ni ligado a una nota (lo "disponible" de tránsito). */
  disponibleTransito: number;
  variantes: Record<string, { disponible: number; reservado: number; disponibleTransito: number }>;
};

export type AttributeValueWrite = {
  attributeId: string;
  valueText?: string;
  valueNumber?: number;
  valueBoolean?: boolean;
  optionId?: string;
};

@Injectable()
export class ProductService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly categories: CategoryService,
    private readonly attributes: AttributeService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * Valida que los atributos enviados pertenezcan a la categoría del producto (propios o
   * heredados de un ancestro), que estén los requeridos, y que el campo de valor usado coincida
   * con el `type` del atributo. Los atributos con variante (MULTI_VALUE o PRICED_VARIANT) no se
   * manejan acá: van por /products/:id/variant-options y /products/:id/variants. Público — lo
   * reusa product-import.service.ts para no duplicar esta validación al importar por planilla.
   */
  async buildAttributeValuesData(
    categoryId: string,
    inputs: ProductAttributeValueInputDto[] = [],
  ): Promise<AttributeValueWrite[]> {
    const definitions = await this.attributes.listForCategory(categoryId, true);
    const byId = new Map(definitions.map((attr) => [attr.id, attr]));

    const inputsByAttribute = new Map<string, ProductAttributeValueInputDto[]>();
    for (const input of inputs) {
      const list = inputsByAttribute.get(input.attributeId) ?? [];
      list.push(input);
      inputsByAttribute.set(input.attributeId, list);
    }

    for (const definition of definitions) {
      if (definition.variantMode !== AttributeVariantMode.NONE) continue;
      const provided = inputsByAttribute.get(definition.id) ?? [];
      if (definition.isRequired && provided.length === 0) {
        throw new BadRequestException(`Falta el atributo requerido '${definition.name}'.`);
      }
      if (!definition.allowMultiple && provided.length > 1) {
        throw new BadRequestException(`El atributo '${definition.name}' no admite más de un valor.`);
      }
    }

    const result: AttributeValueWrite[] = [];
    const seenOptionsByAttribute = new Map<string, Set<string>>();

    for (const input of inputs) {
      const definition = byId.get(input.attributeId);
      if (!definition) {
        throw new BadRequestException(
          `El atributo ${input.attributeId} no está definido para esta categoría ni sus categorías padre.`,
        );
      }
      if (definition.variantMode !== AttributeVariantMode.NONE) {
        throw new BadRequestException(
          `El atributo '${definition.name}' se administra por producto (POST /products/:id/variant-options), no en 'attributeValues'.`,
        );
      }

      switch (definition.type) {
        case AttributeType.TEXT:
          if (!input.valueText) {
            throw new BadRequestException(`El atributo '${definition.name}' requiere 'valueText'.`);
          }
          result.push({ attributeId: definition.id, valueText: input.valueText });
          break;
        case AttributeType.NUMBER:
          if (input.valueNumber === undefined) {
            throw new BadRequestException(`El atributo '${definition.name}' requiere 'valueNumber'.`);
          }
          result.push({ attributeId: definition.id, valueNumber: input.valueNumber });
          break;
        case AttributeType.BOOLEAN:
          if (input.valueBoolean === undefined) {
            throw new BadRequestException(`El atributo '${definition.name}' requiere 'valueBoolean'.`);
          }
          result.push({ attributeId: definition.id, valueBoolean: input.valueBoolean });
          break;
        case AttributeType.SELECT: {
          if (!input.optionId) {
            throw new BadRequestException(`El atributo '${definition.name}' requiere 'optionId'.`);
          }
          const validOption = definition.options.some((option) => option.id === input.optionId);
          if (!validOption) {
            throw new BadRequestException(`'optionId' inválido para el atributo '${definition.name}'.`);
          }
          const seen = seenOptionsByAttribute.get(definition.id) ?? new Set<string>();
          if (seen.has(input.optionId)) {
            throw new BadRequestException(`Valor repetido para el atributo '${definition.name}'.`);
          }
          seen.add(input.optionId);
          seenOptionsByAttribute.set(definition.id, seen);
          result.push({ attributeId: definition.id, optionId: input.optionId });
          break;
        }
      }
    }

    return result;
  }

  private async assertBrandExists(brandId: string) {
    const brand = await this.prisma.brand.findUnique({ where: { id: brandId } });
    if (!brand) {
      throw new BadRequestException(`brandId inválido: ${brandId}`);
    }
  }

  private generateProductCode() {
    return generateUniqueEntityCode(async (code) => {
      const existing = await this.prisma.product.findUnique({ where: { productCode: code }, select: { id: true } });
      return Boolean(existing);
    });
  }

  private generateVariantCode() {
    return generateUniqueEntityCode(async (code) => {
      const existing = await this.prisma.productVariant.findUnique({ where: { variantCode: code }, select: { id: true } });
      return Boolean(existing);
    });
  }

  /** Si la categoría (propia o heredada) tiene algún atributo con precio propio, el precio se carga por variante. */
  private async categoryHasPricedVariants(categoryId: string): Promise<boolean> {
    const definitions = await this.attributes.listForCategory(categoryId, true);
    return definitions.some((attr) => attr.variantMode === AttributeVariantMode.PRICED_VARIANT);
  }

  /**
   * Crea la única variante "default" de un producto sin atributos PRICED_VARIANT — sin ella, un
   * producto "simple" no tiene ningún ProductVariant al que Stock/Proformas puedan atarse. Copia los
   * precios del producto en ese momento (no se mantiene sincronizada después: el Product sigue siendo
   * la fuente de verdad para catálogo simple). No hace nada si el producto ya tiene alguna variante.
   */
  private async ensureDefaultVariant(
    tx: Prisma.TransactionClient,
    product: {
      id: string;
      purchasePrice: Prisma.Decimal | number;
      utility: Prisma.Decimal | number;
      discountBs: Prisma.Decimal | number;
    },
  ) {
    const existing = await tx.productVariant.findFirst({ where: { productId: product.id } });
    if (existing) return;
    const variantCode = await this.generateVariantCode();
    await tx.productVariant.create({
      data: {
        productId: product.id,
        variantCode,
        purchasePrice: product.purchasePrice,
        utility: product.utility,
        discountBs: product.discountBs,
        isDefault: true,
      },
    });
  }

  async create(dto: CreateProductDto) {
    await this.categories.findOne(dto.categoryId);
    if (dto.brandId) {
      await this.assertBrandExists(dto.brandId);
    }

    const hasPricedVariants = await this.categoryHasPricedVariants(dto.categoryId);
    if (!hasPricedVariants && dto.purchasePrice === undefined) {
      throw new BadRequestException(
        "El precio de compra es obligatorio (esta categoría no tiene atributos con precio propio).",
      );
    }

    const attributeValuesData = await this.buildAttributeValuesData(dto.categoryId, dto.attributeValues);
    const productCode = await this.generateProductCode();
    // El código va de sufijo para garantizar que sea único sin reintentos — nunca se regenera
    // después aunque cambie el nombre, para que la URL pública (/producto/[slug]) no se rompa.
    const slug = `${slugify(dto.name)}-${productCode.toLowerCase()}`;

    try {
      const product = await this.prisma.$transaction(async (tx) => {
        const created = await tx.product.create({
          data: {
            name: dto.name,
            slug,
            productCode,
            purchasePrice: dto.purchasePrice ?? 0,
            utility: dto.utility ?? 0,
            discountBs: dto.discountBs ?? 0,
            brandId: dto.brandId,
            categoryId: dto.categoryId,
            ofertaFlashHasta: dto.ofertaFlashHasta,
            descripcion: dto.descripcion?.trim() || null,
            attributeValues: { create: attributeValuesData },
          },
        });

        if (!hasPricedVariants) {
          await this.ensureDefaultVariant(tx, created);
        }
        // Perfumes (categorías con "Permite decants"): nacen con su variante Decants, sin presentaciones todavía.
        await ensureDecantVariant(tx, created.id, created.categoryId);

        return tx.product.findUniqueOrThrow({ where: { id: created.id }, include: includeDetails });
      });
      return withStock(withPrice(product, await this.settings.getExchangeRate()));
    } catch (error) {
      rethrowPrismaError(error, "Producto");
    }
  }

  /** `orden=nombre`: alfabético por producto (y marca como desempate); sin él, los más recientes primero. */
  async findAll(query: { page?: string; pageSize?: string; categoryId?: string; brandId?: string; search?: string; orden?: string }) {
    await expireFlashOffers(this.prisma);

    const { page, pageSize, skip, take } = getPagination({
      page: query.page ?? "1",
      pageSize: query.pageSize ?? "20",
    });
    // Igual que browse.service.ts: categoryId puede ser una categoría raíz con subcategorías (los
    // productos nunca cuelgan directo de una raíz que tenga hijas), así que se expande a sí misma +
    // descendientes en vez de un match exacto.
    const categoryIds = query.categoryId ? await this.categories.getDescendantIds(query.categoryId) : undefined;
    // Por palabra (no la frase completa contra un solo campo): así "haramain amber" encuentra el
    // producto "Amber Oud" de la marca "Al Haramain" aunque ninguna palabra sola esté completa ni en
    // el nombre ni en la marca — cada palabra exige su propio match (nombre, código o marca), todas
    // las palabras en AND entre sí. Mismo criterio que CatalogBrowseService.findProducts.
    const searchWords = palabrasBusqueda(query.search);
    const where: Prisma.ProductWhereInput = {
      categoryId: categoryIds ? { in: categoryIds } : undefined,
      brandId: query.brandId,
      ...(searchWords.length > 0
        ? {
            AND: filtroProductoPorPalabras(searchWords),
          }
        : {}),
    };

    const [items, total, exchangeRate] = await Promise.all([
      this.prisma.product.findMany({
        where,
        skip,
        take,
        orderBy: query.orden === "nombre" ? [{ nameSearch: "asc" }, { brand: { nameSearch: "asc" } }, { id: "asc" }] : { createdAt: "desc" },
        include: includeDetails,
      }),
      this.prisma.product.count({ where }),
      this.settings.getExchangeRate(),
    ]);

    return { items: items.map((item) => withStock(withPrice(item, exchangeRate))), total, page, pageSize };
  }

  async findOne(id: string) {
    await expireFlashOffers(this.prisma);
    const product = await this.prisma.product.findUnique({ where: { id }, include: includeDetails });
    if (!product) {
      throw new NotFoundException("Producto no encontrado.");
    }
    return withStock(withPrice(product, await this.settings.getExchangeRate()));
  }

  /** Una hoja por categoría EXACTA (no por raíz — dos subcategorías de una misma raíz pueden tener
   * atributos propios distintos entre sí, mismo criterio que la tabla de Productos del panel cuando
   * una búsqueda mezcla categorías, ver ProductsPage.productGroups), cada una ordenada de más nuevo
   * a más antiguo. Columnas: Código, Marca, Nombre, los atributos con precio propio de esa categoría
   * (ej. Tamaño) + el Precio Final Bs de esa variante puntual, y por último los atributos "normales"
   * (NONE + MULTI_VALUE, ej. Concentración/Acordes). Un producto con variantes con precio propio
   * ocupa una fila por variante (cada una con su propio valor de atributo y su propio precio) — uno
   * sin eso ocupa una sola fila, con esas columnas en blanco. */
  async exportToExcel(): Promise<Buffer> {
    const exchangeRate = await this.settings.getExchangeRate();
    const products = await this.prisma.product.findMany({
      select: {
        productCode: true,
        name: true,
        brand: { select: { name: true } },
        category: {
          select: {
            id: true,
            name: true,
            orden: true,
            parentId: true,
            logisticsCost: true,
            shippingCost: true,
            securityCost: true,
            logisticsCostMay: true,
            shippingCostMay: true,
            securityCostMay: true,
            parent: { select: { name: true, orden: true } },
          },
        },
        attributeValues: { include: { attribute: true, option: true } },
        variantOptionValues: { include: { attribute: true } },
        variants: {
          select: {
            purchasePrice: true,
            utility: true,
            discountBs: true,
            options: { include: { optionValue: { include: { attribute: true } } } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    type Row = {
      codigo: string;
      marca: string;
      nombre: string;
      pricedAttrs: Map<string, string>;
      finalPriceBs: number | null;
      normalAttrs: Map<string, string>;
    };
    type SheetBucket = {
      label: string;
      rootOrden: number;
      // "" para la hoja de la categoría raíz en sí (productos cargados directo ahí, sin subcategoría)
      // — así ordena antes que sus propias subcategorías (ver el sort más abajo), nunca por su nombre.
      subName: string;
      rows: Row[];
      // nombre de atributo -> `orden` (campo del propio Attribute), por separado para cada grupo de
      // columnas — cada hoja arma su propio orden según lo que sus productos realmente usan, no el
      // de las demás categorías.
      pricedColumnOrder: Map<string, number>;
      normalColumnOrder: Map<string, number>;
    };

    const sheets = new Map<string, SheetBucket>();

    for (const product of products) {
      const cat = product.category;
      const root = cat.parentId ? cat.parent! : cat;
      let bucket = sheets.get(cat.id);
      if (!bucket) {
        bucket = {
          label: cat.parentId ? `${root.name} - ${cat.name}` : cat.name,
          rootOrden: root.orden,
          subName: cat.parentId ? cat.name : "",
          rows: [],
          pricedColumnOrder: new Map(),
          normalColumnOrder: new Map(),
        };
        sheets.set(cat.id, bucket);
      }

      // Atributos "normales" del producto (NONE desde attributeValues + MULTI_VALUE desde
      // variantOptionValues, igual que antes) — compartidos por todas las filas/variantes de este
      // mismo producto, así que se calculan una sola vez acá afuera.
      const normalAttrs = new Map<string, string>();
      for (const pv of product.attributeValues) {
        const valor = pv.option
          ? pv.option.value
          : pv.valueText !== null
            ? pv.valueText
            : pv.valueNumber !== null
              ? pv.valueNumber.toString()
              : pv.valueBoolean !== null
                ? pv.valueBoolean
                  ? "Sí"
                  : "No"
                : "";
        const existing = normalAttrs.get(pv.attribute.name);
        normalAttrs.set(pv.attribute.name, existing ? `${existing}, ${valor}` : valor);
        if (!bucket.normalColumnOrder.has(pv.attribute.name)) bucket.normalColumnOrder.set(pv.attribute.name, pv.attribute.orden);
      }
      for (const v of product.variantOptionValues) {
        if (v.attribute.variantMode !== AttributeVariantMode.MULTI_VALUE) continue;
        const existing = normalAttrs.get(v.attribute.name);
        normalAttrs.set(v.attribute.name, existing ? `${existing}, ${v.value}` : v.value);
        if (!bucket.normalColumnOrder.has(v.attribute.name)) bucket.normalColumnOrder.set(v.attribute.name, v.attribute.orden);
      }

      // Variantes reales con precio propio (options no vacío) — la variante "default" auto-provista
      // de un producto sin atributos con precio propio tiene options:[], así que queda afuera sola.
      const pricedVariants = product.variants.filter((v) => v.options.length > 0);

      if (pricedVariants.length === 0) {
        bucket.rows.push({
          codigo: product.productCode,
          marca: product.brand?.name ?? "",
          nombre: product.name,
          pricedAttrs: new Map(),
          finalPriceBs: null,
          normalAttrs,
        });
        continue;
      }

      for (const variant of pricedVariants) {
        const pricedAttrs = new Map<string, string>();
        for (const opt of variant.options) {
          const attr = opt.optionValue.attribute;
          pricedAttrs.set(attr.name, opt.optionValue.value);
          if (!bucket.pricedColumnOrder.has(attr.name)) bucket.pricedColumnOrder.set(attr.name, attr.orden);
        }
        const priceUsd = computeCatalogPrice(variant.purchasePrice, variant.utility, cat);
        const finalPriceBs = computeFinalBs(priceUsd, variant.discountBs, exchangeRate);
        bucket.rows.push({
          codigo: product.productCode,
          marca: product.brand?.name ?? "",
          nombre: product.name,
          pricedAttrs,
          finalPriceBs,
          normalAttrs,
        });
      }
    }

    const wb = new ExcelJS.Workbook();
    wb.creator = "Ethereal Scents";
    wb.created = new Date();

    const usedSheetNames = new Set<string>();
    function sheetName(label: string): string {
      const base = (label.replace(/[:\\/?*[\]]/g, "-").trim() || "Hoja").slice(0, 31);
      let name = base;
      for (let i = 2; usedSheetNames.has(name.toLowerCase()); i++) {
        const suffix = ` (${i})`;
        name = `${base.slice(0, 31 - suffix.length)}${suffix}`;
      }
      usedSheetNames.add(name.toLowerCase());
      return name;
    }

    const orderedBuckets = Array.from(sheets.values()).sort(
      (a, b) => a.rootOrden - b.rootOrden || a.subName.localeCompare(b.subName),
    );

    for (const bucket of orderedBuckets) {
      const pricedAttrNames = Array.from(bucket.pricedColumnOrder.keys()).sort(
        (a, b) => bucket.pricedColumnOrder.get(a)! - bucket.pricedColumnOrder.get(b)! || a.localeCompare(b),
      );
      const normalAttrNames = Array.from(bucket.normalColumnOrder.keys()).sort(
        (a, b) => bucket.normalColumnOrder.get(a)! - bucket.normalColumnOrder.get(b)! || a.localeCompare(b),
      );

      const sheet = wb.addWorksheet(sheetName(bucket.label));
      sheet.columns = [
        { header: "Código de producto", key: "codigo", width: 20 },
        { header: "Marca", key: "marca", width: 22 },
        { header: "Nombre", key: "nombre", width: 45 },
        // Claves sintéticas (pattr_0, nattr_0...) en vez del nombre del atributo tal cual: evita que
        // uno coincida por casualidad con una de las claves fijas de arriba (ej. uno llamado "Nombre").
        ...pricedAttrNames.map((name, i) => ({ header: name, key: `pattr_${i}`, width: 18 })),
        ...(pricedAttrNames.length > 0 ? [{ header: "Precio Final Bs", key: "precioFinalBs", width: 16 }] : []),
        ...normalAttrNames.map((name, i) => ({ header: name, key: `nattr_${i}`, width: 22 })),
      ];
      sheet.getRow(1).font = { bold: true };
      sheet.getRow(1).eachCell((cell) => (cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8E6F7" } }));
      sheet.views = [{ state: "frozen", ySplit: 1 }];

      for (const row of bucket.rows) {
        const rowData: Record<string, string | number> = { codigo: row.codigo, marca: row.marca, nombre: row.nombre };
        pricedAttrNames.forEach((name, i) => {
          rowData[`pattr_${i}`] = row.pricedAttrs.get(name) ?? "";
        });
        if (pricedAttrNames.length > 0) rowData.precioFinalBs = row.finalPriceBs ?? "";
        normalAttrNames.forEach((name, i) => {
          rowData[`nattr_${i}`] = row.normalAttrs.get(name) ?? "";
        });
        sheet.addRow(rowData);
      }
    }

    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  /** La tabla de Productos del panel lista vía /catalog/products (público, sin cantidades — ver
   * finalizeProduct en browse.service.ts), así que el stock real de esos productos se pide aparte,
   * acá, autenticado. Misma suma que `withStock`: todas las variantes y almacenes de cada producto. */
  async stockSummary(productIds: string[]): Promise<Record<string, StockProducto>> {
    const result: Record<string, StockProducto> = {};
    for (const id of productIds) result[id] = { disponible: 0, reservado: 0, disponibleTransito: 0, variantes: {} };
    if (productIds.length === 0) return result;

    const rows = await this.prisma.stock.findMany({
      where: { variante: { productId: { in: productIds } } },
      select: {
        varianteId: true,
        cantidadFisica: true,
        cantidadReservada: true,
        cantidadReservadaTransito: true,
        variante: { select: { productId: true } },
      },
    });
    // Reservado de tránsito por variante: lo apartado por ventas (en Stock) + lo ligado a notas (en las compras).
    const reservadoTransito = new Map<string, number>();
    for (const row of rows) {
      const entry = result[row.variante.productId];
      if (!entry) continue;
      const disponible = row.cantidadFisica - row.cantidadReservada;
      entry.disponible += disponible;
      entry.reservado += row.cantidadReservada;
      // También por variante: la tabla muestra el stock de la variante elegida en cada fila.
      const v = (entry.variantes[row.varianteId] ??= { disponible: 0, reservado: 0, disponibleTransito: 0 });
      v.disponible += disponible;
      v.reservado += row.cantidadReservada;
      reservadoTransito.set(row.varianteId, (reservadoTransito.get(row.varianteId) ?? 0) + row.cantidadReservadaTransito);
    }

    const variantes = await this.prisma.productVariant.findMany({ where: { productId: { in: productIds } }, select: { id: true, productId: true } });
    const productoDe = new Map(variantes.map((v) => [v.id, v.productId]));
    const enTransito = new Map<string, { total: number; ligado: number }>();
    for (const t of await transitoCompras(this.prisma, { varianteIds: variantes.map((v) => v.id) })) {
      const acc = enTransito.get(t.varianteId) ?? { total: 0, ligado: 0 };
      acc.total += t.total;
      acc.ligado += t.ligado;
      enTransito.set(t.varianteId, acc);
    }
    for (const [varianteId, t] of enTransito) {
      const entry = result[productoDe.get(varianteId) ?? ""];
      if (!entry) continue;
      const libre = Math.max(0, t.total - t.ligado - (reservadoTransito.get(varianteId) ?? 0));
      entry.disponibleTransito += libre;
      const v = (entry.variantes[varianteId] ??= { disponible: 0, reservado: 0, disponibleTransito: 0 });
      v.disponibleTransito += libre;
    }
    return result;
  }

  async update(id: string, dto: UpdateProductDto) {
    const existing = await this.findOne(id);

    if (dto.brandId) {
      await this.assertBrandExists(dto.brandId);
    }
    if (dto.categoryId) {
      await this.categories.findOne(dto.categoryId);
    }

    const categoryId = dto.categoryId ?? existing.categoryId;
    const categoryChanged = dto.categoryId !== undefined && dto.categoryId !== existing.categoryId;

    const hasPricedVariants = await this.categoryHasPricedVariants(categoryId);
    const resultingPurchasePrice = dto.purchasePrice ?? Number(existing.purchasePrice);
    if (!hasPricedVariants && !resultingPurchasePrice) {
      throw new BadRequestException(
        "El precio de compra es obligatorio (esta categoría no tiene atributos con precio propio).",
      );
    }

    // Al cambiar de subcategoría (ej. Diseñador → Nicho) los atributos heredados de la categoría raíz
    // (Acordes, tamaños con precio, etc.) siguen aplicando: solo se descarta lo atado a atributos que
    // la categoría nueva ya no tiene.
    let newAttributeIds = new Set<string>();
    let variantsStillApply = true;
    if (categoryChanged) {
      const [oldDefs, newDefs] = await Promise.all([
        this.attributes.listForCategory(existing.categoryId, true),
        this.attributes.listForCategory(categoryId, true),
      ]);
      newAttributeIds = new Set(newDefs.map((attr) => attr.id));
      const priced = (defs: typeof oldDefs) =>
        defs
          .filter((attr) => attr.variantMode === AttributeVariantMode.PRICED_VARIANT)
          .map((attr) => attr.id)
          .sort()
          .join(",");
      variantsStillApply = priced(oldDefs) === priced(newDefs);
    }

    let attributeValuesData: AttributeValueWrite[] | undefined;
    if (dto.attributeValues !== undefined) {
      attributeValuesData = await this.buildAttributeValuesData(categoryId, dto.attributeValues);
    }

    try {
      const product = await this.prisma.$transaction(async (tx) => {
        if (attributeValuesData) {
          await tx.productAttributeValue.deleteMany({ where: { productId: id } });
          if (attributeValuesData.length > 0) {
            await tx.productAttributeValue.createMany({
              data: attributeValuesData.map((value) => ({ ...value, productId: id })),
            });
          }
        } else if (categoryChanged) {
          await tx.productAttributeValue.deleteMany({
            where: { productId: id, attributeId: { notIn: [...newAttributeIds] } },
          });
        }
        if (categoryChanged) {
          if (variantsStillApply) {
            // Mismas variantes con precio: se conservan; solo se van los valores de atributos que ya no existen.
            await tx.productVariantOptionValue.deleteMany({
              where: { productId: id, attributeId: { notIn: [...newAttributeIds] } },
            });
          } else {
            // Cambia el conjunto de atributos con precio propio: las variantes ya no son válidas.
            await tx.productVariant.deleteMany({ where: { productId: id } });
            await tx.productVariantOptionValue.deleteMany({ where: { productId: id } });
          }
        }

        const updated = await tx.product.update({
          where: { id },
          data: {
            name: dto.name,
            purchasePrice: dto.purchasePrice,
            utility: dto.utility,
            discountBs: dto.discountBs,
            brandId: dto.brandId,
            categoryId: dto.categoryId,
            ofertaFlashHasta: dto.ofertaFlashHasta,
            descripcion: dto.descripcion === undefined ? undefined : dto.descripcion?.trim() || null,
          },
        });

        // La categoría nueva no tiene variantes con precio propio: sin esto, el producto se queda sin
        // ningún ProductVariant tras el deleteMany de arriba.
        if (categoryChanged && !variantsStillApply && !hasPricedVariants) {
          await this.ensureDefaultVariant(tx, updated);
        }

        return tx.product.findUniqueOrThrow({ where: { id }, include: includeDetails });
      });

      // Best-effort: las variantes borradas por el cambio de categoría (arriba) pueden haber tenido
      // imagen propia — no dejar huérfanos en R2.
      if (categoryChanged && !variantsStillApply) {
        for (const variant of existing.variants) {
          if (!variant.imageUrl) continue;
          await deleteFromR2(variant.imageUrl).catch(() => {});
        }
      }

      return withStock(withPrice(product, await this.settings.getExchangeRate()));
    } catch (error) {
      rethrowPrismaError(error, "Producto");
    }
  }

  async setImage(id: string, file: Express.Multer.File) {
    const existing = await this.findOne(id);

    try {
      const updated = await this.prisma.product.update({
        where: { id },
        // file.filename ya es la URL pública completa de R2 (ver WebpUploadInterceptor).
        data: { imageUrl: file.filename },
        include: includeDetails,
      });

      // Best-effort: borra el archivo anterior para no acumular huérfanos en R2.
      if (existing.imageUrl) {
        await deleteFromR2(existing.imageUrl).catch(() => {});
      }

      return withStock(withPrice(updated, await this.settings.getExchangeRate()));
    } catch (error) {
      rethrowPrismaError(error, "Producto");
    }
  }

  /** Solo variantes unidad=PZA — las ML se venden a través de sus PresentacionVenta, no tiene
   * sentido identificarlas con una imagen propia. */
  async setVariantImage(productId: string, variantId: string, file: Express.Multer.File) {
    const product = await this.findOne(productId);
    const variant = product.variants.find((v) => v.id === variantId);
    if (!variant) {
      throw new NotFoundException("Variante no encontrada.");
    }
    if (variant.unidad !== UnidadVariante.PZA) {
      throw new BadRequestException("Solo las variantes unidad=PZA pueden tener una imagen propia.");
    }

    try {
      await this.prisma.productVariant.update({
        where: { id: variantId },
        // file.filename ya es la URL pública completa de R2 (ver WebpUploadInterceptor).
        data: { imageUrl: file.filename },
      });

      // Best-effort: borra el archivo anterior para no acumular huérfanos en R2.
      if (variant.imageUrl) {
        await deleteFromR2(variant.imageUrl).catch(() => {});
      }

      return this.findOne(productId);
    } catch (error) {
      rethrowPrismaError(error, "Variante de producto");
    }
  }

  /**
   * Valida las opciones (ids de ProductVariantOptionValue) de una variante con precio propio: cada
   * valor debe ser propio de ESTE producto y pertenecer a un atributo PRICED_VARIANT de su
   * categoría, y no puede repetirse el atributo dentro de la misma variante.
   */
  private async buildVariantOptions(productId: string, categoryId: string, optionValueIds: string[]) {
    if (optionValueIds.length === 0) {
      throw new BadRequestException("Una variante necesita al menos un valor de atributo con precio propio.");
    }

    const definitions = await this.attributes.listForCategory(categoryId, true);
    const pricedVariantIds = new Set(
      definitions.filter((attr) => attr.variantMode === AttributeVariantMode.PRICED_VARIANT).map((attr) => attr.id),
    );

    const values = await this.prisma.productVariantOptionValue.findMany({
      where: { id: { in: optionValueIds }, productId },
    });
    const byId = new Map(values.map((value) => [value.id, value]));

    const seenAttributes = new Set<string>();
    for (const optionValueId of optionValueIds) {
      const value = byId.get(optionValueId);
      if (!value || !pricedVariantIds.has(value.attributeId)) {
        throw new BadRequestException(
          `optionValueId inválido: ${optionValueId} no es un valor con precio propio de este producto.`,
        );
      }
      if (seenAttributes.has(value.attributeId)) {
        throw new BadRequestException("No puede repetirse el mismo atributo dentro de una variante.");
      }
      seenAttributes.add(value.attributeId);
    }

    return optionValueIds.map((optionValueId) => ({ optionValueId }));
  }

  /** Ninguna otra variante del producto puede tener exactamente la misma combinación de valores. */
  private async assertVariantCombinationIsUnique(
    productId: string,
    optionValueIds: string[],
    excludeVariantId?: string,
  ) {
    const existingVariants = await this.prisma.productVariant.findMany({
      where: { productId, id: excludeVariantId ? { not: excludeVariantId } : undefined },
      include: { options: true },
    });

    const key = (ids: string[]) => [...ids].sort().join("|");
    const newKey = key(optionValueIds);

    const clash = existingVariants.some((variant) => key(variant.options.map((o) => o.optionValueId)) === newKey);
    if (clash) {
      throw new BadRequestException("Ya existe una variante con esa misma combinación de valores.");
    }
  }

  /** La unidad ML (decants) solo existe en categorías con "Permite decants", propio o heredado de una categoría padre. */
  private async assertCategoriaPermiteDecants(categoryId: string) {
    let id: string | null = categoryId;
    while (id) {
      const cat: { permiteDecants: boolean; parentId: string | null } | null = await this.prisma.category.findUnique({
        where: { id },
        select: { permiteDecants: true, parentId: true },
      });
      if (!cat) break;
      if (cat.permiteDecants) return;
      id = cat.parentId;
    }
    throw new BadRequestException("Esta categoría no permite decants (unidad ML). Actívalo en la categoría primero.");
  }

  async createVariant(productId: string, dto: CreateProductVariantDto) {
    const product = await this.findOne(productId);
    const esMl = dto.unidad === UnidadVariante.ML;
    if (esMl) {
      await this.assertCategoriaPermiteDecants(product.categoryId);
      if (product.variants.some((v) => v.unidad === UnidadVariante.ML)) {
        throw new BadRequestException("Este producto ya tiene su variante Decants.");
      }
    }
    const options = await this.buildVariantOptions(productId, product.categoryId, dto.optionValueIds);
    await this.assertVariantCombinationIsUnique(productId, dto.optionValueIds);
    const variantCode = await this.generateVariantCode();

    try {
      await this.prisma.productVariant.create({
        data: {
          productId,
          variantCode,
          // Una variante en ml no lleva precios propios: su costo sale de los frascos convertidos y su precio de cada presentación.
          purchasePrice: esMl ? 0 : dto.purchasePrice!,
          utility: esMl ? 0 : (dto.utility ?? 0),
          discountBs: esMl ? 0 : (dto.discountBs ?? 0),
          unidad: dto.unidad ?? UnidadVariante.PZA,
          estado: dto.estado,
          options: { create: options },
        },
      });
      return this.findOne(productId);
    } catch (error) {
      rethrowPrismaError(error, "Variante de producto");
    }
  }

  async updateVariant(productId: string, variantId: string, dto: UpdateProductVariantDto) {
    const product = await this.findOne(productId);
    const variant = product.variants.find((v) => v.id === variantId);
    if (!variant) {
      throw new NotFoundException("Variante no encontrada.");
    }

    let options: { optionValueId: string }[] | undefined;
    if (dto.optionValueIds) {
      options = await this.buildVariantOptions(productId, product.categoryId, dto.optionValueIds);
      await this.assertVariantCombinationIsUnique(productId, dto.optionValueIds, variantId);
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        if (options) {
          await tx.productVariantOption.deleteMany({ where: { variantId } });
          await tx.productVariantOption.createMany({ data: options.map((o) => ({ ...o, variantId })) });
        }
        await tx.productVariant.update({
          where: { id: variantId },
          data: {
            purchasePrice: dto.purchasePrice,
            utility: dto.utility,
            discountBs: dto.discountBs,
            estado: dto.estado,
            ofertaFlashHasta: dto.ofertaFlashHasta,
          },
        });
      });
      return this.findOne(productId);
    } catch (error) {
      rethrowPrismaError(error, "Variante de producto");
    }
  }

  async removeVariant(productId: string, variantId: string) {
    const product = await this.findOne(productId);
    const variant = product.variants.find((v) => v.id === variantId);
    if (!variant) {
      throw new NotFoundException("Variante no encontrada.");
    }
    if (variant.unidad === UnidadVariante.ML) {
      throw new BadRequestException("La variante Decants es parte del perfume y no se elimina: para dejar de vender decants, desactiva sus presentaciones.");
    }
    try {
      await this.prisma.productVariant.delete({ where: { id: variantId } });
      if (variant.imageUrl) {
        await deleteFromR2(variant.imageUrl).catch(() => {});
      }
    } catch (error) {
      rethrowPrismaError(error, "Variante de producto");
    }
  }

  /** El atributo debe ser MULTI_VALUE o PRICED_VARIANT de la categoría del producto (propia o heredada). */
  private async assertVariantAttribute(categoryId: string, attributeId: string) {
    const definitions = await this.attributes.listForCategory(categoryId, true);
    const definition = definitions.find((attr) => attr.id === attributeId);
    if (!definition || definition.variantMode === AttributeVariantMode.NONE) {
      throw new BadRequestException(
        `El atributo ${attributeId} no es un atributo con variantes (múltiple o con precio propio) de esta categoría.`,
      );
    }
    return definition;
  }

  private async getVariantOptionValueOrThrow(productId: string, optionValueId: string) {
    const value = await this.prisma.productVariantOptionValue.findFirst({ where: { id: optionValueId, productId } });
    if (!value) {
      throw new NotFoundException("Valor de variante no encontrado.");
    }
    return value;
  }

  /** Agrega un valor propio del producto para un atributo MULTI_VALUE o PRICED_VARIANT (ej. un sabor o un tamaño). */
  async addVariantOptionValue(productId: string, dto: CreateVariantOptionValueDto) {
    const product = await this.findOne(productId);
    await this.assertVariantAttribute(product.categoryId, dto.attributeId);
    try {
      await this.prisma.productVariantOptionValue.create({
        data: { productId, attributeId: dto.attributeId, value: dto.value },
      });
      return this.findOne(productId);
    } catch (error) {
      rethrowPrismaError(error, "Valor de variante");
    }
  }

  async updateVariantOptionValue(productId: string, optionValueId: string, dto: UpdateVariantOptionValueDto) {
    await this.getVariantOptionValueOrThrow(productId, optionValueId);
    try {
      await this.prisma.productVariantOptionValue.update({ where: { id: optionValueId }, data: { value: dto.value } });
      return this.findOne(productId);
    } catch (error) {
      rethrowPrismaError(error, "Valor de variante");
    }
  }

  async removeVariantOptionValue(productId: string, optionValueId: string) {
    await this.getVariantOptionValueOrThrow(productId, optionValueId);
    const usedByVariant = await this.prisma.productVariantOption.findFirst({ where: { optionValueId } });
    if (usedByVariant) {
      throw new BadRequestException(
        "No se puede eliminar: este valor está siendo usado por una variante del producto. Eliminá primero esa variante.",
      );
    }
    try {
      await this.prisma.productVariantOptionValue.delete({ where: { id: optionValueId } });
    } catch (error) {
      rethrowPrismaError(error, "Valor de variante");
    }
  }

  /**
   * Qué impide borrar un producto: notas vivas, stock, lotes, combos, movimientos, solicitudes, envíos... y las notas anuladas que lo
   * incluyen (que se pueden eliminar desde Registros). `puede` = lo único que lo usa son notas anuladas (o nada); sirve para decirle
   * a quien intenta borrarlo qué le falta hacer.
   */
  async analizarEliminacion(id: string) {
    const product = await this.findOne(id);
    const varianteIds = product.variants.map((v) => v.id);
    const porVariante = { varianteId: { in: varianteIds } };

    const [detalles, stockConDatos, lotes, combos, presentaciones, traspasos, probadores, decants, recepciones, solicitudes] = await Promise.all([
      this.prisma.proformaDetalle.findMany({
        where: porVariante,
        select: { id: true, proforma: { select: { id: true, codigo: true, tipo: true, estado: true } } },
      }),
      this.prisma.stock.count({
        where: { ...porVariante, OR: [{ cantidadFisica: { gt: 0 } }, { cantidadReservada: { gt: 0 } }, { cantidadEnTransito: { gt: 0 } }, { cantidadReservadaTransito: { gt: 0 } }] },
      }),
      this.prisma.loteCompra.count({ where: porVariante }),
      this.prisma.comboItem.count({ where: porVariante }),
      this.prisma.presentacionVenta.count({ where: porVariante }),
      this.prisma.traspasoAlmacen.count({ where: porVariante }),
      this.prisma.movimientoProbador.count({ where: porVariante }),
      this.prisma.movimientoDecant.count({ where: porVariante }),
      this.prisma.envioRecepcionItem.count({ where: { varianteRecibidaId: { in: varianteIds } } }),
      this.prisma.solicitudStockLinea.count({ where: porVariante }),
    ]);

    const vivas = detalles.filter((d) => d.proforma.estado !== EstadoProforma.ANULADA);
    const anuladas = detalles.filter((d) => d.proforma.estado === EstadoProforma.ANULADA);
    // Una compra anulada cuya línea llegó a estar en un envío no se puede limpiar (el envío guarda la referencia).
    const enEnvio = anuladas.length > 0 ? await this.prisma.envioItem.count({ where: { compraDetalleId: { in: anuladas.map((d) => d.id) } } }) : 0;

    const codigos = (lista: typeof vivas) => Array.from(new Set(lista.map((d) => d.proforma.codigo))).slice(0, 5).join(", ");
    const bloqueos: string[] = [];
    if (vivas.length > 0) bloqueos.push(`Está en ${new Set(vivas.map((d) => d.proforma.id)).size} nota(s) que no están anuladas (${codigos(vivas)}).`);
    if (stockConDatos > 0) bloqueos.push("Tiene stock, reservas o mercadería en camino.");
    if (lotes > 0) bloqueos.push("Tiene lotes de compra (historial de costos).");
    if (combos > 0) bloqueos.push("Forma parte de uno o más combos.");
    if (presentaciones > 0) bloqueos.push("Tiene presentaciones de decants.");
    if (traspasos > 0 || probadores > 0 || decants > 0) bloqueos.push("Tiene movimientos de traspaso, probador o decants.");
    if (recepciones > 0) bloqueos.push("Aparece en recepciones de envíos.");
    if (solicitudes > 0) bloqueos.push("Está en solicitudes de stock.");
    if (enEnvio > 0) bloqueos.push("Una compra anulada que lo incluye estuvo en un envío.");

    const porNota = new Map<string, { id: string; codigo: string; tipo: string; lineas: number }>();
    for (const d of anuladas) {
      const nota = porNota.get(d.proforma.id) ?? { id: d.proforma.id, codigo: d.proforma.codigo, tipo: d.proforma.tipo, lineas: 0 };
      nota.lineas += 1;
      porNota.set(d.proforma.id, nota);
    }

    return {
      producto: { id: product.id, name: product.name },
      variantes: varianteIds.length,
      puede: bloqueos.length === 0,
      bloqueos,
      notasAnuladas: Array.from(porNota.values()),
    };
  }

  /** Elimina el producto. Si no se puede, explica por qué (qué lo usa) en lugar del aviso genérico. */
  async remove(id: string) {
    const existing = await this.findOne(id);
    const imageUrls = [existing.imageUrl, ...existing.variants.map((v) => v.imageUrl)].filter((url): url is string => Boolean(url));

    try {
      await this.prisma.$transaction(async (tx) => {
        // Las filas de stock en cero (se crean al reservar y quedan vacías al anular o entregar) son solo contadores: estorbarían el
        // borrado sin guardar nada. Si el borrado falla, la transacción las devuelve.
        await tx.stock.deleteMany({
          where: {
            variante: { productId: id },
            cantidadFisica: 0,
            cantidadReservada: 0,
            cantidadEnTransito: 0,
            cantidadReservadaTransito: 0,
          },
        });
        await tx.product.delete({ where: { id } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2003") {
        const analisis = await this.analizarEliminacion(id);
        if (analisis.puede && analisis.notasAnuladas.length > 0) {
          throw new ConflictException(
            `No se puede eliminar: solo lo usan notas anuladas (${analisis.notasAnuladas.map((n) => n.codigo).join(", ")}). Elimina primero esas notas desde Registros (filtro Anuladas) y vuelve a intentarlo.`,
          );
        }
        if (analisis.bloqueos.length > 0) throw new ConflictException(`No se puede eliminar el producto. ${analisis.bloqueos.join(" ")}`);
      }
      rethrowPrismaError(error, "Producto");
    }

    for (const imageUrl of imageUrls) {
      await deleteFromR2(imageUrl).catch(() => {});
    }
  }
}
