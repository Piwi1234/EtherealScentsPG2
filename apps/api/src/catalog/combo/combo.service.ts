import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { EstadoProforma, EstadoVariante, Prisma, TipoCombo, TipoProforma, UnidadVariante } from "@app/database";
import { slugify } from "@app/shared";
import { PrismaService } from "../../common/prisma.service";
import { rethrowPrismaError } from "../../common/prisma-errors";
import { deleteFromR2 } from "../../common/r2-storage";
import { SettingsService } from "../../settings/settings.service";
import { CategoryService } from "../category/category.service";
import { computeCatalogPrice, computeFinalBs } from "../product-price";
import { descuentoVigenteBs, precioFinalPresentacionBs } from "../product/presentacion-precio";
import { generateUniqueEntityCode } from "../entity-code";
import { ComboItemDto, CreateComboDto, UpdateComboDto } from "./dto/combo.dto";

const comboInclude = {
  category: { select: { id: true, name: true, slug: true } },
  items: {
    include: {
      presentacion: { include: { empaque: { select: { costoBs: true } } } },
      variante: {
        include: {
          options: { include: { optionValue: true } },
          stock: { select: { cantidadFisica: true, cantidadReservada: true } },
          product: { include: { brand: { select: { id: true, name: true } }, category: true } },
        },
      },
    },
  },
} satisfies Prisma.ComboInclude;

type ComboRaw = Prisma.ComboGetPayload<{ include: typeof comboInclude }>;

const redondear2 = (n: number) => Math.round(n * 100) / 100;

/** Precio final Bs de una variante, igual que en el catálogo: la auto-provista (isDefault) toma los precios del producto. */
function precioFinalBs(v: ComboRaw["items"][number]["variante"], exchangeRate: number): { finalBs: number; conDescuento: boolean } {
  const fuente = v.isDefault ? v.product : v;
  const priceUsd = computeCatalogPrice(fuente.purchasePrice, fuente.utility, v.product.category);
  return { finalBs: computeFinalBs(priceUsd, fuente.discountBs, exchangeRate), conDescuento: Number(fuente.discountBs) > 0 };
}

type ItemRaw = ComboRaw["items"][number];

/** Precio de UN componente: la presentación (con su descuento vigente) en combos de decants; el precio final de la variante en frascos. */
function precioItem(it: ItemRaw, exchangeRate: number): { finalBs: number; conDescuento: boolean } {
  if (it.presentacion) return { finalBs: precioFinalPresentacionBs(it.presentacion), conDescuento: descuentoVigenteBs(it.presentacion) > 0 };
  return precioFinalBs(it.variante, exchangeRate);
}

/** Stock que necesita el componente: unidades (frascos) o ml (decants: presentaciones × ml de cada una). */
const necesidadItem = (it: ItemRaw) => it.cantidad * (it.presentacion?.cantidadMl ?? 1);

/**
 * Combos: 2 a 4 productos de una misma categoría que se venden juntos con un descuento fijo en Bs. El precio no se guarda: se
 * calcula siempre en vivo con el precio final actual de cada componente (suma − descuento), así nunca queda desactualizado si
 * cambia el precio de un producto o el tipo de cambio. Ver Combo en schema.prisma.
 */
@Injectable()
export class ComboService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly categories: CategoryService,
    private readonly settings: SettingsService,
  ) {}

  /** Arma la respuesta de un combo con sus precios y disponibilidad. `admin` suma el stock exacto por componente (la web pública nunca lo ve). */
  private presentar(combo: ComboRaw, exchangeRate: number, admin: boolean) {
    const items = combo.items
      .map((it) => {
        const v = it.variante;
        const { finalBs, conDescuento } = precioItem(it, exchangeRate);
        const disponible = v.stock.reduce((n, s) => n + s.cantidadFisica - s.cantidadReservada, 0);
        const etiqueta = it.presentacion ? `${it.presentacion.cantidadMl} ML` : v.options.map((o) => o.optionValue.value).join(" · ");
        return {
          id: it.id,
          varianteId: v.id,
          cantidad: it.cantidad,
          producto: { id: v.product.id, name: v.product.name, slug: v.product.slug, productCode: v.product.productCode, brand: v.product.brand },
          variante: { id: v.id, etiqueta: etiqueta || null, estado: v.estado, isDefault: v.isDefault },
          presentacion: it.presentacion ? { id: it.presentacion.id, cantidadMl: it.presentacion.cantidadMl, activo: it.presentacion.activo } : null,
          imageUrl: v.imageUrl ?? v.product.imageUrl,
          precioUnitarioBs: finalBs,
          subtotalBs: finalBs * it.cantidad,
          conDescuento,
          // Alcanza el stock para las unidades que lleva el combo (una variante en Preventa se vende sin stock).
          hayStock: (!it.presentacion || it.presentacion.activo) && (v.estado === EstadoVariante.PREVENTA || disponible >= necesidadItem(it)),
          ...(admin ? { stockDisponible: disponible } : {}),
        };
      })
      .sort((a, b) => a.producto.name.localeCompare(b.producto.name));

    const sumaBs = items.reduce((n, i) => n + i.subtotalBs, 0);
    const descuentoBs = Number(combo.descuentoBs);
    const totalBs = Math.max(0, redondear2(sumaBs - descuentoBs));
    // Cuántos combos completos se pueden armar hoy con el stock disponible (el componente que menos rinde manda); una variante en
    // Preventa no limita. null si ninguno tiene stock que contar. Solo en gestión.
    const limitantes = combo.items
      .filter((it) => it.variante.estado !== EstadoVariante.PREVENTA)
      .map((it) => Math.floor(Math.max(0, it.variante.stock.reduce((n, s) => n + s.cantidadFisica - s.cantidadReservada, 0)) / necesidadItem(it)));
    const armables = limitantes.length > 0 ? Math.min(...limitantes) : null;
    const noDisponible = combo.items.some((it) => it.variante.estado === EstadoVariante.NO_DISPONIBLE || (it.presentacion && !it.presentacion.activo));
    const agotado = noDisponible || items.some((i) => !i.hayStock);
    const preventa = !agotado && combo.items.some((it) => it.variante.estado === EstadoVariante.PREVENTA);

    return {
      id: combo.id,
      tipo: combo.tipo,
      nombre: combo.nombre,
      slug: combo.slug,
      comboCode: combo.comboCode,
      descripcion: combo.descripcion,
      imageUrl: combo.imageUrl,
      publicado: combo.publicado,
      orden: combo.orden,
      categoryId: combo.categoryId,
      category: combo.category,
      items,
      sumaBs,
      descuentoBs,
      totalBs,
      ahorroBs: redondear2(sumaBs - totalBs),
      ...(admin ? { armables } : {}),
      agotado,
      preventa,
      createdAt: combo.createdAt,
      updatedAt: combo.updatedAt,
    };
  }

  // ---- gestión ----

  async findAll(query: { categoryId?: string; search?: string; tipo?: TipoCombo }) {
    const categoryIds = query.categoryId ? await this.categories.getDescendantIds(query.categoryId) : undefined;
    const search = query.search?.trim();
    const [combos, rate] = await Promise.all([
      this.prisma.combo.findMany({
        where: {
          categoryId: categoryIds ? { in: categoryIds } : undefined,
          tipo: query.tipo,
          ...(search ? { OR: [{ nombre: { contains: search, mode: "insensitive" } }, { comboCode: { contains: search.toUpperCase() } }] } : {}),
        },
        include: comboInclude,
        orderBy: [{ orden: "asc" }, { createdAt: "desc" }],
      }),
      this.settings.getExchangeRate(),
    ]);
    return combos.map((c) => this.presentar(c, rate, true));
  }

  async findOne(id: string) {
    const [combo, rate] = await Promise.all([this.prisma.combo.findUnique({ where: { id }, include: comboInclude }), this.settings.getExchangeRate()]);
    if (!combo) throw new NotFoundException("Combo no encontrado.");
    return this.presentar(combo, rate, true);
  }

  /**
   * Combos vendidos en notas de venta aprobadas o completadas (las anuladas y los borradores no cuentan): por combo, cuántos combos
   * completos se vendieron, en cuántas notas, lo ingresado (ya con el descuento) y lo descontado. Agrupa por el combo de la línea,
   * así sigue apareciendo aunque el combo se haya borrado después (con el nombre que tenía al venderse).
   */
  async ventas(query: { fechaDesde?: string; fechaHasta?: string }) {
    const lineas = await this.prisma.proformaDetalle.findMany({
      where: {
        comboId: { not: null },
        proforma: {
          tipo: TipoProforma.VENTA,
          estado: { in: [EstadoProforma.APROBADA, EstadoProforma.COMPLETADA] },
          fecha: {
            gte: query.fechaDesde ? new Date(query.fechaDesde) : undefined,
            lte: query.fechaHasta ? new Date(`${query.fechaHasta}T23:59:59.999`) : undefined,
          },
        },
      },
      select: {
        comboId: true,
        comboNombre: true,
        comboUnidades: true,
        cantidad: true,
        subtotal: true,
        descuentoUnitario: true,
        proformaId: true,
        proforma: { select: { fecha: true } },
        combo: { select: { id: true } },
      },
    });

    type Fila = { comboId: string; nombre: string; existe: boolean; combos: number; notas: Set<string>; ingresosBs: number; descuentoBs: number; ultima: Date | null };
    const filas = new Map<string, Fila>();
    // Combos completos por nota: las líneas del mismo combo en una misma nota llevan el mismo múltiplo, se toma el de la primera.
    const contadas = new Set<string>();
    for (const l of lineas) {
      const comboId = l.comboId as string;
      const fila = filas.get(comboId) ?? { comboId, nombre: l.comboNombre ?? "Combo", existe: Boolean(l.combo), combos: 0, notas: new Set<string>(), ingresosBs: 0, descuentoBs: 0, ultima: null };
      const descuento = l.cantidad * Number(l.descuentoUnitario);
      fila.ingresosBs += Number(l.subtotal) - descuento;
      fila.descuentoBs += descuento;
      const clave = `${l.proformaId}:${comboId}`;
      if (!contadas.has(clave)) {
        contadas.add(clave);
        fila.combos += Math.round(l.cantidad / (l.comboUnidades ?? 1));
      }
      fila.notas.add(l.proformaId);
      if (!fila.ultima || l.proforma.fecha > fila.ultima) fila.ultima = l.proforma.fecha;
      filas.set(comboId, fila);
    }

    const items = [...filas.values()]
      .map((f) => ({ comboId: f.comboId, nombre: f.nombre, existe: f.existe, combos: f.combos, notas: f.notas.size, ingresosBs: redondear2(f.ingresosBs), descuentoBs: redondear2(f.descuentoBs), ultimaVenta: f.ultima }))
      .sort((a, b) => b.combos - a.combos || a.nombre.localeCompare(b.nombre));
    return {
      items,
      totalCombos: items.reduce((n, i) => n + i.combos, 0),
      totalIngresosBs: redondear2(items.reduce((n, i) => n + i.ingresosBs, 0)),
      totalDescuentoBs: redondear2(items.reduce((n, i) => n + i.descuentoBs, 0)),
    };
  }

  /**
   * 2 a 4 componentes distintos de la categoría del combo (o sus subcategorías) y descuento menor que la suma. Frascos: variantes por
   * pieza, sin presentación. Decants: variantes en ml, cada una con una presentación activa suya (un mismo perfume puede ir con dos
   * presentaciones distintas).
   */
  private async validar(tipo: TipoCombo, categoryId: string, items: ComboItemDto[], descuentoBs: number) {
    if (items.length < 2 || items.length > 4) throw new BadRequestException("Un combo lleva entre 2 y 4 productos.");
    const claves = items.map((i) => `${i.varianteId}:${tipo === TipoCombo.DECANTS ? (i.presentacionId ?? "") : ""}`);
    if (new Set(claves).size !== items.length) {
      throw new BadRequestException(
        tipo === TipoCombo.DECANTS
          ? "No repitas el mismo perfume con la misma presentación: para llevar más, sube su cantidad."
          : "No repitas el mismo producto: para llevar más de una unidad sube su cantidad.",
      );
    }
    const categoriaIds = await this.categories.getDescendantIds(categoryId);

    const varianteIds = [...new Set(items.map((i) => i.varianteId))];
    const variantes = await this.prisma.productVariant.findMany({
      where: { id: { in: varianteIds } },
      include: {
        options: { include: { optionValue: true } },
        stock: { select: { cantidadFisica: true, cantidadReservada: true } },
        product: { include: { brand: { select: { id: true, name: true } }, category: true } },
      },
    });
    if (variantes.length !== varianteIds.length) throw new BadRequestException("Alguno de los productos elegidos no existe.");
    for (const v of variantes) {
      if (tipo === TipoCombo.FRASCOS && v.unidad !== UnidadVariante.PZA) {
        throw new BadRequestException(`"${v.product.name}" se vende en ml (decants): va en un combo de decants, no de frascos completos.`);
      }
      if (tipo === TipoCombo.DECANTS && v.unidad !== UnidadVariante.ML) {
        throw new BadRequestException(`"${v.product.name}" es un frasco completo: va en un combo de frascos, no de decants.`);
      }
      if (!categoriaIds.includes(v.product.categoryId)) {
        throw new BadRequestException(`"${v.product.name}" no es de la categoría del combo: todos los productos tienen que ser de la misma categoría.`);
      }
    }

    const rate = await this.settings.getExchangeRate();
    let suma = 0;
    if (tipo === TipoCombo.DECANTS) {
      const presentaciones = await this.prisma.presentacionVenta.findMany({ where: { id: { in: items.map((i) => i.presentacionId).filter((x): x is string => Boolean(x)) } } });
      for (const it of items) {
        const p = presentaciones.find((x) => x.id === it.presentacionId);
        const nombre = variantes.find((v) => v.id === it.varianteId)!.product.name;
        if (!it.presentacionId || !p || p.varianteId !== it.varianteId) throw new BadRequestException(`"${nombre}": elige una presentación de ese perfume.`);
        if (!p.activo) throw new BadRequestException(`"${nombre}": la presentación de ${p.cantidadMl} ml está desactivada.`);
        suma += precioFinalPresentacionBs(p) * it.cantidad;
      }
    } else {
      if (items.some((i) => i.presentacionId)) throw new BadRequestException("Los combos de frascos completos no llevan presentaciones.");
      suma = items.reduce((n, it) => {
        const v = variantes.find((x) => x.id === it.varianteId)!;
        return n + precioFinalBs(v as unknown as ComboRaw["items"][number]["variante"], rate).finalBs * it.cantidad;
      }, 0);
    }
    if (descuentoBs >= suma) throw new BadRequestException(`El descuento (Bs ${descuentoBs}) tiene que ser menor que la suma de los productos (Bs ${suma}).`);
  }

  async create(dto: CreateComboDto) {
    const descuentoBs = dto.descuentoBs ?? 0;
    const tipo = dto.tipo ?? TipoCombo.FRASCOS;
    await this.validar(tipo, dto.categoryId, dto.items, descuentoBs);
    const comboCode = await generateUniqueEntityCode(async (code) => Boolean(await this.prisma.combo.findUnique({ where: { comboCode: code }, select: { id: true } })));
    try {
      const creado = await this.prisma.combo.create({
        data: {
          tipo,
          nombre: dto.nombre.trim(),
          slug: `${slugify(dto.nombre)}-${comboCode.toLowerCase()}`,
          comboCode,
          categoryId: dto.categoryId,
          descripcion: dto.descripcion?.trim() || null,
          descuentoBs,
          publicado: dto.publicado ?? false,
          items: { create: dto.items.map((i) => ({ varianteId: i.varianteId, presentacionId: tipo === TipoCombo.DECANTS ? i.presentacionId : null, cantidad: i.cantidad })) },
        },
        select: { id: true },
      });
      return this.findOne(creado.id);
    } catch (error) {
      rethrowPrismaError(error, "Combo");
    }
  }

  async update(id: string, dto: UpdateComboDto) {
    const actual = await this.prisma.combo.findUnique({ where: { id }, include: { items: true } });
    if (!actual) throw new NotFoundException("Combo no encontrado.");
    const categoryId = dto.categoryId ?? actual.categoryId;
    const items = dto.items ?? actual.items.map((i) => ({ varianteId: i.varianteId, presentacionId: i.presentacionId ?? undefined, cantidad: i.cantidad }));
    const descuentoBs = dto.descuentoBs ?? Number(actual.descuentoBs);
    await this.validar(actual.tipo, categoryId, items, descuentoBs);
    try {
      await this.prisma.$transaction(async (tx) => {
        if (dto.items) await tx.comboItem.deleteMany({ where: { comboId: id } });
        await tx.combo.update({
          where: { id },
          data: {
            nombre: dto.nombre?.trim(),
            categoryId: dto.categoryId,
            descripcion: dto.descripcion === undefined ? undefined : dto.descripcion?.trim() || null,
            descuentoBs: dto.descuentoBs,
            publicado: dto.publicado,
            items: dto.items ? { create: dto.items.map((i) => ({ varianteId: i.varianteId, presentacionId: actual.tipo === TipoCombo.DECANTS ? i.presentacionId : null, cantidad: i.cantidad })) } : undefined,
          },
        });
      });
      return this.findOne(id);
    } catch (error) {
      rethrowPrismaError(error, "Combo");
    }
  }

  async remove(id: string) {
    const combo = await this.prisma.combo.findUnique({ where: { id }, select: { imageUrl: true } });
    if (!combo) throw new NotFoundException("Combo no encontrado.");
    await this.prisma.combo.delete({ where: { id } });
    if (combo.imageUrl) await deleteFromR2(combo.imageUrl).catch(() => {});
    return { ok: true };
  }

  async setImage(id: string, file: Express.Multer.File) {
    const existente = await this.prisma.combo.findUnique({ where: { id }, select: { imageUrl: true } });
    if (!existente) throw new NotFoundException("Combo no encontrado.");
    // file.filename ya es la URL pública completa (ver WebpUploadInterceptor).
    await this.prisma.combo.update({ where: { id }, data: { imageUrl: file.filename } });
    if (existente.imageUrl) await deleteFromR2(existente.imageUrl).catch(() => {});
    return this.findOne(id);
  }

  /**
   * Lo que hace falta para vender el combo en una nota de venta: sus componentes con el precio de venta actual y el descuento.
   * No exige que esté publicado (la web pública y las notas internas son cosas distintas).
   */
  async paraVenta(id: string) {
    const [combo, rate] = await Promise.all([this.prisma.combo.findUnique({ where: { id }, include: comboInclude }), this.settings.getExchangeRate()]);
    if (!combo) throw new NotFoundException("Combo no encontrado.");
    // precioUnitarioBs es por unidad del componente: por frasco, o por presentación en decants (cantidadMl ml cada una).
    const items = combo.items.map((it) => ({
      varianteId: it.varianteId,
      presentacionVentaId: it.presentacionId,
      cantidadMl: it.presentacion?.cantidadMl ?? null,
      costoEmpaqueBs: it.presentacion ? Number(it.presentacion.empaque.costoBs) : 0,
      cantidad: it.cantidad,
      precioUnitarioBs: precioItem(it, rate).finalBs,
    }));
    return {
      id: combo.id,
      nombre: combo.nombre,
      items,
      sumaBs: items.reduce((n, i) => n + i.precioUnitarioBs * i.cantidad, 0),
      descuentoBs: Number(combo.descuentoBs),
    };
  }

  // ---- web pública ----

  async findPublic(query: { categoryId?: string; tipo?: TipoCombo }) {
    const categoryIds = query.categoryId ? await this.categories.getDescendantIds(query.categoryId) : undefined;
    const [combos, rate] = await Promise.all([
      this.prisma.combo.findMany({
        where: { publicado: true, tipo: query.tipo, categoryId: categoryIds ? { in: categoryIds } : undefined },
        include: comboInclude,
        orderBy: [{ orden: "asc" }, { createdAt: "desc" }],
      }),
      this.settings.getExchangeRate(),
    ]);
    return combos.map((c) => this.presentar(c, rate, false));
  }

  async findPublicBySlug(slug: string) {
    const [combo, rate] = await Promise.all([
      this.prisma.combo.findFirst({ where: { slug, publicado: true }, include: comboInclude }),
      this.settings.getExchangeRate(),
    ]);
    if (!combo) throw new NotFoundException("Combo no encontrado.");
    return this.presentar(combo, rate, false);
  }
}
