import { ApiPropertyOptional } from "@nestjs/swagger";
import { IsEnum, IsInt, IsNumber, IsOptional, IsUUID, Min } from "class-validator";

/**
 * Único DTO para editar una línea, sea de VENTA o de COMPRA — el servicio valida qué campos aplican
 * según el tipo de la proforma padre (precioUnitario para VENTA; los 4 costos para COMPRA).
 */
export class UpdateDetalleDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(1)
  cantidad?: number;

  @ApiPropertyOptional({ description: "Solo VENTA." })
  @IsOptional()
  @IsNumber()
  @Min(0)
  precioUnitario?: number;

  @ApiPropertyOptional({
    description:
      "Solo VENTA en lista MAYORISTA y solo ADMIN: utilidad unitaria en $. Fija el precio unitario en (costo + utilidad) × tipo de cambio.",
  })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 4 })
  utilidadUsd?: number;

  @ApiPropertyOptional({ description: "Solo VENTA: descuento por unidad (Bs); no puede superar el precio unitario." })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  descuentoUnitario?: number;

  @ApiPropertyOptional({ description: "Solo COMPRA." })
  @IsOptional()
  @IsNumber()
  @Min(0)
  precioCompra?: number;

  @ApiPropertyOptional({ description: "Solo COMPRA." })
  @IsOptional()
  @IsNumber()
  @Min(0)
  costoEnvio?: number;

  @ApiPropertyOptional({ description: "Solo COMPRA." })
  @IsOptional()
  @IsNumber()
  @Min(0)
  costoSeguridad?: number;

  @ApiPropertyOptional({ description: "Solo COMPRA." })
  @IsOptional()
  @IsNumber()
  @Min(0)
  costoLogistica?: number;

  @ApiPropertyOptional({ description: "Solo COMPRA." })
  @IsOptional()
  @IsUUID()
  proveedorId?: string;

}
