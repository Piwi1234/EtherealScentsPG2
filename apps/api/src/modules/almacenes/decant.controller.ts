import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { Rol } from "@app/database";
import { Roles } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import type { AuthenticatedUser } from "../auth/strategies/jwt.strategy";
import { DecantService } from "./decant.service";
import { BajaMlDto, CreateEmpaqueDto, IngresoMlDto, UpdateEmpaqueDto } from "./dto/decant.dto";

@ApiTags("decants")
@ApiBearerAuth()
@Roles(Rol.ADMIN, Rol.SELLER)
@Controller("decants")
export class DecantController {
  constructor(private readonly decants: DecantService) {}

  @Get()
  @ApiOperation({ summary: "ml que hay ahora en cada variante Decants y almacén." })
  resumen(@Query("almacenId") almacenId?: string, @Query("search") search?: string, @Query("brandId") brandId?: string, @Query("estado") estado?: string) {
    return this.decants.resumen({ almacenId, search, brandId, estado });
  }

  @Get("catalogo")
  @ApiOperation({ summary: "Catálogo de decants: perfumes con presentaciones activas, los que se venden y los que no tienen ml (paginado)." })
  catalogo(
    @Query("search") search?: string,
    @Query("brandId") brandId?: string,
    @Query("estado") estado?: string,
    @Query("orden") orden?: string,
    @Query("dir") dir?: string,
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string,
  ) {
    return this.decants.catalogo({ search, brandId, estado, orden, dir, page, pageSize });
  }

  @Get("empaques")
  @ApiOperation({ summary: "Empaques por tamaño (ml) con su costo y cuántas presentaciones los usan." })
  empaques() {
    return this.decants.empaques();
  }

  @Post("empaques")
  @Roles(Rol.ADMIN)
  @ApiOperation({ summary: "Crea un empaque para un tamaño (solo ADMIN)." })
  crearEmpaque(@Body() dto: CreateEmpaqueDto) {
    return this.decants.crearEmpaque(dto);
  }

  @Patch("empaques/:id")
  @Roles(Rol.ADMIN)
  @ApiOperation({ summary: "Cambia el costo (o nombre/activo) de un empaque: aplica a todas sus presentaciones (solo ADMIN)." })
  actualizarEmpaque(@Param("id", ParseUUIDPipe) id: string, @Body() dto: UpdateEmpaqueDto) {
    return this.decants.actualizarEmpaque(id, dto);
  }

  @Get("detalle")
  @ApiOperation({ summary: "Detalle de un perfume en un almacén: lotes de ml, presentaciones y últimos movimientos." })
  detalle(@Query("varianteId", ParseUUIDPipe) varianteId: string, @Query("almacenId", ParseUUIDPipe) almacenId: string) {
    return this.decants.detalle(varianteId, almacenId);
  }

  @Get("usuarios")
  @ApiOperation({ summary: "Usuarios con movimientos de decants (filtro del historial)." })
  usuarios() {
    return this.decants.usuarios();
  }

  @Get("costo-ml")
  @ApiOperation({ summary: "Costo promedio por ml (Bs) de los ml que hay en una variante Decants." })
  costoMl(@Query("varianteId", ParseUUIDPipe) varianteId: string) {
    return this.decants.costoPromedioMl(varianteId);
  }

  @Get("destinos")
  @ApiOperation({ summary: "Variantes Decants (ML) del producto de un frasco: a dónde se pueden convertir sus ml." })
  destinos(@Query("varianteOrigenId", ParseUUIDPipe) varianteOrigenId: string) {
    return this.decants.destinos(varianteOrigenId);
  }

  @Get("movimientos")
  @ApiOperation({ summary: "Historial de ingresos, conversiones y bajas de ml (paginado)." })
  movimientos(
    @Query("page") page?: string,
    @Query("pageSize") pageSize?: string,
    @Query("almacenId") almacenId?: string,
    @Query("tipo") tipo?: string,
    @Query("usuarioId") usuarioId?: string,
    @Query("search") search?: string,
    @Query("desde") desde?: string,
    @Query("hasta") hasta?: string,
  ) {
    return this.decants.movimientos({ page, pageSize, almacenId, tipo, usuarioId, search, desde, hasta });
  }

  @Get("candidatos")
  @Roles(Rol.ADMIN)
  @ApiOperation({ summary: "Perfumes (variantes Decants) a los que se les puede ingresar ml por regularización." })
  candidatos(@Query("search") search?: string) {
    return this.decants.candidatos(search);
  }

  @Post("ingreso")
  @Roles(Rol.ADMIN)
  @ApiOperation({ summary: "Ingreso excepcional de ml (regularización) de un perfume que ya existía físicamente y nunca se registró. Solo Admin." })
  ingreso(@Body() dto: IngresoMlDto, @CurrentUser() user: AuthenticatedUser) {
    return this.decants.ingresar(dto, user.id);
  }

  @Post("baja")
  @ApiOperation({ summary: "Da de baja ml perdidos (derrame, merma) de una variante Decants." })
  baja(@Body() dto: BajaMlDto, @CurrentUser() user: AuthenticatedUser) {
    return this.decants.baja(dto, user.id);
  }

  @Post("movimientos/:id/deshacer")
  @ApiOperation({ summary: "Deshace una conversión o un ingreso mientras sus ml sigan intactos." })
  deshacer(@Param("id", ParseUUIDPipe) id: string) {
    return this.decants.deshacer(id);
  }
}
