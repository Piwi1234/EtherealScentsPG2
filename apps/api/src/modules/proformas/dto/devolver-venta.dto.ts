import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { ArrayMinSize, IsArray, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from "class-validator";

export class DevolucionLineaDto {
  @ApiProperty()
  @IsUUID()
  detalleId!: string;

  @ApiProperty({ description: "Unidades que devuelve el cliente, en las unidades de la línea (ml en decants: múltiplo de la presentación)." })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cantidad!: number;
}

export class DevolverVentaDto {
  @ApiProperty({ type: [DevolucionLineaDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => DevolucionLineaDto)
  lineas!: DevolucionLineaDto[];

  @ApiPropertyOptional({ description: "Cartera en Bs de la que sale el dinero devuelto. Obligatoria si lo cobrado supera el nuevo total de la nota." })
  @IsOptional()
  @IsUUID()
  carteraId?: string;

  @ApiPropertyOptional({ description: "Motivo de la devolución (queda en el historial)." })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  motivo?: string;
}
