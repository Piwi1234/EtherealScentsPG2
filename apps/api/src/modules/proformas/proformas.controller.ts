import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Query, Res, UseInterceptors } from "@nestjs/common";
import type { Response } from "express";
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { Rol } from "@app/database";
import { Roles } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/strategies/jwt.strategy";
import { ProformasService } from "./proformas.service";
import { OcultarCostosInterceptor } from "./ocultar-costos.interceptor";
import { ProformaApprovalService } from "./proforma-approval.service";
import { ProformaCompletionService } from "./proforma-completion.service";
import { ProformaPagosService } from "./proforma-pagos.service";
import { RegistrarPagoDto } from "./dto/registrar-pago.dto";
import { ProformaPdfService } from "./proforma-pdf.service";
import { ProformaAjusteService } from "./proforma-ajuste.service";
import { AjustarVentaDto } from "./dto/ajustar-venta.dto";
import { ProformaDevolucionService } from "./proforma-devolucion.service";
import { DevolverVentaDto } from "./dto/devolver-venta.dto";
import { CambiarOrigenDto } from "./dto/cambiar-origen.dto";
import { ProformaEntregaService } from "./proforma-entrega.service";
import { EntregarVentaDto } from "./dto/entregar-venta.dto";
import { CreateProformaDto } from "./dto/create-proforma.dto";
import { UpdateProformaDto } from "./dto/update-proforma.dto";
import { QueryProformaDto } from "./dto/query-proforma.dto";
import { AddDetalleVentaDto } from "./dto/add-detalle-venta.dto";
import { AddComboVentaDto, SetComboCantidadDto } from "./dto/combo-venta.dto";
import { AddDetalleCompraDto } from "./dto/add-detalle-compra.dto";
import { UpdateDetalleDto } from "./dto/update-detalle.dto";
import { TransitionProformaDto } from "./dto/transition-proforma.dto";
import { AprobarProformaDto } from "./dto/aprobar-proforma.dto";
import { CompletarProformaDto } from "./dto/completar-proforma.dto";

/**
 * No se restringe por rol más allá de ADMIN/SELLER genérico — fuera de alcance construir un sistema
 * de permisos granular nuevo (spec).
 */
@ApiTags("proformas")
@ApiBearerAuth()
@Roles(Rol.ADMIN, Rol.SELLER)
@UseInterceptors(OcultarCostosInterceptor)
@Controller("proformas")
export class ProformasController {
  constructor(
    private readonly proformas: ProformasService,
    private readonly approval: ProformaApprovalService,
    private readonly completion: ProformaCompletionService,
    private readonly pagos: ProformaPagosService,
    private readonly pdf: ProformaPdfService,
    private readonly ajuste: ProformaAjusteService,
    private readonly entregas: ProformaEntregaService,
    private readonly devoluciones: ProformaDevolucionService,
  ) {}

  @Get()
  @ApiOperation({ summary: "Lista proformas (paginado, filtros por tipo/estado/empresa)." })
  findAll(@Query() query: QueryProformaDto) {
    return this.proformas.findAll(query);
  }

  // Ruta estática antes de ":id" — si no, Express matchea "vendedores" como :id.
  @Get("vendedores")
  @ApiOperation({ summary: "Usuarios que crearon al menos una proforma de VENTA, para el filtro \"Vendedor\" del listado." })
  findVendedores() {
    return this.proformas.findVendedores();
  }

  @Get(":id")
  @ApiOperation({ summary: "Detalle completo de una proforma: líneas, asignaciones, historial." })
  findOne(@Param("id", ParseUUIDPipe) id: string) {
    return this.proformas.findOne(id);
  }

  @Get(":id/pdf")
  @ApiOperation({ summary: "Descarga el PDF de la proforma (sin reparto por almacén ni historial)." })
  async downloadPdf(@Param("id", ParseUUIDPipe) id: string, @Res() res: Response) {
    const buffer = await this.pdf.generate(id);
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="proforma-${id}.pdf"`,
      "Content-Length": String(buffer.length),
    });
    res.send(buffer);
  }

  @Post()
  @ApiOperation({ summary: "Crea una proforma en BORRADOR. creadoPorId sale del usuario autenticado." })
  create(@Body() dto: CreateProformaDto, @CurrentUser() user: AuthenticatedUser) {
    return this.proformas.create(dto, user.id);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Actualiza la cabecera de una proforma. Solo mientras está en BORRADOR." })
  update(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateProformaDto) {
    return this.proformas.update(id, dto);
  }

  @Delete(":id")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Elimina una proforma: en BORRADOR (cualquiera) o ANULADA (solo ADMIN)." })
  remove(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.proformas.remove(id, { id: user.id, rol: user.rol });
  }

  @Post(":id/detalles/venta")
  @ApiOperation({ summary: "Agrega una línea a una proforma de VENTA. precioUnitario nace de precioFinalBs si se omite." })
  addDetalleVenta(@Param("id", ParseUUIDPipe) id: string, @Body() dto: AddDetalleVentaDto) {
    return this.proformas.addDetalleVenta(id, dto);
  }

  @Post(":id/detalles/combo")
  @ApiOperation({ summary: "Agrega combos completos a una proforma de VENTA: una línea por producto, con el descuento del combo repartido." })
  addCombo(@Param("id", ParseUUIDPipe) id: string, @Body() dto: AddComboVentaDto) {
    return this.proformas.addCombo(id, dto);
  }

  @Patch(":id/combos/:comboId")
  @ApiOperation({ summary: "Cambia cuántos combos completos lleva la nota (reescala todas sus líneas)." })
  setComboCantidad(@Param("id", ParseUUIDPipe) id: string, @Param("comboId", ParseUUIDPipe) comboId: string, @Body() dto: SetComboCantidadDto) {
    return this.proformas.setComboCantidad(id, comboId, dto);
  }

  @Delete(":id/combos/:comboId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Quita el combo completo de la nota. Solo en BORRADOR." })
  removeCombo(@Param("id", ParseUUIDPipe) id: string, @Param("comboId", ParseUUIDPipe) comboId: string) {
    return this.proformas.removeCombo(id, comboId);
  }

  @Post(":id/detalles/compra")
  @ApiOperation({ summary: "Agrega una línea a una proforma de COMPRA con los 4 costos de esa compra puntual." })
  addDetalleCompra(@Param("id", ParseUUIDPipe) id: string, @Body() dto: AddDetalleCompraDto) {
    return this.proformas.addDetalleCompra(id, dto);
  }

  @Patch(":id/detalles/:detalleId")
  @ApiOperation({ summary: "Edita una línea existente. Solo mientras la proforma está en BORRADOR." })
  updateDetalle(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("detalleId", ParseUUIDPipe) detalleId: string,
    @Body() dto: UpdateDetalleDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    if (dto.utilidadUsd !== undefined && user.rol !== Rol.ADMIN) {
      throw new ForbiddenException("Solo un administrador puede cambiar la utilidad.");
    }
    return this.proformas.updateDetalle(id, detalleId, dto);
  }

  @Delete(":id/detalles/:detalleId")
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: "Quita una línea. Solo mientras la proforma está en BORRADOR." })
  removeDetalle(@Param("id", ParseUUIDPipe) id: string, @Param("detalleId", ParseUUIDPipe) detalleId: string) {
    return this.proformas.removeDetalle(id, detalleId);
  }

  // Ruta estática antes de las de ":id".
  @Post("reservar-todo")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Reserva todo el stock libre posible para los faltantes de ventas aprobadas (la más antigua primero)." })
  reservarTodo(@CurrentUser() user: AuthenticatedUser) {
    return this.approval.reservarFaltantes(user.id);
  }

  @Post(":id/ajustar")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Ajusta una nota de venta APROBADA: quita productos o baja cantidades, libera lo reservado, recalcula el total y devuelve el exceso cobrado desde la cartera elegida.",
  })
  ajustar(@Param("id", ParseUUIDPipe) id: string, @Body() dto: AjustarVentaDto, @CurrentUser() user: AuthenticatedUser) {
    return this.ajuste.ajustar(id, dto, user.id);
  }

  @Get(":id/devoluciones")
  @ApiOperation({ summary: "Devoluciones de productos de una nota de venta completada, con lo devuelto en productos y en dinero." })
  listarDevoluciones(@Param("id", ParseUUIDPipe) id: string) {
    return this.devoluciones.listar(id);
  }

  @Post(":id/devolver")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Devuelve productos de una nota de venta COMPLETADA: vuelven al stock del almacén de la nota, bajan el total y lo cobrado de más sale de la cartera elegida.",
  })
  devolver(@Param("id", ParseUUIDPipe) id: string, @Body() dto: DevolverVentaDto, @CurrentUser() user: AuthenticatedUser) {
    return this.devoluciones.devolver(id, dto, user.id);
  }

  @Post(":id/cambiar-origen")
  @Roles(Rol.ADMIN)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Solo ADMIN. En una venta APROBADA pasa unidades sueltas de stock a pedido de Seguimiento (sin tomar stock del almacén) o las devuelve a stock.",
  })
  cambiarOrigen(@Param("id", ParseUUIDPipe) id: string, @Body() dto: CambiarOrigenDto, @CurrentUser() user: AuthenticatedUser) {
    return this.ajuste.cambiarOrigen(id, dto, user.id);
  }

  @Post(":id/entregar")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "Marca como entregados productos de una nota de venta APROBADA: solo lo reservado en stock físico. Consume los lotes elegidos y baja el stock; con todo entregado la nota se completa sola.",
  })
  @ApiResponse({ status: 409, description: "La nota no está aprobada o se pidió entregar más de lo reservado en stock." })
  entregar(@Param("id", ParseUUIDPipe) id: string, @Body() dto: EntregarVentaDto, @CurrentUser() user: AuthenticatedUser) {
    return this.entregas.entregar(id, dto, user.id);
  }

  @Delete(":id/entregas/:entregaId")
  @ApiOperation({ summary: "Deshace una entrega de una nota de venta aprobada: las unidades vuelven al lote y a lo reservado." })
  deshacerEntrega(
    @Param("id", ParseUUIDPipe) id: string,
    @Param("entregaId", ParseUUIDPipe) entregaId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.entregas.deshacer(id, entregaId, user.id);
  }

  @Post(":id/almacen-destino")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Cambia el almacén destino de una compra aprobada (mueve su stock en tránsito)." })
  cambiarAlmacen(@Param("id", ParseUUIDPipe) id: string, @Body() dto: { almacenId: string }) {
    return this.approval.cambiarAlmacenCompra(id, dto.almacenId);
  }

  @Post(":id/reservar")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Reserva el stock libre disponible para el faltante de esta venta aprobada." })
  reservar(@Param("id", ParseUUIDPipe) id: string, @CurrentUser() user: AuthenticatedUser) {
    return this.approval.reservarFaltantes(user.id, id);
  }

  @Post(":id/aprobar")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "BORRADOR → APROBADA. En VENTA recibe almacenId y reserva stock contra él (STOCK/PROCURA); en COMPRA es una transición simple. Nunca bloquea por falta de stock.",
  })
  @ApiResponse({ status: 409, description: "Ya no está en BORRADOR (aprobación concurrente u otro estado)." })
  aprobar(@Param("id", ParseUUIDPipe) id: string, @Body() dto: AprobarProformaDto, @CurrentUser() user: AuthenticatedUser) {
    return this.approval.aprobar(id, user.id, dto.almacenId, dto.carteraId, dto.montoAdelanto);
  }

  @Get(":id/pagos")
  @ApiOperation({ summary: "Pagos de una venta: total, pagado, saldo y los movimientos de cartera ligados." })
  pagosDe(@Param("id", ParseUUIDPipe) id: string) {
    return this.pagos.resumen(id);
  }

  @Post(":id/pagos")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: "Registra un pago (adelanto o abono) de una venta APROBADA: entra a la cartera elegida y descuenta del saldo.",
  })
  @ApiResponse({ status: 409, description: "La venta no está APROBADA." })
  registrarPago(@Param("id", ParseUUIDPipe) id: string, @Body() dto: RegistrarPagoDto, @CurrentUser() user: AuthenticatedUser) {
    return this.pagos.registrar(id, dto, user.id);
  }

  @Post(":id/anular")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "APROBADA → ANULADA (libera las reservas de stock hechas al aprobar)." })
  anular(@Param("id", ParseUUIDPipe) id: string, @Body() dto: TransitionProformaDto, @CurrentUser() user: AuthenticatedUser) {
    return this.approval.anular(id, user.id, dto.nota);
  }

  @Post(":id/completar")
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      "APROBADA → COMPLETADA. En COMPRA recibe almacenId, crea los lotes y suma stock físico (y resuelve sola cualquier Procura pendiente de ventas aprobadas). En VENTA recibe el reparto manual de lotes (asignaciones) y descuenta stock reservado/físico — bloqueada mientras quede Procura pendiente.",
  })
  @ApiResponse({ status: 409, description: "Ya no está en APROBADA, queda Procura pendiente, o inconsistencia al consumir lotes." })
  completar(@Param("id", ParseUUIDPipe) id: string, @Body() dto: CompletarProformaDto, @CurrentUser() user: AuthenticatedUser) {
    return this.completion.completar(id, user.id, dto);
  }
}
