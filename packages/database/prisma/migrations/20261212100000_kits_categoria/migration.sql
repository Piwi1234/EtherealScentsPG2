-- Categorías: herencia selectiva de atributos, pestaña propia en la categoría padre y descripción en productos (Kits de Perfumes).
ALTER TABLE "categories" ADD COLUMN "limita_atributos_heredados" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "categories" ADD COLUMN "atributos_heredados_ids" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "categories" ADD COLUMN "pestana_propia" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "categories" ADD COLUMN "usa_descripcion" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "products" ADD COLUMN "descripcion" TEXT;
