import { Body, Controller, Delete, ForbiddenException, Get, Param, ParseUUIDPipe, Patch, Post, Query, Res } from "@nestjs/common";
import type { Response } from "express";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Rol } from "@app/database";
import { Roles } from "../../auth/decorators/roles.decorator";
import { CurrentUser } from "../../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../../auth/strategies/jwt.strategy";
import { EnviosService } from "./envios.service";
import { EnvioPdfService } from "./envio-pdf.service";
import { CreateEnvioDto, CreateRecepcionDto, EnvioItemDto, QueryEnvioDto, CorregirCostosDto, UpdateEnvioDto, UpdateEnvioItemDto, UpdateNotaPieDto, UpdateTiposCambioDto } from "./dto/envio.dto";

@ApiTags("envios")
@ApiBearerAuth()
@Roles(Rol.ADMIN, Rol.SELLER)
@Controller("envios")
export class EnviosController {
  constructor(
    private readonly envios: EnviosService,
    private readonly pdf: EnvioPdfService,
  ) {}

  @Get()
  @ApiOperation({ summary: "Lista envíos (paginado, filtro por estado)." })
  findAll(@Query() query: QueryEnvioDto) {
    return this.envios.findAll(query);
  }

  @Get("resumen")
  @ApiOperation({ summary: "Tarjetas de la lista: envíos por estado, unidades por enviar, en camino, faltantes y recibidos del mes." })
  resumen() {
    return this.envios.resumen();
  }

  // Ruta estática antes de ":id" — si no, Express la matchea como un id.
  @Get("disponibles")
  @ApiOperation({ summary: "Productos ya recogidos que todavía no están (del todo) en ningún envío." })
  disponibles() {
    return this.envios.findDisponibles();
  }

  @Get(":id/pdf")
  @ApiOperation({ summary: "Descarga el PDF del envío: productos en orden alfabético, total de unidades y nota al pie." })
  async downloadPdf(@Param("id", ParseUUIDPipe) id: string, @Res() res: Response) {
    const buffer = await this.pdf.generate(id);
    res.set({ "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="envio-${id}.pdf"` });
    res.send(buffer);
  }

  @Patch(":id/nota-pie")
  @ApiOperation({ summary: "Guarda la nota que se imprime al pie del PDF (en cualquier estado del envío)." })
  updateNotaPie(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateNotaPieDto) {
    return this.envios.updateNotaPie(id, dto.notaPie);
  }

  @Get(":id")
  @ApiOperation({ summary: "Detalle de un envío: productos, recepciones y avance." })
  findOne(@Param("id", ParseUUIDPipe) id: string) {
    return this.envios.findOne(id);
  }

  @Post()
  @ApiOperation({ summary: "Crea un envío (ARMANDO) hacia un almacén, opcionalmente con productos recogidos." })
  create(@Body() dto: CreateEnvioDto, @CurrentUser() user: AuthenticatedUser) {
    return this.envios.create(dto, user.id);
  }

  @Patch(":id")
  @ApiOperation({ summary: "Edita almacén destino/nota (solo ARMANDO)." })
  update(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateEnvioDto) {
    return this.envios.update(id, dto);
  }

  @Post(":id/items")
  @ApiOperation({ summary: "Suma productos recogidos al envío (solo ARMANDO)." })
  agregarItem(@Param("id", ParseUUIDPipe) id: string, @Body() dto: EnvioItemDto) {
    return this.envios.agregarItem(id, dto);
  }

  @Patch(":id/items/:itemId")
  @ApiOperation({ summary: "Cambia la cantidad de un producto del envío (solo ARMANDO)." })
  updateItem(@Param("id", ParseUUIDPipe) id: string, @Param("itemId", ParseUUIDPipe) itemId: string, @Body() dto: UpdateEnvioItemDto) {
    return this.envios.updateItem(id, itemId, dto);
  }

  @Delete(":id/items/:itemId")
  @ApiOperation({ summary: "Saca un producto del envío (solo ARMANDO)." })
  quitarItem(@Param("id", ParseUUIDPipe) id: string, @Param("itemId", ParseUUIDPipe) itemId: string) {
    return this.envios.quitarItem(id, itemId);
  }

  @Post(":id/en-transito")
  @ApiOperation({ summary: "ARMANDO → EN_TRANSITO (el envío salió)." })
  marcarEnTransito(@Param("id", ParseUUIDPipe) id: string) {
    return this.envios.marcarEnTransito(id);
  }

  @Post(":id/anular")
  @ApiOperation({ summary: "Anula el envío (sus productos vuelven a estar por enviar). No si ya recibió parte." })
  anular(@Param("id", ParseUUIDPipe) id: string) {
    return this.envios.anular(id);
  }

  @Post(":id/recepciones")
  @ApiOperation({ summary: "Registra lo que llegó (parcial o total): crea lotes/stock; el resto sigue en camino." })
  recibir(@Param("id", ParseUUIDPipe) id: string, @Body() dto: CreateRecepcionDto, @CurrentUser() user: AuthenticatedUser) {
    if (dto.tiposCambio && dto.tiposCambio.length > 0 && user.rol !== Rol.ADMIN) {
      throw new ForbiddenException("Solo un administrador puede corregir el tipo de cambio.");
    }
    return this.envios.recibir(id, dto, user.id);
  }

  @Patch(":id/tipos-cambio")
  @Roles(Rol.ADMIN)
  @ApiOperation({ summary: "Corrige el tipo de cambio de las compras del envío (solo ADMIN); recalcula en Bs los costos de lo recibido." })
  actualizarTiposCambio(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateTiposCambioDto, @CurrentUser() user: AuthenticatedUser) {
    return this.envios.actualizarTiposCambio(id, dto, user.id);
  }

  @Patch(":id/costos")
  @Roles(Rol.ADMIN)
  @ApiOperation({ summary: "Corrige los costos reales (envío/seguridad/logística) de lo ya recibido (solo ADMIN); actualiza el costo de los lotes." })
  corregirCostos(@Param("id", ParseUUIDPipe) id: string, @Body() dto: CorregirCostosDto, @CurrentUser() user: AuthenticatedUser) {
    return this.envios.corregirCostos(id, dto, user.id);
  }

  @Post(":id/cerrar")
  @ApiOperation({ summary: "Cierra el envío dando por no llegado lo que falta (vuelve a estar por enviar)." })
  cerrar(@Param("id", ParseUUIDPipe) id: string) {
    return this.envios.cerrar(id);
  }
}
