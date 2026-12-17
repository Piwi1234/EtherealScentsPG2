-- Visitas a la ficha de cada producto, sumadas por día (sin datos de la persona): sirven de desempate en "Relevancia".
CREATE TABLE "producto_vistas_dia" (
    "product_id" UUID NOT NULL,
    "fecha" DATE NOT NULL,
    "vistas" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "producto_vistas_dia_pkey" PRIMARY KEY ("product_id","fecha")
);

CREATE INDEX "producto_vistas_dia_fecha_idx" ON "producto_vistas_dia"("fecha");

ALTER TABLE "producto_vistas_dia" ADD CONSTRAINT "producto_vistas_dia_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;
