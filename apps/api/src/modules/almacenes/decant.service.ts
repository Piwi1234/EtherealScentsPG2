import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { Prisma, TipoMovimientoDecant, UnidadVariante } from "@app/database";
import { getPagination } from "@app/shared";
import { PrismaService } from "../../common/prisma.service";
import { rethrowPrismaError } from "../../common/prisma-errors";
import { normalizarBusqueda } from "../../common/busqueda";
import { lockStockRows, stockKey } from "../proformas/stock-lock.util";
import { BajaMlDto, CreateEmpaqueDto, IngresoMlDto, UpdateEmpaqueDto } from "./dto/decant.dto";
import { computeCatalogPrice } from "../../catalog/product-price";
import { SettingsService } from "../../settings/settings.service";
import { selectTipoCambioLote, tipoCambioDeLote } from "./lote-tipo-cambio";
import { conCostoEmpaque, empaqueSelect } from "../../catalog/product/empaque-decant";

const varianteSelect = {
  id: true,
  variantCode: true,
  unidad: true,
  product: {
    select: {
      id: true,
      name: true,
      productCode: true,
      brand: { select: { id: true, name: true } },
      attributeValues: { include: { attribute: true, option: true } },
      variantOptionValues: { include: { attribute: true } },
    },
  },
  options: { include: { optionValue: { include: { attribute: true } } } },
} satisfies Prisma.ProductVariantSelect;

const movimientoInclude = {
  variante: { select: varianteSelect },
  varianteOrigen: { select: varianteSelect },
  almacen: { select: { id: true, nombre: true } },
  creadoPor: { select: { id: true, nombre: true } },
} satisfies Prisma.MovimientoDecantInclude;

const redondear2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Decants de perfumes: convierte frascos del stock en ml de la variante Decants (mismo producto, unidad ML) heredando el
 * costo real del lote, y da de baja ml perdidos. La venta por presentaciones (2, 5, 10 ml...) ya descuenta de esos ml.
 * Ver MovimientoDecant en schema.prisma.
 */
@Injectable()
export class DecantService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /** Variantes Decants (unidad ML) de un producto — destinos posibles al convertir un frasco de ese producto. */
  async destinos(varianteOrigenId: string) {
    const origen = await this.prisma.productVariant.findUnique({ where: { id: varianteOrigenId }, select: { productId: true, unidad: true } });
    if (!origen) throw new NotFoundException("Variante no encontrada.");
    if (origen.unidad !== UnidadVariante.PZA) return [];
    return this.prisma.productVariant.findMany({
      where: { productId: origen.productId, unidad: UnidadVariante.ML },
      select: varianteSelect,
      orderBy: { createdAt: "asc" },
    });
  }

  /**
   * Costo promedio por ml (en Bs, al tipo de cambio de cada compra) de los ml que hay ahora en una variante Decants:
   * es lo que cuesta cada ml de las presentaciones, antes del empaque. null si no hay ml con costo.
   */
  async costoPromedioMl(varianteId: string) {
    const lotes = await this.prisma.loteCompra.findMany({
      where: { varianteId, cantidadDisponible: { gt: 0 } },
      select: { cantidadDisponible: true, costoUnitario: true, ...selectTipoCambioLote },
    });
    let ml = 0;
    let valor = 0;
    for (const l of lotes) {
      ml += l.cantidadDisponible;
      valor += l.cantidadDisponible * Number(l.costoUnitario) * (tipoCambioDeLote(l) ?? 0);
    }
    return { mlDisponibles: ml, costoMlBs: ml > 0 ? Math.round((valor / ml) * 10000) / 10000 : null };
  }

  /**
   * ml que hay ahora en cada variante Decants y almacén, con su costo por ml (Bs, promedio de los lotes con el tipo de cambio de cada
   * compra), su valor y sus presentaciones (precio, empaque y si están activas). `estado`: "RESERVADOS" (con ml reservados) o
   * "SIN_PRESENTACIONES" (con ml pero sin ninguna presentación activa: no se pueden vender en la web). `marcas` son las que hay
   * antes de filtrar por marca, para armar el desplegable.
   */
  async resumen(query: { almacenId?: string; search?: string; brandId?: string; estado?: string }) {
    const search = query.search?.trim();
    const filas = await this.prisma.stock.findMany({
      where: {
        almacenId: query.almacenId,
        variante: {
          unidad: UnidadVariante.ML,
          ...(search
            ? { product: { OR: [{ nameSearch: { contains: normalizarBusqueda(search) } }, { brand: { nameSearch: { contains: normalizarBusqueda(search) } } }] } }
            : {}),
        },
        cantidadFisica: { gt: 0 },
      },
      include: { variante: { select: varianteSelect }, almacen: { select: { id: true, nombre: true } } },
    });

    const varianteIds = Array.from(new Set(filas.map((f) => f.varianteId)));
    const [lotes, presentaciones] = await Promise.all([
      this.prisma.loteCompra.findMany({
        where: { varianteId: { in: varianteIds }, cantidadDisponible: { gt: 0 } },
        select: { id: true, fecha: true, varianteId: true, almacenId: true, cantidadDisponible: true, costoUnitario: true, ...selectTipoCambioLote },
        orderBy: [{ fecha: "asc" }, { id: "asc" }],
      }),
      this.prisma.presentacionVenta.findMany({
        where: { varianteId: { in: varianteIds } },
        orderBy: { cantidadMl: "asc" },
        select: { id: true, varianteId: true, cantidadMl: true, precioVentaBs: true, descuentoBs: true, ofertaFlashHasta: true, empaque: empaqueSelect, activo: true },
      }),
    ]);
    // `proximo`: costo por ml del lote más antiguo con ml (el primero que sale, FIFO).
    const costoPorPar = new Map<string, { ml: number; valor: number; proximo: number | null }>();
    for (const l of lotes) {
      const tc = (tipoCambioDeLote(l) ?? 0);
      const acum = costoPorPar.get(stockKey(l.varianteId, l.almacenId)) ?? { ml: 0, valor: 0, proximo: null };
      if (acum.ml === 0 && tc > 0) acum.proximo = Math.round(Number(l.costoUnitario) * tc * 10000) / 10000;
      acum.ml += l.cantidadDisponible;
      acum.valor += l.cantidadDisponible * Number(l.costoUnitario) * tc;
      costoPorPar.set(stockKey(l.varianteId, l.almacenId), acum);
    }

    const conTodo = filas.map((f) => {
      const c = costoPorPar.get(stockKey(f.varianteId, f.almacenId));
      const suyas = presentaciones.filter((p) => p.varianteId === f.varianteId).map(conCostoEmpaque);
      return {
        varianteId: f.varianteId,
        almacenId: f.almacenId,
        variante: f.variante,
        almacen: f.almacen,
        mlFisicos: f.cantidadFisica,
        mlReservados: f.cantidadReservada,
        mlDisponibles: f.cantidadFisica - f.cantidadReservada,
        costoMlBs: c && c.ml > 0 && c.valor > 0 ? Math.round((c.valor / c.ml) * 10000) / 10000 : null,
        costoProximoMlBs: c?.proximo ?? null,
        valorBs: c ? Math.round(c.valor * 100) / 100 : 0,
        presentaciones: suyas,
      };
    });

    const marcas = Array.from(new Map(conTodo.filter((i) => i.variante.product.brand).map((i) => [i.variante.product.brand!.id, i.variante.product.brand!])).values()).sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    const brandIds = (query.brandId ?? "").split(",").map((v) => v.trim()).filter(Boolean);
    const items = conTodo
      .filter((i) => brandIds.length === 0 || (i.variante.product.brand && brandIds.includes(i.variante.product.brand.id)))
      .filter((i) => query.estado !== "RESERVADOS" || i.mlReservados > 0)
      .filter((i) => query.estado !== "SIN_PRESENTACIONES" || !i.presentaciones.some((p) => p.activo))
      .sort((a, b) => a.variante.product.name.localeCompare(b.variante.product.name) || a.almacen.nombre.localeCompare(b.almacen.nombre));

    const valorBs = items.reduce((n, i) => n + i.valorBs, 0);
    const mlConCosto = items.filter((i) => i.costoMlBs !== null).reduce((n, i) => n + i.mlDisponibles, 0);
    return {
      items,
      marcas,
      totalMl: items.reduce((n, i) => n + i.mlFisicos, 0),
      resumen: {
        mlDisponibles: items.reduce((n, i) => n + i.mlDisponibles, 0),
        valorBs: Math.round(valorBs * 100) / 100,
        costoMlBs: mlConCosto > 0 ? Math.round((valorBs / mlConCosto) * 10000) / 10000 : null,
        sinPresentaciones: items.filter((i) => !i.presentaciones.some((p) => p.activo)).length,
      },
    };
  }

  /**
   * Catálogo de decants: solo los perfumes que tienen presentaciones activas, en uno de dos estados: SE_VENDE (además tienen ml) o
   * SIN_ML (no tienen ml, así que no se pueden vender). `estado` filtra por uno de los dos (por defecto SE_VENDE). Paginado (20 por defecto). `orden`: "producto" (A-Z, por defecto) o "ml" (ml disponibles); `dir`: "asc" o "desc".
   * `resumen` cuenta ambos estados con los filtros de búsqueda y marca aplicados.
   */
  async catalogo(query: { search?: string; brandId?: string; estado?: string; orden?: string; dir?: string; page?: string; pageSize?: string }) {
    const { page, pageSize, skip, take } = getPagination({ page: query.page ?? "1", pageSize: query.pageSize ?? "20" });
    const search = query.search?.trim();
    const brandIds = (query.brandId ?? "").split(",").map((v) => v.trim()).filter(Boolean);
    const variantes = await this.prisma.productVariant.findMany({
      where: {
        unidad: UnidadVariante.ML,
        presentaciones: { some: { activo: true } },
        product: {
          ...(brandIds.length > 0 ? { brandId: { in: brandIds } } : {}),
          ...(search ? { OR: [{ nameSearch: { contains: normalizarBusqueda(search) } }, { brand: { nameSearch: { contains: normalizarBusqueda(search) } } }] } : {}),
        },
      },
      select: {
        ...varianteSelect,
        stock: { select: { cantidadFisica: true, cantidadReservada: true } },
        presentaciones: { orderBy: { cantidadMl: "asc" }, select: { id: true, cantidadMl: true, precioVentaBs: true, descuentoBs: true, ofertaFlashHasta: true, empaque: empaqueSelect, activo: true } },
      },
      orderBy: { product: { name: "asc" } },
    });
    const todos = variantes.map(({ stock, presentaciones, ...v }) => {
      const mlDisponibles = stock.reduce((n, s) => n + s.cantidadFisica - s.cantidadReservada, 0);
      const estado = mlDisponibles > 0 ? "SE_VENDE" : "SIN_ML";
      return { ...v, mlDisponibles, presentaciones: presentaciones.map(conCostoEmpaque), estado };
    });
    const marcas = Array.from(new Map(todos.filter((i) => i.product.brand).map((i) => [i.product.brand!.id, i.product.brand!])).values()).sort((a, b) => a.name.localeCompare(b.name));
    const cuenta = (e: string) => todos.filter((i) => i.estado === e).length;
    const estado = query.estado === "SIN_ML" ? "SIN_ML" : "SE_VENDE";
    const sentido = query.dir === "desc" ? -1 : 1;
    const porNombre = (a: (typeof todos)[number], b: (typeof todos)[number]) => a.product.name.localeCompare(b.product.name, "es", { sensitivity: "base" });
    const filtrados = todos
      .filter((i) => i.estado === estado)
      .sort((a, b) => (query.orden === "ml" ? (a.mlDisponibles - b.mlDisponibles) * sentido || porNombre(a, b) : porNombre(a, b) * sentido));
    return {
      items: filtrados.slice(skip, skip + take),
      total: filtrados.length,
      page,
      pageSize,
      marcas,
      resumen: { total: todos.length, seVenden: cuenta("SE_VENDE"), sinMl: cuenta("SIN_ML") },
    };
  }

  /** Detalle de un perfume en un almacén: lotes de ml (con su origen y costo por ml), presentaciones y últimos movimientos. */
  async detalle(varianteId: string, almacenId: string) {
    const [lotes, presentaciones, movimientos] = await Promise.all([
      this.prisma.loteCompra.findMany({
        where: { varianteId, almacenId, cantidadDisponible: { gt: 0 } },
        orderBy: [{ fecha: "asc" }, { id: "asc" }],
        select: { id: true, fecha: true, cantidadInicial: true, cantidadDisponible: true, costoUnitario: true, ...selectTipoCambioLote },
      }),
      this.prisma.presentacionVenta.findMany({
        where: { varianteId },
        orderBy: { cantidadMl: "asc" },
        select: { id: true, cantidadMl: true, precioVentaBs: true, descuentoBs: true, ofertaFlashHasta: true, empaque: empaqueSelect, activo: true },
      }),
      this.prisma.movimientoDecant.findMany({
        where: { varianteId, almacenId },
        orderBy: { fecha: "desc" },
        take: 6,
        include: { creadoPor: { select: { id: true, nombre: true } } },
      }),
    ]);
    const origenes = await this.prisma.movimientoDecantLote.findMany({
      where: { loteDestinoId: { in: lotes.map((l) => l.id) } },
      select: { loteDestinoId: true, movimiento: { select: { tipo: true } } },
    });
    const origenDe = new Map(origenes.map((o) => [o.loteDestinoId, o.movimiento.tipo]));
    // Qué ventas se llevaron ml de cada lote (para explicar por qué un lote ya no está completo).
    const consumos = await this.prisma.loteCompraConsumo.findMany({
      where: { loteCompraId: { in: lotes.map((l) => l.id) } },
      orderBy: { createdAt: "asc" },
      select: { loteCompraId: true, cantidad: true, createdAt: true, asignacion: { select: { proformaDetalle: { select: { proforma: { select: { id: true, codigo: true, tipo: true, estado: true } } } } } } },
    });
    const salidasDe = new Map<string, { cantidad: number; fecha: Date; proformaId: string; codigo: string; tipo: string; estado: string }[]>();
    for (const c of consumos) {
      const p = c.asignacion.proformaDetalle.proforma;
      const lista = salidasDe.get(c.loteCompraId) ?? [];
      lista.push({ cantidad: c.cantidad, fecha: c.createdAt, proformaId: p.id, codigo: p.codigo, tipo: p.tipo, estado: p.estado });
      salidasDe.set(c.loteCompraId, lista);
    }
    return {
      lotes: lotes.map((l) => ({
        id: l.id,
        fecha: l.fecha,
        cantidadInicial: l.cantidadInicial,
        cantidadDisponible: l.cantidadDisponible,
        costoMlBs: tipoCambioDeLote(l) ? Math.round(Number(l.costoUnitario) * tipoCambioDeLote(l)! * 10000) / 10000 : null,
        origen: origenDe.get(l.id) ?? null,
        salidas: salidasDe.get(l.id) ?? [],
      })),
      presentaciones: presentaciones.map(conCostoEmpaque),
      movimientos,
    };
  }

  /** Empaques por tamaño (ml), con cuántas presentaciones usa cada uno. Se muestran los 7 tamaños aunque no tengan empaque todavía. */
  async empaques() {
    const filas = await this.prisma.empaqueDecant.findMany({
      orderBy: [{ cantidadMl: "asc" }, { esEstandar: "desc" }, { nombre: "asc" }],
      include: { _count: { select: { presentaciones: true } } },
    });
    return filas.map(({ _count, ...e }) => ({ ...e, presentaciones: _count.presentaciones }));
  }

  async crearEmpaque(dto: CreateEmpaqueDto) {
    try {
      const creado = await this.prisma.empaqueDecant.create({ data: { nombre: dto.nombre.trim(), cantidadMl: dto.cantidadMl, costoBs: dto.costoBs } });
      return { ...creado, presentaciones: 0 };
    } catch (error) {
      rethrowPrismaError(error, "Empaque");
    }
  }

  /** El costo se corrige una sola vez y vale para todas las presentaciones de ese empaque (las ventas ya hechas conservan el suyo). */
  async actualizarEmpaque(id: string, dto: UpdateEmpaqueDto) {
    const empaque = await this.prisma.empaqueDecant.findUnique({ where: { id } });
    if (!empaque) throw new NotFoundException("Empaque no encontrado.");
    if (empaque.esEstandar && dto.activo === false) throw new BadRequestException("El empaque Estándar no se puede desactivar.");
    if (dto.activo === false && (await this.prisma.presentacionVenta.count({ where: { empaqueId: id, activo: true } })) > 0) {
      throw new ConflictException("Ese empaque lo usan presentaciones activas: cámbialas a otro empaque antes de desactivarlo.");
    }
    try {
      const actualizado = await this.prisma.empaqueDecant.update({
        where: { id },
        data: { costoBs: dto.costoBs, activo: dto.activo, nombre: empaque.esEstandar ? undefined : dto.nombre?.trim() },
        include: { _count: { select: { presentaciones: true } } },
      });
      const { _count, ...resto } = actualizado;
      return { ...resto, presentaciones: _count.presentaciones };
    } catch (error) {
      rethrowPrismaError(error, "Empaque");
    }
  }

  /** Usuarios que han hecho algún movimiento de decants (para el filtro del historial). */
  usuarios() {
    return this.prisma.usuario.findMany({ where: { movimientosDecant: { some: {} } }, select: { id: true, nombre: true }, orderBy: { nombre: "asc" } });
  }

  /**
   * Historial paginado. Filtros: almacén, tipo, usuario, perfume (nombre o marca, del frasco o de los ml) y rango de fechas
   * (`desde`/`hasta` como AAAA-MM-DD, ambos inclusive). `totales` suma los ml que entraron y los perdidos de TODO lo filtrado
   * (no solo la página), sin contar lo ya deshecho.
   */
  async movimientos(query: { page?: string; pageSize?: string; almacenId?: string; tipo?: string; usuarioId?: string; search?: string; desde?: string; hasta?: string }) {
    const { page, pageSize, skip, take } = getPagination({ page: query.page ?? "1", pageSize: query.pageSize ?? "20" });
    const tipo = query.tipo === "CONVERSION" || query.tipo === "BAJA" || query.tipo === "DESDE_PROBADOR" || query.tipo === "INGRESO" ? query.tipo : undefined;
    const search = query.search?.trim();
    const dia = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined);
    const desde = dia(query.desde);
    const hasta = dia(query.hasta);
    const productoCoincide = (): Prisma.ProductVariantWhereInput => ({
      product: { OR: [{ nameSearch: { contains: normalizarBusqueda(search!) } }, { brand: { nameSearch: { contains: normalizarBusqueda(search!) } } }] },
    });
    const where: Prisma.MovimientoDecantWhereInput = {
      almacenId: query.almacenId,
      tipo,
      creadoPorId: query.usuarioId || undefined,
      ...(desde || hasta ? { fecha: { ...(desde ? { gte: new Date(`${desde}T00:00:00`) } : {}), ...(hasta ? { lte: new Date(`${hasta}T23:59:59.999`) } : {}) } } : {}),
      ...(search ? { OR: [{ variante: productoCoincide() }, { varianteOrigen: productoCoincide() }] } : {}),
    };
    const [items, total, agrupado] = await Promise.all([
      this.prisma.movimientoDecant.findMany({ where, skip, take, orderBy: { fecha: "desc" }, include: movimientoInclude }),
      this.prisma.movimientoDecant.count({ where }),
      this.prisma.movimientoDecant.groupBy({ by: ["tipo"], where: { ...where, revertidoAt: null }, _sum: { cantidadMl: true, costoTotal: true } }),
    ]);
    const suma = (t: TipoMovimientoDecant) => agrupado.find((a) => a.tipo === t)?._sum;
    const mlEntraron = (suma(TipoMovimientoDecant.CONVERSION)?.cantidadMl ?? 0) + (suma(TipoMovimientoDecant.DESDE_PROBADOR)?.cantidadMl ?? 0) + (suma(TipoMovimientoDecant.INGRESO)?.cantidadMl ?? 0);
    return {
      items,
      total,
      page,
      pageSize,
      totales: {
        mlEntraron,
        mlPerdidos: suma(TipoMovimientoDecant.BAJA)?.cantidadMl ?? 0,
        costoPerdido: Number(suma(TipoMovimientoDecant.BAJA)?.costoTotal ?? 0),
        mlRegularizados: suma(TipoMovimientoDecant.INGRESO)?.cantidadMl ?? 0,
      },
    };
  }

  /**
   * Perfumes que se pueden regularizar: variantes Decants (ml) de todos los productos, con los ml que ya tienen en total.
   * Solo sirve para elegir a qué perfume ingresarle ml en `ingresar`.
   */
  async candidatos(search?: string) {
    const texto = search?.trim();
    const variantes = await this.prisma.productVariant.findMany({
      where: {
        unidad: UnidadVariante.ML,
        ...(texto ? { product: { OR: [{ nameSearch: { contains: normalizarBusqueda(texto) } }, { brand: { nameSearch: { contains: normalizarBusqueda(texto) } } }] } } : {}),
      },
      select: { ...varianteSelect, stock: { select: { cantidadFisica: true } } },
      orderBy: { product: { name: "asc" } },
      take: 30,
    });
    // Costo sugerido por ml: el costo de compra actual de cada frasco del producto (precio de compra + logística + envío + seguridad de su
    // categoría, en $; sin utilidad) al tipo de cambio de hoy ÷ los ml del frasco (se lee de su valor, ej. "90 ML"). Es solo una
    // sugerencia: quien regulariza puede cambiarlo.
    const [frascos, tipoCambio] = await Promise.all([
      this.prisma.productVariant.findMany({
        where: { unidad: UnidadVariante.PZA, isDefault: false, productId: { in: variantes.map((v) => v.product.id) } },
        select: { productId: true, purchasePrice: true, product: { select: { category: { select: { logisticsCost: true, shippingCost: true, securityCost: true } } } }, options: { select: { optionValue: { select: { value: true } } } } },
        orderBy: { createdAt: "asc" },
      }),
      this.settings.getExchangeRate(),
    ]);
    const sugerenciasDe = (productId: string) =>
      frascos
        .filter((f) => f.productId === productId && Number(f.purchasePrice) > 0)
        .flatMap((f) => {
          const valor = f.options.map((o) => o.optionValue.value).find((v) => /(\d+(?:[.,]\d+)?)\s*ml/i.test(v));
          const ml = valor ? Number(valor.match(/(\d+(?:[.,]\d+)?)\s*ml/i)![1].replace(",", ".")) : 0;
          if (!valor || ml <= 0 || tipoCambio <= 0) return [];
          const costoUsd = computeCatalogPrice(f.purchasePrice, 0, f.product.category);
          return [{ etiqueta: valor, ml, compraUsd: Number(f.purchasePrice), costoUsd: Math.round(costoUsd * 100) / 100, costoMlBs: Math.round(((costoUsd * tipoCambio) / ml) * 10000) / 10000 }];
        });
    return variantes.map(({ stock, ...v }) => ({ ...v, mlTotales: stock.reduce((n, s) => n + s.cantidadFisica, 0), sugerencias: sugerenciasDe(v.product.id) }));
  }

  /**
   * Ingreso excepcional (regularización): ml de un perfume que ya existía físicamente y nunca se registró con una compra. Crea un
   * lote de ml sin compra detrás, con el costo por ml que se indique (en Bs), y suma esos ml al stock de la variante Decants.
   */
  async ingresar(dto: IngresoMlDto, usuarioId: string) {
    const almacen = await this.prisma.almacen.findUnique({ where: { id: dto.almacenId } });
    if (!almacen || !almacen.activo) throw new BadRequestException("almacenId inválido o inactivo.");
    const variante = await this.prisma.productVariant.findUnique({ where: { id: dto.varianteId }, select: { unidad: true } });
    if (!variante) throw new BadRequestException(`varianteId inválido: ${dto.varianteId}`);
    if (variante.unidad !== UnidadVariante.ML) throw new BadRequestException("Solo se pueden ingresar ml a una variante Decants (unidad ML).");
    try {
      const id = await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
          await lockStockRows(tx, [{ varianteId: dto.varianteId, almacenId: dto.almacenId }]);
          const costoPorMl = new Prisma.Decimal(dto.costoPorMlBs).toDecimalPlaces(4);
          // Sin compra: el costo ya está en Bs, por eso su tipo de cambio es 1.
          const lote = await tx.loteCompra.create({
            data: {
              varianteId: dto.varianteId,
              almacenId: dto.almacenId,
              proformaDetalleId: null,
              tipoCambioRegularizacion: 1,
              costoUnitario: costoPorMl,
              cantidadInicial: dto.cantidadMl,
              cantidadDisponible: dto.cantidadMl,
            },
          });
          const mov = await tx.movimientoDecant.create({
            data: {
              tipo: TipoMovimientoDecant.INGRESO,
              varianteId: dto.varianteId,
              almacenId: dto.almacenId,
              cantidadMl: dto.cantidadMl,
              costoTotal: redondear2(Number(costoPorMl) * dto.cantidadMl),
              nota: dto.nota.trim(),
              creadoPorId: usuarioId,
              lotes: { create: [{ loteDestinoId: lote.id, cantidad: dto.cantidadMl, costoUnitario: costoPorMl }] },
            },
          });
          await tx.stock.update({
            where: { varianteId_almacenId: { varianteId: dto.varianteId, almacenId: dto.almacenId } },
            data: { cantidadFisica: { increment: dto.cantidadMl } },
          });
          return mov.id;
        },
        { timeout: 15000, maxWait: 5000 },
      );
      return await this.prisma.movimientoDecant.findUniqueOrThrow({ where: { id }, include: movimientoInclude });
    } catch (error) {
      rethrowPrismaError(error, "Decant");
    }
  }

  /** ml perdidos (derrame, merma): bajan el stock de la variante Decants, consumiendo los lotes de ml más antiguos primero. */
  async baja(dto: BajaMlDto, usuarioId: string) {
    const variante = await this.prisma.productVariant.findUnique({ where: { id: dto.varianteId }, select: { unidad: true } });
    if (!variante) throw new BadRequestException(`varianteId inválido: ${dto.varianteId}`);
    if (variante.unidad !== UnidadVariante.ML) throw new BadRequestException("Solo se pueden dar de baja ml de una variante Decants (unidad ML).");
    try {
      const id = await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
          const stockPorPar = await lockStockRows(tx, [{ varianteId: dto.varianteId, almacenId: dto.almacenId }]);
          const stock = stockPorPar.get(stockKey(dto.varianteId, dto.almacenId))!;
          const disponible = stock.cantidadFisica - stock.cantidadReservada;
          if (dto.cantidadMl > disponible) {
            throw new BadRequestException(`No hay suficientes ml disponibles: pedís ${dto.cantidadMl}, hay ${disponible}.`);
          }

          const lotes = await tx.loteCompra.findMany({
            where: { varianteId: dto.varianteId, almacenId: dto.almacenId, cantidadDisponible: { gt: 0 } },
            orderBy: [{ fecha: "asc" }, { id: "asc" }],
          });
          let faltan = dto.cantidadMl;
          let costoTotal = 0;
          const lotesMov: { loteOrigenId: string; cantidad: number; costoUnitario: Prisma.Decimal }[] = [];
          for (const lote of lotes) {
            if (faltan <= 0) break;
            const toma = Math.min(faltan, lote.cantidadDisponible);
            const resultado = await tx.loteCompra.updateMany({
              where: { id: lote.id, cantidadDisponible: { gte: toma } },
              data: { cantidadDisponible: { decrement: toma } },
            });
            if (resultado.count === 0) throw new ConflictException("Los lotes cambiaron mientras se hacía la baja. Intentá de nuevo.");
            lotesMov.push({ loteOrigenId: lote.id, cantidad: toma, costoUnitario: lote.costoUnitario });
            costoTotal += Number(lote.costoUnitario) * toma;
            faltan -= toma;
          }
          if (faltan > 0) throw new BadRequestException("Los lotes no cubren los ml pedidos.");

          const mov = await tx.movimientoDecant.create({
            data: {
              tipo: TipoMovimientoDecant.BAJA,
              varianteId: dto.varianteId,
              almacenId: dto.almacenId,
              cantidadMl: dto.cantidadMl,
              costoTotal: redondear2(costoTotal),
              nota: dto.nota?.trim() || null,
              creadoPorId: usuarioId,
              lotes: { create: lotesMov },
            },
          });
          await tx.stock.update({
            where: { varianteId_almacenId: { varianteId: dto.varianteId, almacenId: dto.almacenId } },
            data: { cantidadFisica: { decrement: dto.cantidadMl } },
          });
          return mov.id;
        },
        { timeout: 15000, maxWait: 5000 },
      );
      return await this.prisma.movimientoDecant.findUniqueOrThrow({ where: { id }, include: movimientoInclude });
    } catch (error) {
      rethrowPrismaError(error, "Decant");
    }
  }

  /**
   * Deshace una conversión anterior o un ingreso de regularización: quita los ml, y los frascos vuelven al stock (o el saldo al
   * conteo de probadores si vino de ahí; un ingreso no devuelve nada). Solo si esos ml siguen intactos (sin ventas ni bajas).
   */
  async deshacer(id: string) {
    const mov = await this.prisma.movimientoDecant.findUnique({ where: { id }, include: { lotes: true } });
    if (!mov) throw new NotFoundException("Movimiento no encontrado.");
    const desdeProbador = mov.tipo === TipoMovimientoDecant.DESDE_PROBADOR;
    const esIngreso = mov.tipo === TipoMovimientoDecant.INGRESO;
    if (mov.tipo !== TipoMovimientoDecant.CONVERSION && !desdeProbador && !esIngreso) throw new BadRequestException("Solo se pueden deshacer conversiones e ingresos.");
    if (mov.revertidoAt) throw new BadRequestException("Este movimiento ya se deshizo.");
    const varianteOrigenId = mov.varianteOrigenId;
    if (!esIngreso && !varianteOrigenId) throw new BadRequestException("La conversión no tiene variante de origen.");
    try {
      await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
          const stockPorPar = await lockStockRows(tx, [
            ...(varianteOrigenId ? [{ varianteId: varianteOrigenId, almacenId: mov.almacenId }] : []),
            { varianteId: mov.varianteId, almacenId: mov.almacenId },
          ]);
          const stockMl = stockPorPar.get(stockKey(mov.varianteId, mov.almacenId))!;
          if (stockMl.cantidadFisica - stockMl.cantidadReservada < mov.cantidadMl) {
            throw new ConflictException("Esos ml ya no están disponibles (hay ventas reservadas o ya se vendieron): no se puede deshacer.");
          }

          for (const l of mov.lotes) {
            if (!l.loteDestinoId) continue;
            const loteMl = await tx.loteCompra.findUniqueOrThrow({ where: { id: l.loteDestinoId } });
            const consumos = await tx.loteCompraConsumo.count({ where: { loteCompraId: loteMl.id } });
            if (consumos > 0 || loteMl.cantidadDisponible !== loteMl.cantidadInicial) {
              throw new ConflictException("Parte de esos ml ya se vendió, se dio de baja o se movió: no se puede deshacer.");
            }
            await tx.loteCompra.update({ where: { id: loteMl.id }, data: { cantidadDisponible: 0 } });
            // Desde probadores el frasco no vuelve al lote: nunca estuvo "en stock" al convertir, solo se devuelve el saldo del probador.
            if (!desdeProbador && !esIngreso && l.loteOrigenId) await tx.loteCompra.update({ where: { id: l.loteOrigenId }, data: { cantidadDisponible: { increment: l.cantidad } } });
          }
          if (desdeProbador) {
            await tx.movimientoProbador.updateMany({ where: { decantMovimientoId: id }, data: { revertidoAt: new Date() } });
          } else if (!esIngreso) {
            await tx.stock.update({
              where: { varianteId_almacenId: { varianteId: varianteOrigenId!, almacenId: mov.almacenId } },
              data: { cantidadFisica: { increment: mov.cantidadFrascos } },
            });
          }
          await tx.stock.update({
            where: { varianteId_almacenId: { varianteId: mov.varianteId, almacenId: mov.almacenId } },
            data: { cantidadFisica: { decrement: mov.cantidadMl } },
          });
          await tx.movimientoDecant.update({ where: { id }, data: { revertidoAt: new Date() } });
        },
        { timeout: 15000, maxWait: 5000 },
      );
      return await this.prisma.movimientoDecant.findUniqueOrThrow({ where: { id }, include: movimientoInclude });
    } catch (error) {
      rethrowPrismaError(error, "Decant");
    }
  }
}
