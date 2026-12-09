import { ApiProperty, ApiPropertyOptional, OmitType, PartialType } from "@nestjs/swagger";
import { IsBoolean, IsIn, IsInt, IsISO8601, IsNumber, IsOptional, IsUUID, Min } from "class-validator";
import { TAMANOS_DECANT_ML } from "@app/shared";

export class CreatePresentacionVentaDto {
  @ApiProperty({ example: 10, enum: TAMANOS_DECANT_ML, description: "Cantidad en ml que representa esta presentación (uno de los tamaños fijos de decant)." })
  @IsInt()
  @IsIn([...TAMANOS_DECANT_ML], { message: `cantidadMl debe ser uno de los tamaños de decant: ${TAMANOS_DECANT_ML.join(", ")} ml.` })
  cantidadMl!: number;

  @ApiProperty({ example: 150, description: "Precio de venta en Bs de esta presentación (manual, no calculado)." })
  @IsNumber()
  @Min(0)
  precioVentaBs!: number;

  @ApiPropertyOptional({ example: 10, description: "Descuento en Bs que se resta del precio de venta (0 = sin descuento). No puede superar el precio." })
  @IsOptional()
  @IsNumber()
  @Min(0)
  descuentoBs?: number;

  @ApiPropertyOptional({
    example: "2026-12-31T03:59:59.000Z",
    description: "Instante UTC hasta el que vale el descuento — null para que no venza (o para quitar el temporizador).",
    nullable: true,
  })
  @IsOptional()
  @IsISO8601()
  ofertaFlashHasta?: string | null;

  @ApiPropertyOptional({ description: "Empaque de la presentación (del mismo tamaño en ml). Por defecto, el Estándar de ese tamaño; su costo se configura en la página de Decants." })
  @IsOptional()
  @IsUUID()
  empaqueId?: string;
}

// cantidadMl es inmutable después de creada (define la presentación) — solo precioVentaBs/activo se editan.
export class UpdatePresentacionVentaDto extends PartialType(OmitType(CreatePresentacionVentaDto, ["cantidadMl"] as const)) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  activo?: boolean;
}
