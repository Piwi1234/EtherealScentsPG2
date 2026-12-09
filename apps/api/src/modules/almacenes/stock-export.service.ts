import { tipoCambioDeLote } from "./lote-tipo-cambio";
import { Injectable } from "@nestjs/common";
import ExcelJS from "exceljs";
import { AttributeVariantMode, Prisma } from "@app/database";
import { PrismaService } from "../../common/prisma.service";
import { SettingsService } from "../../settings/settings.service";
import { computeCatalogPrice, computeFinalBs } from "../../catalog/product-price";
import { transitoCompras } from "./transito-compras.util";
import { precioFinalPresentacionBs } from "../../catalog/product/presentacion-precio";

const HEADER_FILL: ExcelJS.Fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE8E6F7" } };

const varianteProductInclude = {
  select: {
    name: true,
    productCode: true,
    brand: { select: { name: true } },
    category: {
      select: { id: true, name: true, parentId: true, logisticsCost: true, shippingCost: true, securityCost: true },
    },
    attributeValues: { include: { attribute: true, option: true } },
    variantOptionValues: { include: { attribute: true } },
  },
} as const;

const stockInclude = {
  variante: {
    select: {
      id: true,
      unidad: true,
      purchasePrice: true,
      utility: true,
      discountBs: true,
      product: varianteProductInclude,
      options: { include: { optionValue: { include: { attribute: true } } } },
      // Decants (unidad ML): lo que se vende de esos ml, con su precio.
      presentaciones: { where: { activo: true }, orderBy: { cantidadMl: "asc" }, select: { cantidadMl: true, precioVentaBs: true, descuentoBs: true, ofertaFlashHasta: true } },
    },
  },
  almacen: { select: { nombre: true } },
} as const;

const loteInclude = {
  variante: {
    select: {
      unidad: true,
      product: varianteProductInclude,
      options: { include: { optionValue: { include: { attribute: true } } } },
    },
  },
  almacen: { select: { nombre: true } },
  proformaDetalle: { select: { proforma: { select: { codigo: true, fecha: true, tipoCambioProf: true } } } },
} as const;

type StockRow = Prisma.StockGetPayload<{ include: typeof stockInclude }>;
type LoteRow = Prisma.LoteCompraGetPayload<{ include: typeof loteInclude }>;
type VarianteRow = StockRow["variante"] | LoteRow["variante"];

type ExportPv = {
  attribute: { name: string; variantMode: string };
  option: { value: string } | null;
  valueText: string | null;
  valueNumber: unknown;
  valueBoolean: boolean | null;
};

function formatValue(pv: ExportPv): string {
  if (pv.option) return pv.option.value;
  if (pv.valueText !== null) return pv.valueText;
  if (pv.valueNumber !== null) return String(pv.valueNumber);
  if (pv.valueBoolean !== null) return pv.valueBoolean ? "Sí" : "No";
  return "";
}

/** Junta las 3 fuentes de valor de atributo de una variante. Clave por NOMBRE de atributo, no por id,
 * para que dos Attribute distintos (subcategoría + raíz) con el mismo nombre caigan en la misma
 * columna — mismo criterio que "unificar columnas por nombre" en Productos. */
function buildAttributeValueMap(variante: VarianteRow): Map<string, string> {
  const map = new Map<string, string>();
  for (const pv of variante.product.attributeValues) {
    if (pv.attribute.variantMode !== "NONE") continue;
    const key = pv.attribute.name;
    const value = formatValue(pv);
    if (!value) continue;
    map.set(key, map.has(key) ? `${map.get(key)}, ${value}` : value);
  }
  for (const ov of variante.product.variantOptionValues) {
    if (ov.attribute.variantMode !== "MULTI_VALUE") continue;
    const key = ov.attribute.name;
    map.set(key, map.has(key) ? `${map.get(key)}, ${ov.value}` : ov.value);
  }
  for (const o of variante.options) {
    map.set(o.optionValue.attribute.name, o.optionValue.value);
  }
  return map;
}

/** Excel no admite "/", "\\", "?", "*", "[", "]", ":" en nombres de hoja, ni más de 31 caracteres; y no puede haber dos hojas con el mismo nombre. */
function sheetName(base: string, used: Set<string>): string {
  const limpio = (base.replace(/[\\/?*[\]:]/g, "-").trim() || "Sin categoría").slice(0, 31);
  let name = limpio;
  let suffix = 2;
  while (used.has(name.toLowerCase())) {
    const cut = limpio.slice(0, 31 - String(suffix).length - 1);
    name = `${cut}~${suffix}`;
    suffix++;
  }
  used.add(name.toLowerCase());
  return name;
}

function formatDate(value: Date): string {
  return value.toLocaleDateString("es-VE", { year: "numeric", month: "2-digit", day: "2-digit" });
}

type ExtraColumn = {
  header: string;
  key: string;
  width: number;
  numFmt?: string;
  /** La columna solo sale en las hojas donde algún renglón tiene valor (ej. presentaciones, solo en hojas con decants). */
  soloSiHayValor?: boolean;
};
type ExportEntry = {
  variante: VarianteRow;
  almacen: string;
  /** Valores de las columnas extra de cada export (precio, lote, stock...), por `key`. */
  extras: Record<string, string | number | null>;
};

@Injectable()
export class StockExportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /** Existencias: Almacén, Marca, Producto, atributos de tarjeta, Precio final Bs, Disponible y Disponible en tránsito.
   * Disponible = físico − reservado; Disponible en tránsito = lo que viaja y todavía no está apartado ni ligado a una nota
   * (ver transito-compras.util.ts). Solo los productos con algo disponible (en el almacén o viajando), sin filtrar por almacén. */
  async buildExistenciasExport(): Promise<Buffer> {
    const [stockRows, transito, exchangeRate] = await Promise.all([
      this.prisma.stock.findMany({
        where: { OR: [{ cantidadFisica: { gt: 0 } }, { cantidadEnTransito: { gt: 0 } }, { cantidadReservadaTransito: { gt: 0 } }] },
        orderBy: [{ variante: { product: { brand: { name: "asc" } } } }, { variante: { product: { name: "asc" } } }],
        include: stockInclude,
      }),
      transitoCompras(this.prisma, {}),
      this.settings.getExchangeRate(),
    ]);

    // Pares (variante, almacén) que solo existen por lo que viaja: no tienen fila de stock todavía.
    const clave = (varianteId: string, almacenId: string) => `${varianteId}|${almacenId}`;
    const conFila = new Set(stockRows.map((r) => clave(r.varianteId, r.almacenId)));
    const soloTransito = transito.filter((t) => !conFila.has(clave(t.varianteId, t.almacenId)));
    const [variantesExtra, almacenesExtra] = soloTransito.length
      ? await Promise.all([
          this.prisma.productVariant.findMany({ where: { id: { in: soloTransito.map((t) => t.varianteId) } }, select: stockInclude.variante.select }),
          this.prisma.almacen.findMany({ where: { id: { in: soloTransito.map((t) => t.almacenId) } }, select: { id: true, nombre: true } }),
        ])
      : [[], []];
    const varianteExtraPorId = new Map(variantesExtra.map((v) => [v.id, v]));
    const almacenExtraPorId = new Map(almacenesExtra.map((a) => [a.id, a.nombre]));
    const transitoPorPar = new Map(transito.map((t) => [clave(t.varianteId, t.almacenId), t]));

    const filas: { variante: StockRow["variante"]; almacen: string; disponible: number; disponibleTransito: number }[] = [];
    for (const row of stockRows) {
      const t = transitoPorPar.get(clave(row.varianteId, row.almacenId));
      filas.push({
        variante: row.variante,
        almacen: row.almacen.nombre,
        disponible: row.cantidadFisica - row.cantidadReservada,
        disponibleTransito: Math.max(0, (t?.total ?? 0) - (t?.ligado ?? 0) - row.cantidadReservadaTransito),
      });
    }
    for (const t of soloTransito) {
      const variante = varianteExtraPorId.get(t.varianteId);
      if (!variante) continue;
      filas.push({ variante, almacen: almacenExtraPorId.get(t.almacenId) ?? "—", disponible: 0, disponibleTransito: Math.max(0, t.total - t.ligado) });
    }

    const entries: ExportEntry[] = filas
      .filter((f) => f.disponible > 0 || f.disponibleTransito > 0)
      .map((f) => {
        const v = f.variante;
        const priceUsd = computeCatalogPrice(v.purchasePrice, v.utility, v.product.category);
        const finalPriceBs = computeFinalBs(priceUsd, v.discountBs, exchangeRate);
        const cantidad = (n: number) => (v.unidad === "ML" ? `${n} ml` : n);
        const esDecant = v.unidad === "ML";
        return {
          variante: v,
          almacen: f.almacen,
          extras: {
            // Los ml no se venden directo: no tienen precio propio, se venden por las presentaciones de abajo.
            precio: esDecant ? null : finalPriceBs,
            presentaciones: esDecant ? v.presentaciones.map((p) => `${p.cantidadMl} ml: Bs ${precioFinalPresentacionBs(p).toFixed(2)}`).join(" · ") : null,
            disponible: cantidad(f.disponible),
            disponibleTransito: cantidad(f.disponibleTransito),
          },
        };
      });

    return this.buildWorkbook(
      entries,
      [
        { header: "Precio final Bs", key: "precio", width: 16, numFmt: "#,##0.00" },
        { header: "Presentaciones decants", key: "presentaciones", width: 34, soloSiHayValor: true },
        { header: "Disponible", key: "disponible", width: 13 },
        { header: "Disponible en tránsito", key: "disponibleTransito", width: 22 },
      ],
      "Sin existencias disponibles ni disponibles en tránsito.",
    );
  }

  /** Existencias por lote: Almacén, Marca, Producto, atributos de tarjeta, Lote, Precio compra lote Bs,
   * Stock. Un renglón por lote de compra con unidades disponibles (> 0). El costo del lote se valora en
   * Bs con el tipo de cambio de la compra que lo trajo (no el del sistema). */
  async buildLotesExport(): Promise<Buffer> {
    const lotes = await this.prisma.loteCompra.findMany({
      where: { cantidadDisponible: { gt: 0 } },
      orderBy: [
        { variante: { product: { brand: { name: "asc" } } } },
        { variante: { product: { name: "asc" } } },
        { fecha: "asc" },
      ],
      include: loteInclude,
    });

    const entries: ExportEntry[] = lotes.map((lote) => {
      const proforma = lote.proformaDetalle?.proforma ?? null;
      const tipoCambio = tipoCambioDeLote(lote);
      return {
        variante: lote.variante,
        almacen: lote.almacen.nombre,
        extras: {
          lote: `${proforma?.codigo ?? "Regularización"} · ${formatDate(lote.fecha)}`,
          precioLote: tipoCambio ? Number(lote.costoUnitario) * tipoCambio : null,
          stock: lote.variante.unidad === "ML" ? `${lote.cantidadDisponible} ml` : lote.cantidadDisponible,
        },
      };
    });

    return this.buildWorkbook(
      entries,
      [
        { header: "Lote", key: "lote", width: 22 },
        { header: "Precio compra lote Bs", key: "precioLote", width: 20, numFmt: "#,##0.00" },
        { header: "Stock", key: "stock", width: 12 },
      ],
      "Sin lotes de compra con unidades disponibles.",
    );
  }

  /** Una hoja por CATEGORÍA (la raíz: Perfumes, Vapes...), con una columna «Subcategoría» para no llenar el Excel de hojas; los decants (ml)
   * van aparte, en su propia hoja «Decants». Columnas fijas Almacén/Subcategoría/Marca/Producto, después una por cada atributo marcado
   * «mostrar en tarjeta» (o con precio propio) de las categorías de esa hoja (propio o heredado de su raíz, en el orden de la tarjeta), y al
   * final las columnas extra propias de cada export. Cada hoja va ordenada alfabéticamente por producto y, a igual nombre, por marca. */
  private async buildWorkbook(entries: ExportEntry[], extraColumns: ExtraColumn[], emptyMessage: string): Promise<Buffer> {
    const categorias = await this.prisma.category.findMany({ select: { id: true, name: true, parentId: true } });
    const categoriaPorId = new Map(categorias.map((c) => [c.id, c]));
    const raizDe = (id: string | undefined): { id: string; name: string } | null => {
      let actual = id ? categoriaPorId.get(id) : undefined;
      let guardia = 0;
      while (actual?.parentId && categoriaPorId.get(actual.parentId) && guardia++ < 20) actual = categoriaPorId.get(actual.parentId);
      return actual ? { id: actual.id, name: actual.name } : null;
    };

    // Un grupo por categoría raíz, más uno para los decants.
    const DECANTS = "__decants__";
    const grupos = new Map<string, { nombre: string; entries: (ExportEntry & { subcategoria: string })[] }>();
    for (const entry of entries) {
      const category = entry.variante.product.category;
      const raiz = raizDe(category?.id);
      const esDecant = entry.variante.unidad === "ML";
      const clave = esDecant ? DECANTS : (raiz?.id ?? "sin-categoria");
      const grupo = grupos.get(clave) ?? { nombre: esDecant ? "Decants" : (raiz?.name ?? "Sin categoría"), entries: [] };
      // «Subcategoría» queda vacía si el producto está directo en la categoría raíz; en la hoja de decants sí se ve de cuál viene.
      const subcategoria = category && (esDecant ? category.name : category.parentId ? category.name : "");
      grupo.entries.push({ ...entry, subcategoria: subcategoria ?? "" });
      grupos.set(clave, grupo);
    }

    const comparar = (a: string, b: string) => a.localeCompare(b, "es", { sensitivity: "base" });
    const ordenados = Array.from(grupos.entries()).sort((a, b) => {
      if (a[0] === DECANTS) return 1;
      if (b[0] === DECANTS) return -1;
      return comparar(a[1].nombre, b[1].nombre);
    });

    const wb = new ExcelJS.Workbook();
    wb.creator = "Ethereal Scents";
    wb.created = new Date();
    const usedSheetNames = new Set<string>();

    for (const [, grupo] of ordenados) {
      // Atributos de tarjeta de las categorías de esta hoja (propias + heredadas de su raíz), unificados por nombre.
      const categoryIds = new Set<string>();
      for (const e of grupo.entries) {
        let actual = e.variante.product.category ? categoriaPorId.get(e.variante.product.category.id) : undefined;
        let guardia = 0;
        while (actual && guardia++ < 20) {
          categoryIds.add(actual.id);
          actual = actual.parentId ? categoriaPorId.get(actual.parentId) : undefined;
        }
      }
      const attributes = categoryIds.size
        ? await this.prisma.attribute.findMany({
            // Los de tarjeta y, siempre, los de precio propio (ej. Sabor en Vapes): cada fila del export es una variante, así que
            // su valor es justo lo que distingue una fila de otra.
            where: { categoryId: { in: Array.from(categoryIds) }, OR: [{ mostrarEnTarjeta: true }, { variantMode: AttributeVariantMode.PRICED_VARIANT }] },
            select: { name: true, ordenTarjeta: true },
            orderBy: { ordenTarjeta: "asc" },
          })
        : [];
      const seen = new Map<string, number>();
      for (const attr of attributes) {
        if (!seen.has(attr.name)) seen.set(attr.name, attr.ordenTarjeta);
      }
      const attributeNames = Array.from(seen.entries())
        .sort((a, b) => a[1] - b[1])
        .map(([name]) => name);

      const sheet = wb.addWorksheet(sheetName(grupo.nombre, usedSheetNames));
      const extrasDeHoja = extraColumns.filter((c) => !c.soloSiHayValor || grupo.entries.some((e) => e.extras[c.key]));
      sheet.columns = [
        { header: "Almacén", key: "almacen", width: 20 },
        { header: "Subcategoría", key: "subcategoria", width: 22 },
        { header: "Marca", key: "marca", width: 22 },
        { header: "Producto", key: "producto", width: 32 },
        ...attributeNames.map((name, i) => ({ header: name, key: `attr${i}`, width: 18 })),
        ...extrasDeHoja.map((c) => ({ header: c.header, key: c.key, width: c.width, style: c.numFmt ? { numFmt: c.numFmt } : undefined })),
      ];
      sheet.getRow(1).font = { bold: true };
      sheet.getRow(1).eachCell((cell) => (cell.fill = HEADER_FILL));
      sheet.views = [{ state: "frozen", ySplit: 1 }];

      // Alfabético por producto y, a igual nombre, por marca (el orden es estable: el resto conserva el de la consulta).
      const filas = [...grupo.entries].sort(
        (a, b) => comparar(a.variante.product.name, b.variante.product.name) || comparar(a.variante.product.brand?.name ?? "", b.variante.product.brand?.name ?? ""),
      );
      for (const entry of filas) {
        const valores = buildAttributeValueMap(entry.variante);
        const record: Record<string, string | number | null> = {
          almacen: entry.almacen,
          marca: entry.variante.product.brand?.name ?? "—",
          producto: entry.variante.product.name,
          subcategoria: entry.subcategoria,
          ...entry.extras,
        };
        attributeNames.forEach((name, i) => {
          record[`attr${i}`] = valores.get(name) ?? "";
        });
        sheet.addRow(record);
      }
    }

    if (wb.worksheets.length === 0) {
      const sheet = wb.addWorksheet("Existencias");
      sheet.addRow([emptyMessage]);
    }

    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}
