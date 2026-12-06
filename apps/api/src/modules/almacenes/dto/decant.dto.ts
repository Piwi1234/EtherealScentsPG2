import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsInt, IsNumber, IsOptional, IsPositive, IsString, IsUUID, MaxLength, Min, MinLength } from "class-validator";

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
