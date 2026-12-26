import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsDateString, IsEnum, IsInt, IsOptional, IsString, MaxLength, Min } from "class-validator";
import { NaturalezaMovimiento } from "@app/database";

export class QueryMovimientoDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  fechaDesde?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  fechaHasta?: string;

  @ApiPropertyOptional({ enum: NaturalezaMovimiento })
  @IsOptional()
  @IsEnum(NaturalezaMovimiento)
  naturaleza?: NaturalezaMovimiento;

  /** Id de un tipo de movimiento, o "TRASPASO" para los movimientos que vienen de un traspaso entre carteras. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(40)
  tipoMovimientoId?: string;

  /** Texto a buscar dentro del detalle (sin distinguir mayúsculas ni tildes). */
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  limit?: number;
}
