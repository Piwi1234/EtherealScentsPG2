import { BadRequestException, ConflictException, Injectable, NotFoundException } from "@nestjs/common";
import { EstadoCuentaPorCobrar, EstadoProforma, MonedaCartera, NaturalezaMovimiento, TipoProforma } from "@app/database";
import { PrismaService } from "../../common/prisma.service";
import { rethrowPrismaError } from "../../common/prisma-errors";
import { lockCarteras } from "../contabilidad/cartera-lock.util";
import { DevolverVentaDto } from "./dto/devolver-venta.dto";
import { ProformaHistorialService } from "./proforma-historial.service";
import { ProformasService } from "./proformas.service";
import { totalPagado } from "./proforma-pagos.service";
import { calcularTotalesVenta, recalcularDescuentoGeneral } from "./proforma-totales.util";
import { lockStockRows } from "./stock-lock.util";

const redondear = (n: number) => Math.round(n * 100) / 100;

/**
 * Devolución de productos de una nota de venta COMPLETADA. Las unidades vuelven al stock físico del almacén de la nota (y al lote del
 * que salieron, para que el costo y el margen queden bien), la línea baja su cantidad —así el total de la nota y los reportes de
 * ventas quedan netos— y lo que ya estaba cobrado de más sale de la cartera elegida como un gasto ligado a la nota. Todo en una
 * transacción. Cada devolución queda registrada con el precio y el descuento de ese momento.
 */
@Injectable()
export class ProformaDevolucionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly historial: ProformaHistorialService,
    private readonly proformas: ProformasService,
  ) {}

  async listar(id: string) {
    const proforma = await this.prisma.proforma.findUnique({ where: { id }, select: { id: true } });
    if (!proforma) throw new NotFoundException("Proforma no encontrada.");
    const devoluciones = await this.prisma.devolucionVenta.findMany({
      where: { proformaId: id },
      orderBy: { fecha: "desc" },
      include: {
        creadoPor: { select: { nombre: true } },
        movimientoCartera: { select: { carteraId: true, cartera: { select: { nombre: true } } } },
        lineas: {
          include: {
            proformaDetalle: {
              select: { presentacionVenta: { select: { cantidadMl: true } }, variante: { select: { variantCode: true, product: { select: { name: true, brand: { select: { name: true } } } } } } },
            },
          },
        },
      },
    });
    const totalDevuelto = redondear(devoluciones.reduce((n, d) => n + Number(d.montoProductos), 0));
    const dineroDevuelto = redondear(devoluciones.reduce((n, d) => n + Number(d.montoDevuelto), 0));
    return { devoluciones, totalDevuelto, dineroDevuelto };
  }

  async devolver(id: string, dto: DevolverVentaDto, usuarioId: string) {
    try {
      await this.prisma.$transaction(
        async (tx) => {
          await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
          const rows = await tx.$queryRaw<{ estado: EstadoProforma; tipo: TipoProforma; almacenId: string | null }[]>`
            SELECT "estado", "tipo", "almacen_id" AS "almacenId" FROM "proformas" WHERE "id" = ${id}::uuid FOR UPDATE
          `;
          const lock = rows[0];
          if (!lock) throw new NotFoundException("Proforma no encontrada.");
          if (lock.tipo !== TipoProforma.VENTA) throw new BadRequestException("Solo se devuelven productos de notas de venta.");
          if (lock.estado !== EstadoProforma.COMPLETADA) {
            throw new ConflictException(`Solo se devuelven productos de una nota completada (está ${lock.estado}).`);
          }
          if (!lock.almacenId) throw new ConflictException("La nota no tiene almacén asignado.");
          const almacenId = lock.almacenId;

          const proforma = await tx.proforma.findUniqueOrThrow({
            where: { id },
            include: {
              cliente: true,
              detalles: { include: { presentacionVenta: { select: { cantidadMl: true } }, variante: { include: { product: { select: { name: true } } } } } },
            },
          });

          // --- Validar lo pedido (una misma línea puede venir repetida: se junta) ---
          const porId = new Map(proforma.detalles.map((d) => [d.id, d]));
          const pedidas = new Map<string, number>();
          for (const l of dto.lineas) {
            if (!porId.has(l.detalleId)) throw new BadRequestException("Una de las líneas no pertenece a esta nota.");
            pedidas.set(l.detalleId, (pedidas.get(l.detalleId) ?? 0) + l.cantidad);
          }
          let valorTotal = 0;
          for (const [detalleId, cantidad] of pedidas) {
            const d = porId.get(detalleId)!;
            const nombre = d.variante.product.name;
            if (cantidad > d.cantidad) throw new BadRequestException(`${nombre}: solo quedan ${d.cantidad} para devolver.`);
            const paso = d.presentacionVenta?.cantidadMl ?? 1;
            if (cantidad % paso !== 0) throw new BadRequestException(`${nombre}: se devuelve de a presentaciones de ${paso} ml.`);
            valorTotal += cantidad * (Number(d.precioUnitario ?? 0) - Number(d.descuentoUnitario));
          }
          valorTotal = redondear(valorTotal);

          // --- Cuánto de lo cobrado hay que devolver en dinero ---
          const totalAntes = calcularTotalesVenta(proforma).total;
          const totalDespues = redondear(totalAntes - valorTotal);
          const pagado = await totalPagado(tx, id);
          const exceso = Math.max(0, redondear(pagado - totalDespues));
          if (exceso > 0) {
            if (!dto.carteraId) {
              throw new BadRequestException(`Lo cobrado (Bs ${pagado.toFixed(2)}) supera el nuevo total (Bs ${totalDespues.toFixed(2)}): elegí la cartera desde la que se devuelve Bs ${exceso.toFixed(2)}.`);
            }
            const cartera = await tx.cartera.findUnique({ where: { id: dto.carteraId } });
            if (!cartera || !cartera.activo) throw new BadRequestException("carteraId inválido o inactivo.");
            if (cartera.moneda !== MonedaCartera.BS) throw new BadRequestException("La cartera de la devolución debe ser en Bs.");
          }

          // --- Stock y lotes: las unidades vuelven al almacén y al lote del que salieron (las más recientes primero) ---
          await lockStockRows(tx, Array.from(pedidas.keys()).map((detalleId) => ({ varianteId: porId.get(detalleId)!.varianteId, almacenId })));
          const resumen: string[] = [];
          for (const [detalleId, cantidad] of pedidas) {
            const d = porId.get(detalleId)!;
            let porRestituir = cantidad;
            const consumos = await tx.loteCompraConsumo.findMany({
              where: { asignacion: { proformaDetalleId: detalleId } },
              orderBy: { createdAt: "desc" },
            });
            for (const c of consumos) {
              if (porRestituir <= 0) break;
              const tomar = Math.min(porRestituir, c.cantidad);
              await tx.loteCompra.update({ where: { id: c.loteCompraId }, data: { cantidadDisponible: { increment: tomar } } });
              if (tomar === c.cantidad) await tx.loteCompraConsumo.delete({ where: { id: c.id } });
              else await tx.loteCompraConsumo.update({ where: { id: c.id }, data: { cantidad: { decrement: tomar } } });
              porRestituir -= tomar;
            }
            await tx.stock.upsert({
              where: { varianteId_almacenId: { varianteId: d.varianteId, almacenId } },
              update: { cantidadFisica: { increment: cantidad } },
              create: { varianteId: d.varianteId, almacenId, cantidadFisica: cantidad },
            });
            const nueva = d.cantidad - cantidad;
            await tx.proformaDetalle.update({ where: { id: d.id }, data: { cantidad: nueva, subtotal: nueva * Number(d.precioUnitario ?? 0) } });
            const paso = d.presentacionVenta?.cantidadMl;
            resumen.push(`${d.variante.product.name} x${paso ? `${cantidad / paso} (${cantidad} ml)` : cantidad}`);
          }
          await recalcularDescuentoGeneral(tx, id);

          // --- Dinero, cuenta por cobrar y registro de la devolución ---
          let movimientoId: string | null = null;
          if (exceso > 0) {
            await lockCarteras(tx, [dto.carteraId!]);
            const movimiento = await tx.movimientoCartera.create({
              data: {
                carteraId: dto.carteraId!,
                fecha: new Date(),
                detalle: `CL: ${proforma.cliente?.nombre ?? "—"} - PR: ${proforma.codigo} - DEVOLUCIÓN DE PRODUCTOS: ${resumen.join(", ")}`,
                naturaleza: NaturalezaMovimiento.GASTO,
                monto: exceso,
                proformaId: id,
                creadoPorId: usuarioId,
              },
            });
            movimientoId = movimiento.id;
            await tx.cartera.update({ where: { id: dto.carteraId! }, data: { saldoActual: { decrement: exceso } } });
          }
          const adeudado = Math.max(0, redondear(totalDespues - (pagado - exceso)));
          await tx.cuentaPorCobrar.updateMany({
            where: { proformaId: id },
            data: { montoTotal: totalDespues, montoAdeudado: adeudado, estado: adeudado <= 0 ? EstadoCuentaPorCobrar.COMPLETADO : EstadoCuentaPorCobrar.PENDIENTE },
          });

          await tx.devolucionVenta.create({
            data: {
              proformaId: id,
              motivo: dto.motivo?.trim() || null,
              montoProductos: valorTotal,
              montoDevuelto: exceso,
              movimientoCarteraId: movimientoId,
              creadoPorId: usuarioId,
              lineas: {
                create: Array.from(pedidas.entries()).map(([detalleId, cantidad]) => {
                  const d = porId.get(detalleId)!;
                  return { proformaDetalleId: detalleId, cantidad, precioUnitario: Number(d.precioUnitario ?? 0), descuentoUnitario: Number(d.descuentoUnitario) };
                }),
              },
            },
          });

          const nota = [
            `Devolución: ${resumen.join(", ")}.`,
            `Valor devuelto Bs ${valorTotal.toFixed(2)}.`,
            exceso > 0 ? `Devueltos Bs ${exceso.toFixed(2)} desde la cartera elegida.` : "No había nada cobrado de más: no salió dinero de ninguna cartera.",
            dto.motivo?.trim() ? `Motivo: ${dto.motivo.trim()}.` : "",
          ]
            .filter(Boolean)
            .join(" ");
          await this.historial.registrar(tx, id, EstadoProforma.COMPLETADA, usuarioId, nota);
        },
        { timeout: 30000, maxWait: 5000 },
      );
    } catch (error) {
      rethrowPrismaError(error, "Proforma");
    }
    return this.proformas.findOne(id);
  }
}
