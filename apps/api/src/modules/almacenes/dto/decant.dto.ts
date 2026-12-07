import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { TAMANOS_DECANT_ML } from "@app/shared";
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsPositive, IsString, IsUUID, MaxLength, Min, MinLength } from "class-validator";

export class IngresoMlDto {
  @ApiProperty({ description: "Variante Decants (unidad ML) del perfume que recibe los ml." })
  @IsUUID()
  varianteId!: string;

  @ApiProperty()
  @IsUUID()
  almacenId!: string;

  @ApiProperty({ example: 100, description: "ml que ya existían físicamente y se registran ahora." })
  @IsInt()
  @Min(1)
  cantidadMl!: number;

  @ApiProperty({ example: 0.35, description: "Costo por ml en Bs, mayor que 0 (no hay compra de donde heredarlo)." })
  @IsNumber({ maxDecimalPlaces: 4 })
  @IsPositive({ message: "El costo por ml debe ser mayor que 0." })
  costoPorMlBs!: number;

  @ApiProperty({ description: "Motivo del ingreso (queda en el historial)." })
  @IsString()
  @MinLength(5)
  @MaxLength(300)
  nota!: string;
}

export class BajaMlDto {
  @ApiProperty({ description: "Variante Decants (unidad ML)." })
  @IsUUID()
  varianteId!: string;

  @ApiProperty()
  @IsUUID()
  almacenId!: string;

  @ApiProperty({ example: 5 })
  @IsInt()
  @Min(1)
  cantidadMl!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  nota?: string;
}

export class CreateEmpaqueDto {
  @ApiProperty({ example: "Frasco + caja de regalo" })
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  nombre!: string;

  @ApiProperty({ example: 5, enum: TAMANOS_DECANT_ML })
  @IsInt()
  @IsIn([...TAMANOS_DECANT_ML], { message: `cantidadMl debe ser uno de los tamaños de decant: ${TAMANOS_DECANT_ML.join(", ")} ml.` })
  cantidadMl!: number;

  @ApiProperty({ example: 3, description: "Costo en Bs del empaque de UNA presentación." })
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  costoBs!: number;
}

export class UpdateEmpaqueDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  nombre?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  costoBs?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  activo?: boolean;
}
