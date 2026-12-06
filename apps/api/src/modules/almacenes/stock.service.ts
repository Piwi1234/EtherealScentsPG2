import { tipoCambioDeLote } from "./lote-tipo-cambio";
import { Injectable } from "@nestjs/common";
import { EstadoEnvio, EstadoProforma, EstadoSolicitudStock, OrigenAsignacion, Prisma, TipoProforma, UnidadVariante } from "@app/database";
import { getPagination } from "@app/shared";
import { PrismaService } from "../../common/prisma.service";
import { normalizarBusqueda } from "../../common/busqueda";
import { transitoCompras } from "./transito-compras.util";

const stockInclude = {
  variante: {
    select: {
      id: true,
      variantCode: true,
      isDefault: true,
      unidad: true,
      // attributeValues+variantOptionValues: atributos marcados mostrarEnProforma (NONE y MULTI_VALUE
      // respectivamente). options: qué distingue a ESTA variante puntual (ej. "Tamaño: 50 ML") —
      // juntos arman la etiqueta que reemplaza al código de producto en la tabla de Existencias.
      product: {
        select: {
          id: true,
          name: true,
          productCode: true,
          imageUrl: true,
          categoryId: true,
          category: { select: { id: true, name: true } },
          brand: { select: { id: true, name: true } },
          attributeValues: { include: { attribute: true, option: true } },
          variantOptionValues: { include: { attribute: true } },
        },
      },
      options: { include: { optionValue: { include: { attribute: true } } } },
    },
  },
  almacen: { select: { id: true, nombre: true } },
} as const;

const loteInclude = {
  variante: {
    select: { id: true, variantCode: true, unidad: true, product: { select: { id: true, name: true, productCode: true } } },
  },
  almacen: { select: { id: true, nombre: true } },
  // Para poder valorar el costo unitario en Bs con el tipo de cambio propio de la compra que trajo
  // este lote (no el tipo de cambio del sistema, que puede haber cambiado después).
  proformaDetalle: { select: { proforma: { select: { tipoCambioProf: true } } } },
} as const;

@Injectable()
export class StockService {
  constructor(private readonly prisma: PrismaService) {}

  /** El filtro de categoría del frontend solo ofrece categorías padre — acá se expande a ese padre
   * más todas sus subcategorías (a cualquier profundidad), porque los productos se categorizan en la
   * subcategoría, no en el padre directamente (mismo criterio que en Seguimiento). */
  private async collectCategoryIds(rootId: string): Promise<string[]> {
    const ids = [rootId];
    let frontier = [rootId];
    while (frontier.length > 0) {
      const children = await this.prisma.category.findMany({ where: { parentId: { in: frontier } }, select: { id: true } });
      if (children.length === 0) break;
      frontier = children.map((c) => c.id);
      ids.push(...frontier);
    }
    return ids;
  }

  async findAll(query: {
    page?: string;
    pageSize?: string;
    almacenId?: string;
    search?: string;
    categoryId?: string;
    brandId?: string;
  }) {
    const { page, pageSize, skip, take } = getPagination({
      page: query.page ?? "1",
      pageSize: query.pageSize ?? "20",
    });

    const categoryIds = query.categoryId ? await this.collectCategoryIds(query.categoryId) : undefined;

    const where: Prisma.StockWhereInput = {
      almacenId: query.almacenId,
      OR: [{ cantidadFisica: { gt: 0 } }, { cantidadEnTransito: { gt: 0 } }],
      variante: {
        product: {
          categoryId: categoryIds ? { in: categoryIds } : undefined,
          brandId: query.brandId,
        },
        ...(query.search
          ? {
              OR: [
                { variantCode: { contains: query.search, mode: "insensitive" } },
                { product: { nameSearch: { contains: normalizarBusqueda(query.search.trim()) } } },
                { product: { productCode: { contains: query.search, mode: "insensitive" } } },
              ],
            }
          : {}),
      },
    };

    const [items, total] = await Promise.all([
      this.prisma.stock.findMany({
        where,
        skip,
        take,
        orderBy: [{ almacen: { nombre: "asc" } }, { variante: { product: { name: "asc" } } }],
        include: stockInclude,
      }),
      this.prisma.stock.count({ where }),
    ]);

    return { items, total, page, pageSize };
  }

  async findLotes(query: {
    page?: string;
    pageSize?: string;
    varianteId?: string;
    almacenId?: string;
    estado?: "disponible" | "agotado";
  }) {
    const { page, pageSize, skip, take } = getPagination({
      page: query.page ?? "1",
      pageSize: query.pageSize ?? "20",
    });

    const where: Prisma.LoteCompraWhereInput = {
      varianteId: query.varianteId,
      almacenId: query.almacenId,
      cantidadDisponible: query.estado === "disponible" ? { gt: 0 } : query.estado === "agotado" ? 0 : undefined,
    };

    const [items, total] = await Promise.all([
      this.prisma.loteCompra.findMany({ where, skip, take, orderBy: { fecha: "desc" }, include: loteInclude }),
      this.prisma.loteCompra.count({ where }),
    ]);

    return { items, total, page, pageSize };
  }

  /**
   * Existencias por PRODUCTO (una fila por variante, sumando los almacenes — o solo el elegido): físico, reservado,
   * en tránsito, disponible y valor en Bs, más los indicadores de todo lo filtrado.
   */
  async resumen(query: {
    page?: string;
    pageSize?: string;
    almacenId?: string;
    search?: string;
    categoryId?: string;
    brandId?: string;
    estado?: "SIN_DISPONIBLE" | "CON_DISPONIBLE";
    sort?: string;
    dir?: string;
  }) {
    const { page, pageSize, skip, take } = getPagination({ page: query.page ?? "1", pageSize: query.pageSize ?? "20" });
    // «decants» no es una categoría: es el filtro de los ml de decants (variantes en ml), que van aparte de las categorías.
    const soloDecants = query.categoryId === "decants";
    const categoryIds = query.categoryId && !soloDecants ? await this.collectCategoryIds(query.categoryId) : undefined;

    // La categoría NO entra en este filtro: se aplica más abajo, en memoria, para poder contar cuántos productos hay en cada
    // categoría con el resto de los filtros puestos (los conteos de los chips de categoría).
    const varianteWhere: Prisma.ProductVariantWhereInput = {
      product: { brandId: query.brandId },
      ...(query.search
        ? {
            OR: [
              { variantCode: { contains: query.search, mode: "insensitive" } },
              { product: { nameSearch: { contains: normalizarBusqueda(query.search.trim()) } } },
              { product: { productCode: { contains: query.search, mode: "insensitive" } } },
              { product: { brand: { nameSearch: { contains: normalizarBusqueda(query.search.trim()) } } } },
            ],
          }
        : {}),
    };
    const where: Prisma.StockWhereInput = {
      almacenId: query.almacenId,
      OR: [{ cantidadFisica: { gt: 0 } }, { cantidadEnTransito: { gt: 0 } }, { cantidadReservada: { gt: 0 } }],
      variante: varianteWhere,
    };

    const grupos = await this.prisma.stock.groupBy({
      by: ["varianteId"],
      where,
      _sum: { cantidadFisica: true, cantidadReservada: true, cantidadEnTransito: true, cantidadReservadaTransito: true },
      _count: { almacenId: true },
    });

    // Lo que viaja de verdad (recogido y no recibido), incluido lo ya ligado a notas: Stock.cantidadEnTransito solo
    // lleva lo libre, así que un producto con todo su tránsito ligado a notas no aparecía ni en la columna ni en la lista.
    const transitoPorVariante = new Map<string, { total: number; ligado: number }>();
    for (const t of await transitoCompras(this.prisma, { almacenId: query.almacenId, varianteWhere })) {
      const acc = transitoPorVariante.get(t.varianteId) ?? { total: 0, ligado: 0 };
      acc.total += t.total;
      acc.ligado += t.ligado;
      transitoPorVariante.set(t.varianteId, acc);
    }

    const filasStock = grupos.map((g) => {
      const fisica = g._sum.cantidadFisica ?? 0;
      const reservada = g._sum.cantidadReservada ?? 0;
      const libre = g._sum.cantidadEnTransito ?? 0;
      const t = transitoPorVariante.get(g.varianteId);
      return {
        varianteId: g.varianteId,
        almacenes: g._count.almacenId,
        cantidadFisica: fisica,
        cantidadReservada: reservada,
        // En tránsito = todo lo que viaja; reservado de tránsito = lo apartado por ventas + lo ligado a notas.
        cantidadEnTransito: Math.max(libre, t?.total ?? 0),
        cantidadReservadaTransito: (g._sum.cantidadReservadaTransito ?? 0) + (t?.ligado ?? 0),
        disponible: fisica - reservada,
      };
    });
    const conStock = new Set(grupos.map((g) => g.varianteId));
    const filasSoloTransito = Array.from(transitoPorVariante.entries())
      .filter(([varianteId, t]) => !conStock.has(varianteId) && t.total > 0)
      .map(([varianteId, t]) => ({
        varianteId,
        almacenes: 0,
        cantidadFisica: 0,
        cantidadReservada: 0,
        cantidadEnTransito: t.total,
        cantidadReservadaTransito: t.ligado,
        disponible: 0,
      }));
    const filas = [...filasStock, ...filasSoloTransito].filter((f) =>
      query.estado === "SIN_DISPONIBLE" ? f.disponible <= 0 : query.estado === "CON_DISPONIBLE" ? f.disponible > 0 : true,
    );

    // Valor en Bs de los lotes con saldo: costo (en la moneda de la compra) × tipo de cambio de ESA compra.
    const ids = filas.map((f) => f.varianteId);
    const valores = ids.length
      ? await this.prisma.$queryRaw<{ varianteId: string; valor: number | null }[]>`
          SELECT l."variante_id" AS "varianteId", SUM(l."cantidad_disponible" * l."costo_unitario" * COALESCE(p."tipo_cambio_prof", 0))::float AS "valor"
          FROM "lotes_compra" l
          JOIN "proforma_detalles" d ON d."id" = l."proforma_detalle_id"
          JOIN "proformas" p ON p."id" = d."proforma_id"
          WHERE l."variante_id" = ANY(${ids}::uuid[]) AND l."cantidad_disponible" > 0
            ${query.almacenId ? Prisma.sql`AND l."almacen_id" = ${query.almacenId}::uuid` : Prisma.empty}
          GROUP BY l."variante_id"
        `
      : [];
    const valorPorVariante = new Map(valores.map((v) => [v.varianteId, Math.round((v.valor ?? 0) * 100) / 100]));

    const variantes = await this.prisma.productVariant.findMany({ where: { id: { in: ids } }, select: stockInclude.variante.select });
    const porId = new Map(variantes.map((v) => [v.id, v]));
    const conVariante = filas
      .map((f) => ({ ...f, variante: porId.get(f.varianteId)!, valorBs: valorPorVariante.get(f.varianteId) ?? 0 }))
      .filter((f) => f.variante);

    // Productos y unidades por categoría (la propia del producto), con todos los filtros menos el de categoría.
    const conteo = new Map<string, { categoryId: string; productos: number; unidades: number }>();
    for (const f of conVariante) {
      if (f.variante.unidad === UnidadVariante.ML) continue;
      const c = conteo.get(f.variante.product.categoryId) ?? { categoryId: f.variante.product.categoryId, productos: 0, unidades: 0 };
      c.productos += 1;
      c.unidades += f.cantidadFisica;
      conteo.set(f.variante.product.categoryId, c);
    }

    const categoriaSet = categoryIds ? new Set(categoryIds) : null;
    const decantsTotal = conVariante.filter((f) => f.variante.unidad === UnidadVariante.ML).length;
    // Una categoría trae solo sus piezas (los decants se ven con su propio filtro); «Todas» trae todo.
    const filtradas = soloDecants
      ? conVariante.filter((f) => f.variante.unidad === UnidadVariante.ML)
      : categoriaSet
        ? conVariante.filter((f) => categoriaSet.has(f.variante.product.categoryId) && f.variante.unidad !== UnidadVariante.ML)
        : conVariante;

    // Unidades (frascos, vapes…) por un lado y ml de decants por otro: sumar piezas con mililitros no significa nada.
    const piezas = filtradas.filter((f) => f.variante.unidad !== UnidadVariante.ML);
    const decants = filtradas.filter((f) => f.variante.unidad === UnidadVariante.ML);
    const indicadores = {
      productos: filtradas.length,
      unidadesFisicas: piezas.reduce((n, f) => n + f.cantidadFisica, 0),
      reservadas: piezas.reduce((n, f) => n + f.cantidadReservada, 0),
      enTransito: piezas.reduce((n, f) => n + f.cantidadEnTransito, 0),
      reservadoTransito: piezas.reduce((n, f) => n + f.cantidadReservadaTransito, 0),
      mlDecants: decants.reduce((n, f) => n + f.cantidadFisica, 0),
      mlDecantsReservados: decants.reduce((n, f) => n + f.cantidadReservada, 0),
      perfumesDecants: decants.length,
      sinDisponible: filtradas.filter((f) => f.disponible <= 0).length,
      valorBs: Math.round(filtradas.reduce((n, f) => n + f.valorBs, 0) * 100) / 100,
    };

    // Orden: por la columna pedida y, a igualdad, por marca y producto (que también es el orden por defecto).
    const dir = query.dir === "desc" ? -1 : 1;
    const porProducto = (a: (typeof filtradas)[number], b: (typeof filtradas)[number]) =>
      (a.variante.product.brand?.name ?? "").localeCompare(b.variante.product.brand?.name ?? "", "es", { sensitivity: "base" }) ||
      a.variante.product.name.localeCompare(b.variante.product.name, "es", { sensitivity: "base" });
    const valorDe = (f: (typeof filtradas)[number]): number | string => {
      switch (query.sort) {
        case "categoria":
          return f.variante.product.category.name;
        case "disponible":
          return f.disponible;
        case "fisica":
          return f.cantidadFisica;
        case "reservada":
          return f.cantidadReservada;
        case "transito":
          return f.cantidadEnTransito;
        case "valor":
          return f.valorBs;
        case "almacenes":
          return f.almacenes;
        default:
          return "";
      }
    };
    const ordenadas = [...filtradas].sort((a, b) => {
      if (!query.sort || query.sort === "producto") return porProducto(a, b) * dir;
      const va = valorDe(a);
      const vb = valorDe(b);
      const cmp = typeof va === "string" ? va.localeCompare(String(vb), "es", { sensitivity: "base" }) : (va as number) - (vb as number);
      return cmp * dir || porProducto(a, b);
    });

    return { items: ordenadas.slice(skip, skip + take), total: ordenadas.length, page, pageSize, indicadores, categorias: Array.from(conteo.values()), decants: decantsTotal };
  }

  /**
   * Todo lo que hay detrás de un producto: dónde está (por almacén), de qué lotes y a qué costo, para qué ventas está
   * reservado, qué faltantes de ventas lo esperan, qué compras vienen en camino y qué solicitudes de stock lo piden.
   */
  async detalleVariante(varianteId: string) {
    const ventaAprobada = { tipo: TipoProforma.VENTA, estado: EstadoProforma.APROBADA };
    const ventaSelect = { select: { id: true, codigo: true, fecha: true, cliente: { select: { id: true, nombre: true } } } };
    const [almacenes, lotes, reservas, faltantes, compras, solicitudes] = await Promise.all([
      this.prisma.stock.findMany({ where: { varianteId }, include: stockInclude, orderBy: { almacen: { nombre: "asc" } } }),
      this.prisma.loteCompra.findMany({
        where: { varianteId, cantidadDisponible: { gt: 0 } },
        orderBy: { fecha: "asc" },
        select: {
          id: true,
          fecha: true,
          costoUnitario: true,
          cantidadInicial: true,
          cantidadDisponible: true,
          almacen: { select: { id: true, nombre: true } },
          proformaDetalle: { select: { proveedor: { select: { id: true, nombre: true } }, proforma: { select: { id: true, codigo: true, tipoCambioProf: true } } } },
          tipoCambioRegularizacion: true,
        },
      }),
      this.prisma.proformaDetalleAsignacion.findMany({
        where: {
          origen: { in: [OrigenAsignacion.STOCK, OrigenAsignacion.EN_TRANSITO] },
          cantidad: { gt: 0 },
          proformaDetalle: { varianteId, proforma: ventaAprobada },
        },
        orderBy: { createdAt: "asc" },
        select: { id: true, cantidad: true, origen: true, almacen: { select: { id: true, nombre: true } }, proformaDetalle: { select: { proforma: ventaSelect } } },
      }),
      this.prisma.proformaDetalleAsignacion.findMany({
        where: { origen: OrigenAsignacion.PROCURA, cantidad: { gt: 0 }, proformaDetalle: { varianteId, proforma: ventaAprobada } },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          cantidad: true,
          compraDetalle: { select: { proforma: { select: { id: true, codigo: true } } } },
          proformaDetalle: { select: { proforma: ventaSelect } },
        },
      }),
      this.prisma.proformaDetalle.findMany({
        where: { varianteId, proforma: { tipo: TipoProforma.COMPRA, estado: EstadoProforma.APROBADA } },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          cantidad: true,
          proveedor: { select: { id: true, nombre: true } },
          proforma: { select: { id: true, codigo: true, almacen: { select: { id: true, nombre: true } } } },
          recojoLineas: { select: { cantidad: true } },
          envioItems: { where: { envio: { estado: { not: EstadoEnvio.ANULADO } } }, select: { cantidad: true, cantidadRecibida: true, envio: { select: { estado: true } } } },
        },
      }),
      this.prisma.solicitudStockLinea.findMany({
        where: { varianteId, solicitud: { estado: EstadoSolicitudStock.ABIERTA } },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          cantidad: true,
          cantidadRecibida: true,
          solicitud: { select: { id: true, codigo: true } },
          compraDetalle: { select: { proforma: { select: { id: true, codigo: true } } } },
        },
      }),
    ]);

    const lotesBs = lotes.map((l) => {
      const tc = tipoCambioDeLote(l);
      const costoUsd = Number(l.costoUnitario);
      return { ...l, costoUsd, costoBs: tc ? Math.round(costoUsd * tc * 100) / 100 : null };
    });
    const unidadesConCosto = lotesBs.filter((l) => l.costoBs !== null).reduce((n, l) => n + l.cantidadDisponible, 0);
    const valorBs = lotesBs.reduce((n, l) => n + (l.costoBs ?? 0) * l.cantidadDisponible, 0);

    const enCamino = compras
      .map((c) => {
        const recogido = c.recojoLineas.reduce((n, r) => n + r.cantidad, 0);
        const enviado = c.envioItems.filter((i) => i.envio.estado !== EstadoEnvio.ARMANDO).reduce((n, i) => n + i.cantidad, 0);
        const recibido = c.envioItems.reduce((n, i) => n + i.cantidadRecibida, 0);
        return { id: c.id, compra: c.proforma, proveedor: c.proveedor, cantidad: c.cantidad, recogido, enviado, recibido, pendiente: c.cantidad - recibido };
      })
      .filter((c) => c.pendiente > 0);

    // Tránsito por almacén destino: total que viaja y lo ya ligado a notas (los almacenes sin fila de stock se agregan en cero).
    const transito = await transitoCompras(this.prisma, { varianteId });
    const sinFila = transito.filter((t) => !almacenes.some((a) => a.almacenId === t.almacenId));
    const almacenesExtra = sinFila.length
      ? await this.prisma.almacen.findMany({ where: { id: { in: sinFila.map((t) => t.almacenId) } }, select: { id: true, nombre: true } })
      : [];
    const almacenesConTransito = [
      ...almacenes,
      ...almacenesExtra.map((al) => ({
        varianteId,
        almacenId: al.id,
        cantidadFisica: 0,
        cantidadReservada: 0,
        cantidadEnTransito: 0,
        cantidadReservadaTransito: 0,
        updatedAt: new Date(),
        variante: almacenes[0]?.variante,
        almacen: al,
      })),
    ].map((a) => {
      const t = transito.find((x) => x.almacenId === a.almacenId);
      return {
        ...a,
        transitoTotal: Math.max(a.cantidadEnTransito, t?.total ?? 0),
        transitoReservado: a.cantidadReservadaTransito + (t?.ligado ?? 0),
      };
    });

    return {
      almacenes: almacenesConTransito,
      lotes: lotesBs,
      costoPromedioBs: unidadesConCosto > 0 ? Math.round((valorBs / unidadesConCosto) * 100) / 100 : null,
      valorBs: Math.round(valorBs * 100) / 100,
      reservas,
      faltantes,
      enCamino,
      solicitudes: solicitudes.filter((s) => s.cantidad - s.cantidadRecibida > 0),
    };
  }
}
