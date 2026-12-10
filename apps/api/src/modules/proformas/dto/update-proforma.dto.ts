import { ApiPropertyOptional, OmitType, PartialType } from "@nestjs/swagger";
import { IsEnum, IsOptional } from "class-validator";
import { TipoPrecioProforma } from "@app/database";
import { CreateProformaDto } from "./create-proforma.dto";

/** El tipo (COMPRA/VENTA) no se puede cambiar después de creada — sería otro documento. */
export class UpdateProformaDto extends PartialType(OmitType(CreateProformaDto, ["tipo"] as const)) {
  @ApiPropertyOptional({
    enum: TipoPrecioProforma,
    description: "Solo VENTA: lista de precios de la nota. Al cambiarla se recalcula el precio de las líneas de productos.",
  })
  @IsOptional()
  @IsEnum(TipoPrecioProforma)
  tipoPrecio?: TipoPrecioProforma;
}
