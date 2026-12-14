import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, Matches, Min } from "class-validator";

export class CreateCategoryDto {
  @ApiProperty({ example: "Celulares" })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiPropertyOptional({ example: "celulares", description: "Se genera desde el nombre si se omite." })
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9]+(-[a-z0-9]+)*$/, { message: "slug debe ser kebab-case (ej: 'accesorios-cocina')" })
  slug?: string;

  @ApiPropertyOptional({ description: "Id de la categoría padre, si es una subcategoría." })
  @IsOptional()
  @IsUUID()
  parentId?: string;

  @ApiPropertyOptional({ description: "Solo válido en subcategorías: costo logístico heredado por sus productos." })
  @IsOptional()
  @IsNumber()
  @Min(0)
  logisticsCost?: number;

  @ApiPropertyOptional({ description: "Solo válido en subcategorías: costo de envío heredado por sus productos." })
  @IsOptional()
  @IsNumber()
  @Min(0)
  shippingCost?: number;

  @ApiPropertyOptional({ description: "Solo válido en subcategorías: costo de seguridad heredado por sus productos." })
  @IsOptional()
  @IsNumber()
  @Min(0)
  securityCost?: number;

  @ApiPropertyOptional({ description: "Solo válido en subcategorías: costo logístico para el precio mayorista (vacío = se usa el costo normal)." })
  @IsOptional()
  @IsNumber()
  @Min(0)
  logisticsCostMay?: number;

  @ApiPropertyOptional({ description: "Solo válido en subcategorías: costo de envío para el precio mayorista (vacío = se usa el costo normal)." })
  @IsOptional()
  @IsNumber()
  @Min(0)
  shippingCostMay?: number;

  @ApiPropertyOptional({ description: "Solo válido en subcategorías: costo de seguridad para el precio mayorista (vacío = se usa el costo normal)." })
  @IsOptional()
  @IsNumber()
  @Min(0)
  securityCostMay?: number;

  @ApiPropertyOptional({ description: "Solo válido en categorías raíz (sin padre): nota interna libre." })
  @IsOptional()
  @IsString()
  comentario?: string;

  @ApiPropertyOptional({ description: "Título principal (h1) de la página pública; si se omite se usa el nombre." })
  @IsOptional()
  @IsString()
  seoTitulo?: string | null;

  @ApiPropertyOptional({ description: "Texto descriptivo de la página pública (párrafos separados por línea en blanco)." })
  @IsOptional()
  @IsString()
  seoTexto?: string | null;

  @ApiPropertyOptional({ description: "Preguntas frecuentes: [{ pregunta, respuesta }]." })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  seoFaq?: { pregunta: string; respuesta: string }[] | null;

  @ApiPropertyOptional({
    description: "Solo válido en categorías raíz (sin padre): orden en que aparece su bloque en el Home (menor primero).",
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  orden?: number;

  @ApiPropertyOptional({ description: "Permite decants: habilita la unidad ML, las presentaciones de venta y la conversión de frascos a ml (perfumes)." })
  @IsOptional()
  @IsBoolean()
  permiteDecants?: boolean;

  @ApiPropertyOptional({ description: "Solo subcategorías: si es true solo hereda los atributos de atributosHeredadosIds." })
  @IsOptional()
  @IsBoolean()
  limitaAtributosHeredados?: boolean;

  @ApiPropertyOptional({ description: "Ids de los atributos de las categorías ancestras que esta subcategoría hereda (con limitaAtributosHeredados)." })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  atributosHeredadosIds?: string[];

  @ApiPropertyOptional({ description: "Solo subcategorías: se muestra como pestaña propia en su categoría padre." })
  @IsOptional()
  @IsBoolean()
  pestanaPropia?: boolean;

  @ApiPropertyOptional({ description: "Los productos de esta categoría tienen campo Descripción." })
  @IsOptional()
  @IsBoolean()
  usaDescripcion?: boolean;
}
