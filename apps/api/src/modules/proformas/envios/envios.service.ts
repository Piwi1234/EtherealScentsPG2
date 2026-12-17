import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { EstadoEnvio, EstadoProforma, Prisma, TipoProforma } from "@app/database";
import { getPagination } from "@app/shared";
import { PrismaService } from "../../../common/prisma.service";
import { filtroProductoPorPalabras, palabrasBusqueda } from "../../../common/busqueda";
import { rethrowPrismaError } from "../../../common/prisma-errors";
import { generateUniqueEntityCode } from "../../../catalog/entity-code";
import { CategoryService } from "../../../catalog/category/category.service";
import { ProformaHistorialService } from "../proforma-historial.service";
import { lockStockRows, stockKey } from "../stock-lock.util";
import { resolverProcuraPendiente } from "../procura.util";
import { recalcularTransitoLinea } from "../transito.util";
import { CreateEnvioDto, CreateRecepcionDto, EnvioItemDto, QueryEnvioDto, TipoCambioCompraDto, UpdateEnvioDto, UpdateEnvioItemDto, UpdateTiposCambioDto, CorregirCostosDto } from "./dto/envio.dto";

const varianteInclude = {
  product: { include: { brand: true, category: { select: { id: true, name: true } } } },
  options: { include: { optionValue: { include: { attribute: true } } } },
} satisfies Prisma.ProductVariantInclude;

const itemInclude = {
  compraDetalle: {
    select: {
      id: true,
      cantidad: true,
      proveedor: { select: { id: true, nombre: true } },
      proforma: { select: { id: true, codigo: true, estado: true, tipoCambioProf: true } },
      variante: { include: varianteInclude },
      // Costos estimados de la compra: se corrigen con los reales al recibir (el precio de compra no se edita).
      precioCompra: true,
      costoEnvio: true,
      costoSeguridad: true,
      costoLogistica: true,
    },
  },
} satisfies Prisma.EnvioItemInclude;

const envioInclude = {
  almacenDestino: true,
  creadoPor: { select: { id: true, nombre: true } },
  // Alfabético por producto (y por variante dentro del mismo producto).
  items: {
    include: itemInclude,
    orderBy: [
      { compraDetalle: { variante: { product: { name: "asc" as const } } } },
      { compraDetalle: { variante: { variantCode: "asc" as const } } },
    ],
  },
  recepciones: {
    orderBy: { fecha: "desc" as const },
    include: {
      creadoPor: { select: { id: true, nombre: true } },
      items: { include: { varianteRecibida: { include: varianteInclude }, envioItem: { select: { id: true, compraDetalleId: true } } } },
    },
  },
} satisfies Prisma.EnvioInclude;

/**
 * Un envío agrupa PRODUCTOS ya recogidos (con su cantidad) de una o varias compras y proveedores que viajan
 * juntos a un almacén. Una línea de compra puede repartirse en varios envíos y la recepción puede ser parcial:
 * lo que no llegó sigue "en camino" en el envío. Es el ÚNICO camino para recibir mercadería: cada recepción crea
 * los lotes y el stock con lo que realmente llegó, y una compra se completa cuando todas sus líneas llegaron.
 */
@Injectable()
export class EnviosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly historial: ProformaHistorialService,
    private readonly categories: CategoryService,
  ) {}

  async findAll(query: QueryEnvioDto) {
    const { page, pageSize, skip, take } = getPagination({
      page: String(query.page ?? 1),
      pageSize: String(query.limit ?? 20),
    });
    // Filtros por contenido: producto o marca (cada palabra exige su match), categoría y proveedor miran los productos del envío.
    const palabras = palabrasBusqueda(query.search);
    const categoryIds = query.categoryId ? await this.categories.getDescendantIds(query.categoryId) : undefined;
    const filtroProducto: Prisma.ProductWhereInput = {
      categoryId: categoryIds ? { in: categoryIds } : undefined,
      brandId: query.marcaId,
      ...(palabras.length > 0
        ? {
            AND: filtroProductoPorPalabras(palabras),
          }
        : {}),
    };
    const hayFiltroDeContenido = Boolean(query.proveedorId || categoryIds || query.marcaId || palabras.length > 0);
    const where: Prisma.EnvioWhereInput = {
      estado: query.estado,
      almacenDestinoId: query.almacenId,
      ...(hayFiltroDeContenido
        ? { items: { some: { compraDetalle: { proveedorId: query.proveedorId, variante: { product: filtroProducto } } } } }
        : {}),
    };

    // Lo que depende de sumar unidades (faltantes) no se puede pedir a la base: se calcula con las cantidades de cada envío.
    const orden = query.orden ?? "recientes";
    let idsOrdenados: string[] | null = null;
    if (query.conFaltantes || orden === "faltantes") {
      const filas = await this.prisma.envio.findMany({
        where: { ...where, ...(query.conFaltantes ? { estado: EstadoEnvio.EN_TRANSITO } : {}) },
        select: { id: true, estado: true, createdAt: true, items: { select: { cantidad: true, cantidadRecibida: true } } },
        orderBy: { createdAt: "desc" },
      });
      const calc = filas.map((f) => {
        const total = f.items.reduce((n, i) => n + i.cantidad, 0);
        const recibidas = f.items.reduce((n, i) => n + i.cantidadRecibida, 0);
        return { id: f.id, estado: f.estado, faltan: total - recibidas, parcial: recibidas > 0 && recibidas < total };
      });
      const elegidos = query.conFaltantes ? calc.filter((c) => c.estado === EstadoEnvio.EN_TRANSITO && c.parcial) : calc;
      // Más faltantes primero; los envíos anulados o sin faltantes quedan al final, en su orden de creación.
      if (orden === "faltantes") elegidos.sort((a, b) => (b.estado === EstadoEnvio.ANULADO ? 0 : b.faltan) - (a.estado === EstadoEnvio.ANULADO ? 0 : a.faltan));
      idsOrdenados = elegidos.map((c) => c.id);
    }

    const orderBy: Prisma.EnvioOrderByWithRelationInput[] =
      orden === "antiguos"
        ? [{ createdAt: "asc" }]
        : orden === "codigo"
          ? [{ codigo: "asc" }]
          : orden === "salida"
            ? [{ fechaEnvio: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }]
            : orden === "recepcion"
              ? [{ fechaRecepcion: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }]
              : [{ createdAt: "desc" }];
    const whereFinal: Prisma.EnvioWhereInput = idsOrdenados ? { id: { in: idsOrdenados.slice(skip, skip + take) } } : where;

    const [itemsDb, totalDb] = await Promise.all([
      this.prisma.envio.findMany({
        where: whereFinal,
        // Con un orden calculado la página ya viene recortada por id; si no, se pagina en la base.
        skip: idsOrdenados ? undefined : skip,
        take: idsOrdenados ? undefined : take,
        orderBy,
        // Todo el contenido del envío, para mostrarlo desplegado en la lista (productos en orden alfabético).
        include: {
          almacenDestino: true,
          creadoPor: { select: { id: true, nombre: true } },
          items: {
            include: itemInclude,
            orderBy: [
              { compraDetalle: { variante: { product: { name: "asc" as const } } } },
              { compraDetalle: { variante: { variantCode: "asc" as const } } },
            ],
          },
        },
      }),
      idsOrdenados ? Promise.resolve(idsOrdenados.length) : this.prisma.envio.count({ where }),
    ]);
    const items = idsOrdenados ? [...itemsDb].sort((a, b) => idsOrdenados!.indexOf(a.id) - idsOrdenados!.indexOf(b.id)) : itemsDb;
    return { items, total: totalDb, page, pageSize };
  }

  /** Números de las tarjetas y los contadores de la lista de envíos. */
  async resumen() {
    const inicioMes = new Date();
    inicioMes.setDate(1);
    inicioMes.setHours(0, 0, 0, 0);
    const [porEstado, vivos, recibidosMes] = await Promise.all([
      this.prisma.envio.groupBy({ by: ["estado"], _count: { _all: true } }),
      this.prisma.envio.findMany({
        where: { estado: { in: [EstadoEnvio.ARMANDO, EstadoEnvio.EN_TRANSITO] } },
        select: { estado: true, items: { select: { cantidad: true, cantidadRecibida: true } } },
      }),
      this.prisma.envio.findMany({
        where: { estado: EstadoEnvio.RECIBIDO, fechaRecepcion: { gte: inicioMes } },
        select: { items: { select: { cantidadRecibida: true } } },
      }),
    ]);
    const conteo: Record<EstadoEnvio, number> = { ARMANDO: 0, EN_TRANSITO: 0, RECIBIDO: 0, ANULADO: 0 };
    for (const g of porEstado) conteo[g.estado] = g._count._all;

    let armandoUnidades = 0;
    let enCaminoUnidades = 0;
    let conFaltantes = 0;
    let faltanUnidades = 0;
    for (const e of vivos) {
      const total = e.items.reduce((n, i) => n + i.cantidad, 0);
      const recibidas = e.items.reduce((n, i) => n + i.cantidadRecibida, 0);
      if (e.estado === EstadoEnvio.ARMANDO) {
        armandoUnidades += total;
      } else {
        enCaminoUnidades += total - recibidas;
        if (recibidas > 0 && recibidas < total) {
          conFaltantes += 1;
          faltanUnidades += total - recibidas;
        }
      }
    }
    return {
      porEstado: conteo,
      total: conteo.ARMANDO + conteo.EN_TRANSITO + conteo.RECIBIDO + conteo.ANULADO,
      armando: { envios: conteo.ARMANDO, unidades: armandoUnidades },
      enCamino: { envios: conteo.EN_TRANSITO, unidades: enCaminoUnidades },
      conFaltantes: { envios: conFaltantes, unidades: faltanUnidades },
      recibidosMes: { envios: recibidosMes.length, unidades: recibidosMes.reduce((n, e) => n + e.items.reduce((m, i) => m + i.cantidadRecibida, 0), 0) },
    };
  }

  async findOne(id: string) {
    const envio = await this.prisma.envio.findUnique({ where: { id }, include: envioInclude });
    if (!envio) throw new NotFoundException("Envío no encontrado.");
    return envio;
  }

  /** Productos recogidos que todavía no están (del todo) en un envío: lo que se puede sumar a uno. */
  async findDisponibles() {
    const lineas = await this.prisma.proformaDetalle.findMany({
      where: { proforma: { tipo: TipoProforma.COMPRA, estado: EstadoProforma.APROBADA }, recojoLineas: { some: {} } },
      orderBy: [{ variante: { product: { name: "asc" } } }, { proforma: { createdAt: "asc" } }],
      select: {
        id: true,
        cantidad: true,
        proveedor: { select: { id: true, nombre: true } },
        proforma: { select: { id: true, codigo: true, fecha: true, almacenId: true, proveedor: { select: { id: true, nombre: true } } } },
        variante: { include: varianteInclude },
        recojoLineas: { select: { cantidad: true } },
        envioItems: { where: { envio: { estado: { not: EstadoEnvio.ANULADO } } }, select: { cantidad: true } },
      },
    });
    return lineas
      .map(({ recojoLineas, envioItems, ...l }) => {
        const recogido = recojoLineas.reduce((n, r) => n + r.cantidad, 0);
        const enEnvios = envioItems.reduce((n, r) => n + r.cantidad, 0);
        return { ...l, recogido, disponible: recogido - enEnvios };
      })
      .filter((l) => l.disponible > 0);
  }

  private async assertAlmacenExists(id: string) {
    const almacen = await this.prisma.almacen.findUnique({ where: { id } });
    if (!almacen) throw new BadRequestException(`almacenDestinoId inválido: ${id}`);
  }

  private assertEstado(envio: { estado: EstadoEnvio }, permitidos: EstadoEnvio[], accion: string) {
    if (!permitidos.includes(envio.estado)) {
      throw new ConflictException(`No se puede ${accion}: el envío está en estado ${envio.estado}.`);
    }
  }

  private async lockEnvio(tx: Prisma.TransactionClient, id: string) {
    await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
    const rows = await tx.$queryRaw<{ estado: EstadoEnvio; almacenDestinoId: string }[]>`
      SELECT "estado", "almacen_destino_id" AS "almacenDestinoId" FROM "envios" WHERE "id" = ${id}::uuid FOR UPDATE
    `;
    if (!rows[0]) throw new NotFoundException("Envío no encontrado.");
    return rows[0];
  }

  /**
   * Unidades de una línea de compra que se pueden sumar a un envío: lo recogido menos lo que ya está en envíos
   * vigentes. Bloquea la compra para que dos envíos no tomen las mismas unidades a la vez.
   */
  private async disponibleDeLinea(tx: Prisma.TransactionClient, compraDetalleId: string, ignorarItemId?: string) {
    const linea = await tx.proformaDetalle.findUnique({
      where: { id: compraDetalleId },
      select: {
        proformaId: true,
        proforma: { select: { tipo: true, estado: true, codigo: true, almacenId: true } },
        recojoLineas: { select: { cantidad: true } },
        envioItems: { where: { envio: { estado: { not: EstadoEnvio.ANULADO } } }, select: { id: true, cantidad: true } },
      },
    });
    if (!linea) throw new BadRequestException(`Línea de compra inválida: ${compraDetalleId}`);
    if (linea.proforma.tipo !== TipoProforma.COMPRA) throw new BadRequestException(`${linea.proforma.codigo} no es una proforma de compra.`);
    if (linea.proforma.estado !== EstadoProforma.APROBADA) {
      throw new ConflictException(`${linea.proforma.codigo} tiene que estar APROBADA para enviar sus productos (está ${linea.proforma.estado}).`);
    }
    await tx.$queryRaw`SELECT "id" FROM "proformas" WHERE "id" = ${linea.proformaId}::uuid FOR UPDATE`;
    const recogido = linea.recojoLineas.reduce((n, r) => n + r.cantidad, 0);
    const enEnvios = linea.envioItems.filter((i) => i.id !== ignorarItemId).reduce((n, i) => n + i.cantidad, 0);
    return { disponible: recogido - enEnvios, codigo: linea.proforma.codigo, almacenId: linea.proforma.almacenId };
  }

  private generateCodigo() {
    return generateUniqueEntityCode(async (code) => {
      const existing = await this.prisma.envio.findUnique({ where: { codigo: code }, select: { id: true } });
      return Boolean(existing);
    });
  }

  private async sumarItem(tx: Prisma.TransactionClient, envioId: string, item: EnvioItemDto) {
    const { disponible, codigo, almacenId } = await this.disponibleDeLinea(tx, item.compraDetalleId);
    const envio = await tx.envio.findUniqueOrThrow({ where: { id: envioId }, select: { almacenDestinoId: true, almacenDestino: { select: { nombre: true } } } });
    if (almacenId && almacenId !== envio.almacenDestinoId) {
      throw new ConflictException(`${codigo} tiene otro almacén destino distinto al del envío (${envio.almacenDestino.nombre}). Cambiá el almacén de la compra o el del envío.`);
    }
    if (item.cantidad > disponible) {
      throw new ConflictException(`De ${codigo} solo hay ${Math.max(0, disponible)} unidad(es) recogida(s) sin enviar y quisiste enviar ${item.cantidad}.`);
    }
    const existente = await tx.envioItem.findUnique({ where: { envioId_compraDetalleId: { envioId, compraDetalleId: item.compraDetalleId } } });
    if (existente) {
      await tx.envioItem.update({ where: { id: existente.id }, data: { cantidad: { increment: item.cantidad } } });
    } else {
      await tx.envioItem.create({ data: { envioId, compraDetalleId: item.compraDetalleId, cantidad: item.cantidad } });
    }
  }

  async create(dto: CreateEnvioDto, usuarioId: string) {
    await this.assertAlmacenExists(dto.almacenDestinoId);
    const codigo = await this.generateCodigo();
    try {
      const envio = await this.prisma.$transaction(
        async (tx) => {
          const creado = await tx.envio.create({
            data: { codigo, almacenDestinoId: dto.almacenDestinoId, nota: dto.nota, creadoPorId: usuarioId },
          });
          for (const item of dto.items ?? []) await this.sumarItem(tx, creado.id, item);
          return creado;
        },
        { timeout: 15000, maxWait: 5000 },
      );
      return this.findOne(envio.id);
    } catch (error) {
      rethrowPrismaError(error, "Envío");
    }
  }

  /** La nota al pie se puede editar en cualquier estado (es solo texto del PDF). */
  async updateNotaPie(id: string, notaPie: string | undefined) {
    const envio = await this.prisma.envio.findUnique({ where: { id }, select: { id: true } });
    if (!envio) throw new NotFoundException("Envío no encontrado.");
    await this.prisma.envio.update({ where: { id }, data: { notaPie: notaPie?.trim() || null } });
    return this.findOne(id);
  }

  async update(id: string, dto: UpdateEnvioDto) {
    const envio = await this.findOne(id);
    this.assertEstado(envio, [EstadoEnvio.ARMANDO], "editar");
    if (dto.almacenDestinoId) await this.assertAlmacenExists(dto.almacenDestinoId);
    await this.prisma.envio.update({ where: { id }, data: { almacenDestinoId: dto.almacenDestinoId, nota: dto.nota } });
    return this.findOne(id);
  }

  async agregarItem(id: string, dto: EnvioItemDto) {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const lock = await this.lockEnvio(tx, id);
          this.assertEstado(lock, [EstadoEnvio.ARMANDO], "agregar productos");
          await this.sumarItem(tx, id, dto);
        },
        { timeout: 15000, maxWait: 5000 },
      );
    } catch (error) {
      rethrowPrismaError(error, "Envío");
    }
    return this.findOne(id);
  }

  async updateItem(id: string, itemId: string, dto: UpdateEnvioItemDto) {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const lock = await this.lockEnvio(tx, id);
          this.assertEstado(lock, [EstadoEnvio.ARMANDO], "editar productos");
          const item = await tx.envioItem.findFirst({ where: { id: itemId, envioId: id } });
          if (!item) throw new NotFoundException("Ese producto no está en este envío.");
          const { disponible, codigo } = await this.disponibleDeLinea(tx, item.compraDetalleId, itemId);
          if (dto.cantidad > disponible) {
            throw new ConflictException(`De ${codigo} solo hay ${Math.max(0, disponible)} unidad(es) recogida(s) para este envío y quisiste ${dto.cantidad}.`);
          }
          await tx.envioItem.update({ where: { id: itemId }, data: { cantidad: dto.cantidad } });
        },
        { timeout: 15000, maxWait: 5000 },
      );
    } catch (error) {
      rethrowPrismaError(error, "Envío");
    }
    return this.findOne(id);
  }

  async quitarItem(id: string, itemId: string) {
    const envio = await this.findOne(id);
    this.assertEstado(envio, [EstadoEnvio.ARMANDO], "quitar productos");
    if (!envio.items.some((i) => i.id === itemId)) throw new NotFoundException("Ese producto no está en este envío.");
    await this.prisma.envioItem.delete({ where: { id: itemId } });
    return this.findOne(id);
  }

  async marcarEnTransito(id: string) {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const lock = await this.lockEnvio(tx, id);
          this.assertEstado(lock, [EstadoEnvio.ARMANDO], "marcar en tránsito");
          const items = await tx.envioItem.findMany({
            where: { envioId: id },
            select: { compraDetalleId: true, compraDetalle: { select: { varianteId: true, proforma: { select: { codigo: true, estado: true } } } } },
          });
          if (items.length === 0) throw new ConflictException("El envío no tiene productos.");
          for (const i of items) {
            if (i.compraDetalle.proforma.estado !== EstadoProforma.APROBADA) {
              throw new ConflictException(`${i.compraDetalle.proforma.codigo} ya no está aprobada: sacá sus productos del envío.`);
            }
          }

          await tx.envio.update({ where: { id }, data: { estado: EstadoEnvio.EN_TRANSITO, fechaEnvio: new Date() } });
          // Recién ahora lo del envío viaja: cuenta como stock en tránsito (y las ventas ligadas lo reflejan).
          for (const i of items) await recalcularTransitoLinea(tx, i.compraDetalleId);
        },
        { timeout: 20000, maxWait: 5000 },
      );
    } catch (error) {
      rethrowPrismaError(error, "Envío");
    }
    return this.findOne(id);
  }

  async anular(id: string) {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const lock = await this.lockEnvio(tx, id);
          this.assertEstado(lock, [EstadoEnvio.ARMANDO, EstadoEnvio.EN_TRANSITO], "anular");
          if ((await tx.envioRecepcion.count({ where: { envioId: id } })) > 0) {
            throw new ConflictException("El envío ya recibió mercadería: no se puede anular. Cerralo para dar por no llegado lo que falta.");
          }

          const items = await tx.envioItem.findMany({ where: { envioId: id }, select: { compraDetalleId: true } });
          await tx.envio.update({ where: { id }, data: { estado: EstadoEnvio.ANULADO } });
          // Un envío anulado ya no viaja: lo que estaba en tránsito deja de contar.
          for (const i of items) await recalcularTransitoLinea(tx, i.compraDetalleId);
        },
        { timeout: 20000, maxWait: 5000 },
      );
    } catch (error) {
      rethrowPrismaError(error, "Envío");
    }
    return this.findOne(id);
  }

  /**
   * Registra lo que llegó (parcial o total): por cada ítem crea el LoteCompra (a nombre de la variante que
   * REALMENTE llegó, con el costo de la línea de compra) y suma stock físico en el almacén destino; después
   * reparte el faltante de ventas ligadas a esa compra, completa las compras cuyas líneas ya llegaron todas y
   * deja el envío RECIBIDO cuando no queda nada en camino. Una sola transacción, con las filas de stock
   * bloqueadas antes de tocar lotes.
   */
  async recibir(id: string, dto: CreateRecepcionDto, usuarioId: string) {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const lock = await this.lockEnvio(tx, id);
          this.assertEstado(lock, [EstadoEnvio.ARMANDO, EstadoEnvio.EN_TRANSITO], "registrar la recepción");
          const almacenId = lock.almacenDestinoId;

          const envio = await tx.envio.findUniqueOrThrow({
            where: { id },
            include: {
              items: {
                include: {
                  compraDetalle: { include: { variante: { include: { product: true } }, asignacionesCubiertas: { select: { cantidad: true } } } },
                },
              },
            },
          });
          const porId = new Map(envio.items.map((i) => [i.id, i]));

          // Corrección del tipo de cambio de las compras (solo ADMIN, ver el controlador): antes de crear nada, en la misma transacción.
          if (dto.tiposCambio && dto.tiposCambio.length > 0) {
            await this.aplicarTiposCambio(tx, envio, new Set(envio.items.map((i) => i.compraDetalle.proformaId)), dto.tiposCambio, usuarioId);
          }

          // Un mismo ítem puede venir repetido (p. ej. parte llegó correcta y parte "otro producto"): se valida el total.
          const totalPorItem = new Map<string, number>();
          for (const l of dto.items) {
            if (!porId.has(l.envioItemId)) throw new BadRequestException("Uno de los productos no pertenece a este envío.");
            totalPorItem.set(l.envioItemId, (totalPorItem.get(l.envioItemId) ?? 0) + l.cantidad);
          }
          for (const [itemId, total] of totalPorItem) {
            const item = porId.get(itemId)!;
            const falta = item.cantidad - item.cantidadRecibida;
            if (total > falta) {
              throw new ConflictException(`De ${item.compraDetalle.variante.product.name} solo faltan ${falta} unidad(es) por llegar y registraste ${total}.`);
            }
          }
          const otrasVariantes = Array.from(new Set(dto.items.map((l) => l.varianteRecibidaId).filter((v): v is string => Boolean(v))));
          if (otrasVariantes.length > 0) {
            const encontradas = await tx.productVariant.count({ where: { id: { in: otrasVariantes } } });
            if (encontradas !== otrasVariantes.length) throw new BadRequestException("Alguna de las variantes recibidas no existe.");
          }

          const varianteRecibidaDe = (l: { envioItemId: string; varianteRecibidaId?: string }) =>
            l.varianteRecibidaId ?? porId.get(l.envioItemId)!.compraDetalle.varianteId;
          const variantes = new Set<string>([
            ...dto.items.map(varianteRecibidaDe),
            ...envio.items.map((i) => i.compraDetalle.varianteId),
          ]);
          const pares = Array.from(variantes).map((varianteId) => ({ varianteId, almacenId }));
          const stockPorPar = await lockStockRows(tx, pares);

          // Faltantes de ventas ligados a cada línea ANTES de resolver: la diferencia es lo que consumieron.
          const ligadasAntes = new Map<string, number>();
          for (const i of envio.items) {
            ligadasAntes.set(i.compraDetalleId, i.compraDetalle.asignacionesCubiertas.reduce((n, a) => n + a.cantidad, 0));
          }

          const recepcion = await tx.envioRecepcion.create({ data: { envioId: id, nota: dto.nota?.trim() || undefined, creadoPorId: usuarioId } });
          const llegoEsperado = new Map<string, number>(); // compraDetalleId → unidades de la variante esperada
          const diferencias: string[] = [];
          for (const l of dto.items) {
            const item = porId.get(l.envioItemId)!;
            const d = item.compraDetalle;
            const varianteRecibidaId = varianteRecibidaDe(l);
            // El precio de compra no se edita; los costos de envío, seguridad y logística son los reales de esta recepción
            // (por defecto, los estimados de la compra).
            const costoEnvio = l.costoEnvio ?? Number(d.costoEnvio ?? 0);
            const costoSeguridad = l.costoSeguridad ?? Number(d.costoSeguridad ?? 0);
            const costoLogistica = l.costoLogistica ?? Number(d.costoLogistica ?? 0);
            const costoUnitario = Number(d.precioCompra ?? 0) + costoEnvio + costoSeguridad + costoLogistica;
            const lote = await tx.loteCompra.create({
              data: { varianteId: varianteRecibidaId, almacenId, proformaDetalleId: d.id, costoUnitario, cantidadInicial: l.cantidad, cantidadDisponible: l.cantidad },
            });
            await tx.envioRecepcionItem.create({
              data: {
                recepcionId: recepcion.id,
                envioItemId: item.id,
                cantidad: l.cantidad,
                varianteRecibidaId,
                nota: l.nota?.trim() || undefined,
                costoEnvio,
                costoSeguridad,
                costoLogistica,
                loteCompraId: lote.id,
              },
            });
            await tx.stock.update({
              where: { varianteId_almacenId: { varianteId: varianteRecibidaId, almacenId } },
              data: { cantidadFisica: { increment: l.cantidad } },
            });
            stockPorPar.get(stockKey(varianteRecibidaId, almacenId))!.cantidadFisica += l.cantidad;
            item.cantidadRecibida += l.cantidad;
            await tx.envioItem.update({ where: { id: item.id }, data: { cantidadRecibida: item.cantidadRecibida } });
            if (varianteRecibidaId === d.varianteId) llegoEsperado.set(d.id, (llegoEsperado.get(d.id) ?? 0) + l.cantidad);
            else diferencias.push(`${d.variante.product.name} x${l.cantidad} → otra variante`);
          }

          const lineasRecibidas = Array.from(new Set(dto.items.map((l) => porId.get(l.envioItemId)!.compraDetalleId)));
          // Solo se cubre lo que está ligado a las compras recibidas, y hasta lo que llegó: el resto del stock
          // libre se reserva a mano (ver ProformaApprovalService.reservarFaltantes).
          const llegoPorVariante = new Map<string, number>();
          for (const [compraDetalleId, llego] of llegoEsperado) {
            const varianteId = envio.items.find((i) => i.compraDetalleId === compraDetalleId)!.compraDetalle.varianteId;
            llegoPorVariante.set(varianteId, (llegoPorVariante.get(varianteId) ?? 0) + llego);
          }
          for (const par of pares) {
            const stock = await tx.stock.findUniqueOrThrow({ where: { varianteId_almacenId: par } });
            await resolverProcuraPendiente(tx, {
              ...par,
              disponible: Math.min(stock.cantidadFisica - stock.cantidadReservada, llegoPorVariante.get(par.varianteId) ?? 0),
              preferirCompraDetalleIds: lineasRecibidas,
              soloPreferidas: true,
            });
          }

          // Lo recibido que no consumieron las ventas ligadas es para las solicitudes de stock de esa línea.
          for (const compraDetalleId of lineasRecibidas) {
            const llego = llegoEsperado.get(compraDetalleId) ?? 0;
            if (llego <= 0) continue;
            const despues = await tx.proformaDetalleAsignacion.aggregate({ where: { compraDetalleId }, _sum: { cantidad: true } });
            const consumido = Math.max(0, (ligadasAntes.get(compraDetalleId) ?? 0) - (despues._sum.cantidad ?? 0));
            let sobrante = Math.max(0, llego - consumido);
            if (sobrante <= 0) continue;
            const solicitudes = await tx.solicitudStockLinea.findMany({ where: { compraDetalleId }, orderBy: { createdAt: "asc" } });
            for (const s of solicitudes) {
              if (sobrante <= 0) break;
              const toca = Math.min(sobrante, s.cantidad - s.cantidadRecibida);
              if (toca <= 0) continue;
              await tx.solicitudStockLinea.update({ where: { id: s.id }, data: { cantidadRecibida: { increment: toca } } });
              sobrante -= toca;
            }
          }

          // Lo recibido deja de estar en tránsito: las ventas que lo tenían reservado en tránsito pasan a reservar
          // el stock físico que acaba de llegar (el resto vuelve a Procura).
          for (const compraDetalleId of lineasRecibidas) await recalcularTransitoLinea(tx, compraDetalleId, { convertirAFisico: true });

          // Una compra se completa cuando todas sus líneas llegaron por completo.
          const compraIds = Array.from(new Set(envio.items.filter((i) => lineasRecibidas.includes(i.compraDetalleId)).map((i) => i.compraDetalle.proformaId)));
          for (const compraId of compraIds) {
            const detalles = await tx.proformaDetalle.findMany({
              where: { proformaId: compraId },
              select: { cantidad: true, envioItems: { where: { envio: { estado: { not: EstadoEnvio.ANULADO } } }, select: { cantidadRecibida: true } } },
            });
            const completa = detalles.every((d) => d.envioItems.reduce((n, i) => n + i.cantidadRecibida, 0) >= d.cantidad);
            if (!completa) continue;
            await tx.proforma.update({ where: { id: compraId }, data: { estado: EstadoProforma.COMPLETADA, almacenId } });
            const nota = `Recibida en el envío ${envio.codigo}.${diferencias.length ? ` Diferencias: ${diferencias.join("; ")}.` : ""}`;
            await this.historial.registrar(tx, compraId, EstadoProforma.COMPLETADA, usuarioId, nota);
          }

          if (envio.items.every((i) => i.cantidadRecibida >= i.cantidad)) {
            await tx.envio.update({ where: { id }, data: { estado: EstadoEnvio.RECIBIDO, fechaRecepcion: new Date() } });
          }
        },
        { timeout: 30000, maxWait: 5000 },
      );
    } catch (error) {
      rethrowPrismaError(error, "Envío");
    }
    return this.findOne(id);
  }

  /**
   * Corrige el tipo de cambio (`tipoCambioProf`) de compras de un envío, por si se registró mal al crearlas. No toca lotes ni stock:
   * los costos en Bs se calculan en vivo con ese valor, así que se corrigen solos en Existencias, dashboard, Registros y decants.
   * Deja una línea en el historial de cada compra con el valor anterior y el nuevo.
   */
  private async aplicarTiposCambio(
    tx: Prisma.TransactionClient,
    envio: { codigo: string },
    compraIdsDelEnvio: Set<string>,
    lista: TipoCambioCompraDto[],
    usuarioId: string,
    motivo?: string,
  ) {
    for (const { compraId, tipoCambio } of lista) {
      if (!compraIdsDelEnvio.has(compraId)) throw new BadRequestException("Una de las compras no pertenece a este envío.");
      const compra = await tx.proforma.findUniqueOrThrow({ where: { id: compraId }, select: { codigo: true, tipo: true, estado: true, tipoCambioProf: true } });
      if (compra.tipo !== TipoProforma.COMPRA) throw new BadRequestException(`${compra.codigo} no es una compra.`);
      const anterior = compra.tipoCambioProf === null ? null : Number(compra.tipoCambioProf);
      if (anterior !== null && anterior === tipoCambio) continue;
      await tx.proforma.update({ where: { id: compraId }, data: { tipoCambioProf: tipoCambio } });
      // Solo una línea de historial (misma etapa): no es un cambio de estado, así que no se toca estadoActualizadoAt.
      await tx.proformaHistorial.create({
        data: {
          proformaId: compraId,
          estado: compra.estado,
          usuarioId,
          nota: `Tipo de cambio corregido de ${anterior ?? "—"} a ${tipoCambio} (envío ${envio.codigo}).${motivo?.trim() ? ` Motivo: ${motivo.trim()}` : ""}`,
        },
      });
    }
  }

  /** Corrige el tipo de cambio de las compras de un envío en cualquier momento (solo ADMIN, ver el controlador). */
  async actualizarTiposCambio(id: string, dto: UpdateTiposCambioDto, usuarioId: string) {
    const envio = await this.prisma.envio.findUnique({ where: { id }, select: { codigo: true, estado: true, items: { select: { compraDetalle: { select: { proformaId: true } } } } } });
    if (!envio) throw new NotFoundException("Envío no encontrado.");
    if (envio.estado === EstadoEnvio.ANULADO) throw new ConflictException("El envío está anulado.");
    try {
      await this.prisma.$transaction(
        (tx) =>
          this.aplicarTiposCambio(tx, envio, new Set(envio.items.map((i) => i.compraDetalle.proformaId)), dto.compras, usuarioId, dto.motivo),
        { timeout: 15000, maxWait: 5000 },
      );
    } catch (error) {
      rethrowPrismaError(error, "Envío");
    }
    return this.findOne(id);
  }

  /**
   * Corrige los costos reales (envío, seguridad, logística por unidad) de lo ya recibido en un envío, por ítem de recepción
   * (la pantalla los agrupa por categoría). Reescribe el costo del lote que creó cada recepción y el de los lotes que nacieron
   * de él por traspasos (mismo costo por unidad); el margen de las ventas ya hechas con esos lotes se recalcula solo.
   * Se omiten (y se informan) los ítems sin lote ligado o cuyo lote ya se convirtió en probadores/decants, porque ese costo
   * quedó copiado en esos movimientos. Deja una línea en el historial de cada compra afectada.
   */
  async corregirCostos(id: string, dto: CorregirCostosDto, usuarioId: string) {
    const omitidas: string[] = [];
    let aplicadas = 0;
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const lock = await this.lockEnvio(tx, id);
          this.assertEstado(lock, [EstadoEnvio.ARMANDO, EstadoEnvio.EN_TRANSITO, EstadoEnvio.RECIBIDO], "corregir costos");
          const envio = await tx.envio.findUniqueOrThrow({ where: { id }, select: { codigo: true } });
          const ids = Array.from(new Set(dto.items.map((i) => i.recepcionItemId)));
          const items = await tx.envioRecepcionItem.findMany({
            where: { id: { in: ids }, recepcion: { envioId: id } },
            include: {
              envioItem: { select: { compraDetalle: { select: { proformaId: true, precioCompra: true } } } },
              varianteRecibida: { include: { product: { include: { brand: true } } } },
            },
          });
          if (items.length !== ids.length) throw new BadRequestException("Alguno de los ítems no pertenece a este envío.");
          const porId = new Map(items.map((i) => [i.id, i]));

          const notasPorCompra = new Map<string, string[]>();
          for (const cambio of dto.items) {
            const it = porId.get(cambio.recepcionItemId)!;
            const nombre = `${it.varianteRecibida.product.brand?.name ? `${it.varianteRecibida.product.brand.name} · ` : ""}${it.varianteRecibida.product.name}`;
            const anterior = {
              envio: Number(it.costoEnvio ?? 0),
              seguridad: Number(it.costoSeguridad ?? 0),
              logistica: Number(it.costoLogistica ?? 0),
            };
            const nuevo = {
              envio: cambio.costoEnvio ?? anterior.envio,
              seguridad: cambio.costoSeguridad ?? anterior.seguridad,
              logistica: cambio.costoLogistica ?? anterior.logistica,
            };
            const totalAnterior = anterior.envio + anterior.seguridad + anterior.logistica;
            const totalNuevo = nuevo.envio + nuevo.seguridad + nuevo.logistica;
            if (nuevo.envio === anterior.envio && nuevo.seguridad === anterior.seguridad && nuevo.logistica === anterior.logistica) continue;
            if (!it.loteCompraId) {
              omitidas.push(`${nombre}: su lote no está ligado a la recepción (recepción antigua).`);
              continue;
            }
            // Lote de la recepción y los que nacieron de él por traspasos.
            const cadena = [it.loteCompraId];
            for (let i = 0; i < cadena.length; i++) {
              const hijos = await tx.traspasoAlmacenLote.findMany({ where: { loteOrigenId: cadena[i] }, select: { loteDestinoId: true } });
              for (const h of hijos) if (!cadena.includes(h.loteDestinoId)) cadena.push(h.loteDestinoId);
            }
            const usados = await tx.loteCompra.count({
              where: { id: { in: cadena }, OR: [{ decantsComoOrigen: { some: {} } }, { movimientosProbador: { some: {} } }] },
            });
            if (usados > 0) {
              omitidas.push(`${nombre}: ya se convirtió en probadores o decants, su costo quedó copiado ahí.`);
              continue;
            }
            const delta = Math.round((totalNuevo - totalAnterior) * 10000) / 10000;
            await tx.envioRecepcionItem.update({
              where: { id: it.id },
              data: { costoEnvio: nuevo.envio, costoSeguridad: nuevo.seguridad, costoLogistica: nuevo.logistica },
            });
            await tx.loteCompra.updateMany({ where: { id: { in: cadena } }, data: { costoUnitario: { increment: delta } } });
            aplicadas += 1;
            const compraId = it.envioItem.compraDetalle.proformaId;
            const lista = notasPorCompra.get(compraId) ?? [];
            lista.push(`${nombre} $ ${totalAnterior.toFixed(2)} → ${totalNuevo.toFixed(2)}`);
            notasPorCompra.set(compraId, lista);
          }

          for (const [compraId, lista] of notasPorCompra) {
            const compra = await tx.proforma.findUniqueOrThrow({ where: { id: compraId }, select: { estado: true } });
            await tx.proformaHistorial.create({
              data: {
                proformaId: compraId,
                estado: compra.estado,
                usuarioId,
                nota: `Costos reales (envío + seguridad + logística, por unidad) corregidos en el envío ${envio.codigo}: ${lista.join("; ")}.${dto.motivo?.trim() ? ` Motivo: ${dto.motivo.trim()}` : ""}`,
              },
            });
          }
        },
        { timeout: 30000, maxWait: 5000 },
      );
    } catch (error) {
      rethrowPrismaError(error, "Envío");
    }
    return { ...(await this.findOne(id)), aplicadas, omitidas };
  }

  /** Cierra un envío en camino dando por no llegado lo que falta: esas unidades vuelven a estar por enviar. */
  async cerrar(id: string) {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          const lock = await this.lockEnvio(tx, id);
          this.assertEstado(lock, [EstadoEnvio.EN_TRANSITO], "cerrar");
          if ((await tx.envioRecepcion.count({ where: { envioId: id } })) === 0) {
            throw new ConflictException("El envío no recibió nada todavía: anulalo si no va a llegar.");
          }
          const items = await tx.envioItem.findMany({
            where: { envioId: id },
            select: { id: true, compraDetalleId: true, cantidad: true, cantidadRecibida: true },
          });
          for (const item of items) {
            if (item.cantidadRecibida === 0) await tx.envioItem.delete({ where: { id: item.id } });
            else await tx.envioItem.update({ where: { id: item.id }, data: { cantidad: item.cantidadRecibida } });
          }
          await tx.envio.update({ where: { id }, data: { estado: EstadoEnvio.RECIBIDO, fechaRecepcion: new Date() } });
          // Lo que no llegó deja de viajar: sale del tránsito (vuelve a estar por enviar).
          for (const item of items) await recalcularTransitoLinea(tx, item.compraDetalleId);
        },
        { timeout: 20000, maxWait: 5000 },
      );
    } catch (error) {
      rethrowPrismaError(error, "Envío");
    }
    return this.findOne(id);
  }
}
