import { ApiPropertyOptional, ApiProperty } from "@nestjs/swagger";
import { Transform, Type } from "class-transformer";
import { ArrayMinSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from "class-validator";
import { EstadoEnvio } from "@app/database";

export class EnvioItemDto {
  @ApiProperty({ description: "Línea de compra (ya recogida) que viaja en el envío." })
  @IsUUID()
  compraDetalleId!: string;

  @ApiProperty({ description: "Unidades de esa línea que viajan en este envío." })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cantidad!: number;
}

export class CreateEnvioDto {
  @ApiProperty({ description: "Almacén al que llega la mercadería de este envío." })
  @IsUUID()
  almacenDestinoId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  nota?: string;

  @ApiPropertyOptional({ type: [EnvioItemDto], description: "Productos recogidos que arrancan dentro del envío." })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EnvioItemDto)
  items?: EnvioItemDto[];
}

export class UpdateEnvioDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  almacenDestinoId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  nota?: string;
}

export class UpdateNotaPieDto {
  @ApiPropertyOptional({ description: "Nota que se imprime al pie de cada página del PDF del envío. Vacía la quita." })
  @IsOptional()
  @IsString()
  @MaxLength(600)
  notaPie?: string;
}

export class UpdateEnvioItemDto {
  @ApiProperty({ description: "Nueva cantidad que viaja en el envío." })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cantidad!: number;
}

export const ORDENES_ENVIO = ["recientes", "antiguos", "codigo", "faltantes", "salida", "recepcion"] as const;
export type OrdenEnvio = (typeof ORDENES_ENVIO)[number];

export class QueryEnvioDto {
  @ApiPropertyOptional({ enum: EstadoEnvio })
  @IsOptional()
  @IsEnum(EstadoEnvio)
  estado?: EstadoEnvio;

  @ApiPropertyOptional({ description: "Producto o marca: cada palabra tiene que coincidir con el nombre, el código o la marca de algún producto del envío." })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ description: "Envíos con productos de este proveedor." })
  @IsOptional()
  @IsUUID()
  proveedorId?: string;

  @ApiPropertyOptional({ description: "Envíos con productos de esta categoría (incluye sus subcategorías)." })
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ description: "Almacén destino." })
  @IsOptional()
  @IsUUID()
  almacenId?: string;

  @ApiPropertyOptional({ description: "Envíos con productos de esta marca." })
  @IsOptional()
  @IsUUID()
  marcaId?: string;

  @ApiPropertyOptional({ description: "Solo envíos en camino que ya recibieron algo pero todavía les faltan unidades." })
  @IsOptional()
  @Transform(({ value }) => value === true || value === "true")
  @IsBoolean()
  conFaltantes?: boolean;

  @ApiPropertyOptional({ enum: ORDENES_ENVIO, default: "recientes" })
  @IsOptional()
  @IsIn(ORDENES_ENVIO as unknown as string[])
  orden?: OrdenEnvio;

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

export class RecepcionItemDto {
  @ApiProperty()
  @IsUUID()
  envioItemId!: string;

  @ApiProperty({ description: "Unidades que llegaron en esta recepción." })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cantidad!: number;

  @ApiPropertyOptional({ description: "Variante que realmente llegó, si fue otra distinta de la esperada." })
  @IsOptional()
  @IsUUID()
  varianteRecibidaId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  nota?: string;

  @ApiPropertyOptional({ description: "Costo real de envío por unidad. Si se omite, el estimado de la compra." })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  costoEnvio?: number;

  @ApiPropertyOptional({ description: "Costo real de seguridad por unidad. Si se omite, el estimado de la compra." })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  costoSeguridad?: number;

  @ApiPropertyOptional({ description: "Costo real de logística por unidad. Si se omite, el estimado de la compra." })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  costoLogistica?: number;
}

export class TipoCambioCompraDto {
  @ApiProperty({ description: "Compra del envío cuyo tipo de cambio se corrige." })
  @IsUUID()
  compraId!: string;

  @ApiProperty({ example: 6.96, description: "Tipo de cambio correcto (Bs por dólar) de esa compra." })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001)
  tipoCambio!: number;
}

/** Corrige el tipo de cambio de las compras de un envío fuera de la recepción (solo ADMIN). */
export class UpdateTiposCambioDto {
  @ApiProperty({ type: [TipoCambioCompraDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => TipoCambioCompraDto)
  compras!: TipoCambioCompraDto[];

  @ApiPropertyOptional({ description: "Por qué se corrige (queda en el historial de cada compra)." })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  motivo?: string;
}

export class CreateRecepcionDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  nota?: string;

  @ApiPropertyOptional({ type: [TipoCambioCompraDto], description: "Corrección del tipo de cambio de las compras del envío al recibir (solo ADMIN)." })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TipoCambioCompraDto)
  tiposCambio?: TipoCambioCompraDto[];

  @ApiProperty({ type: [RecepcionItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => RecepcionItemDto)
  items!: RecepcionItemDto[];
}

export class CorregirCostoItemDto {
  @ApiProperty({ description: "Ítem de una recepción del envío cuyos costos se corrigen." })
  @IsUUID()
  recepcionItemId!: string;

  @ApiPropertyOptional({ description: "Costo real de envío por unidad. Si se omite, queda el actual." })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  costoEnvio?: number;

  @ApiPropertyOptional({ description: "Costo real de seguridad por unidad. Si se omite, queda el actual." })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  costoSeguridad?: number;

  @ApiPropertyOptional({ description: "Costo real de logística por unidad. Si se omite, queda el actual." })
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  costoLogistica?: number;
}

/** Corrige los costos reales de lo ya recibido en un envío (solo ADMIN). */
export class CorregirCostosDto {
  @ApiProperty({ type: [CorregirCostoItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CorregirCostoItemDto)
  items!: CorregirCostoItemDto[];

  @ApiPropertyOptional({ description: "Por qué se corrige (queda en el historial de cada compra)." })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  motivo?: string;
}
