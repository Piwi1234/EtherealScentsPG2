import { Controller, HttpCode, Headers, Param, ParseUUIDPipe, Post } from "@nestjs/common";
import { ApiTags } from "@nestjs/swagger";
import { Public } from "../../modules/auth/decorators/public.decorator";
import { CatalogBrowseService } from "./browse.service";

/** Registro de visitas a la ficha de un producto (catálogo público). Va aparte del resto del catálogo: es una escritura, no se cachea. */
@Public()
@ApiTags("catalog")
@Controller("catalog")
export class CatalogVistasController {
  constructor(private readonly browse: CatalogBrowseService) {}

  @Post("products/:id/vista")
  @HttpCode(204)
  async registrarVista(@Param("id", ParseUUIDPipe) id: string, @Headers("user-agent") userAgent?: string) {
    await this.browse.registrarVista(id, userAgent);
  }
}
