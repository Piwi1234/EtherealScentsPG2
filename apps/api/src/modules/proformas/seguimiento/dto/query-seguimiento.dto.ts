import { ApiPropertyOptional } from "@nestjs/swagger";
import { Type } from "class-transformer";
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Min } from "class-validator";

/** Estado DERIVADO de un pedido de cliente (Procura) según la compra/envío que lo cubre — ya no es una
 * etiqueta manual. SIN_COMPRA: nada ligado (o la compra ligada ya cerró sin cubrirlo). */
export const ESTADOS_PEDIDO = ["SIN_COMPRA", "EN_PREPARACION", "COMPRADO", "RECOGIDO", "EN_TRANSITO"] as const;
export type EstadoPedido = (typeof ESTADOS_PEDIDO)[number];

export class QuerySeguimientoDto {
  @ApiPropertyOptional({ enum: ["pedidos", "solicitudes", "stock"], description: "Solo para la exportación a Excel: qué lista se exporta." })
  @IsOptional()
  @IsIn(["pedidos", "solicitudes", "stock"])
  vista?: "pedidos" | "solicitudes" | "stock";

  @ApiPropertyOptional({ enum: ESTADOS_PEDIDO })
  @IsOptional()
  @IsIn(ESTADOS_PEDIDO)
  estado?: EstadoPedido;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  empresaId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ description: "Solo pedidos de clientes: las notas de venta de este cliente." })
  @IsOptional()
  @IsUUID()
  clienteId?: string;

  @ApiPropertyOptional({ description: "Producto o marca: cada palabra tiene que coincidir con el nombre, el código o la marca." })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({ enum: ["fecha", "marca", "producto", "cantidad"], description: "Columna por la que se ordena. Por defecto, marca y producto (A-Z)." })
  @IsOptional()
  @IsIn(["fecha", "marca", "producto", "cantidad"])
  orden?: "fecha" | "marca" | "producto" | "cantidad";

  @ApiPropertyOptional({ enum: ["asc", "desc"], default: "asc" })
  @IsOptional()
  @IsIn(["asc", "desc"])
  dir?: "asc" | "desc";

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
