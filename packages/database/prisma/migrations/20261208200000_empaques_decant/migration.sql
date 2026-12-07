-- Empaques de decants: el costo deja de estar en cada presentación y pasa a un empaque por tamaño (ml), con uno "Estándar" por defecto.
CREATE TABLE "empaques_decant" (
  "id" UUID NOT NULL DEFAULT gen_random_uuid(),
  "nombre" TEXT NOT NULL,
  "cantidad_ml" INTEGER NOT NULL,
  "costo_bs" DECIMAL(12,2) NOT NULL DEFAULT 0,
  "es_estandar" BOOLEAN NOT NULL DEFAULT false,
  "activo" BOOLEAN NOT NULL DEFAULT true,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "empaques_decant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "empaques_decant_cantidad_ml_nombre_key" ON "empaques_decant"("cantidad_ml", "nombre");

-- Un "Estándar" por cada tamaño fijo, con el costo que más se repite entre las presentaciones de ese tamaño (0 si no hay).
-- Todas las presentaciones existentes pasan a usar el Estándar de su tamaño.
INSERT INTO "empaques_decant" ("nombre", "cantidad_ml", "costo_bs", "es_estandar")
SELECT 'Estándar', t.ml,
  COALESCE((SELECT p."costo_empaque_bs" FROM "presentaciones_venta" p WHERE p."cantidad_ml" = t.ml
            GROUP BY p."costo_empaque_bs" ORDER BY COUNT(*) DESC, p."costo_empaque_bs" DESC LIMIT 1), 0),
  true
FROM (VALUES (2), (3), (5), (10), (15), (30), (50)) AS t(ml);

ALTER TABLE "presentaciones_venta" ADD COLUMN "empaque_id" UUID;

UPDATE "presentaciones_venta" p
SET "empaque_id" = (SELECT e."id" FROM "empaques_decant" e WHERE e."cantidad_ml" = p."cantidad_ml" AND e."es_estandar" LIMIT 1);

-- Tamaño fuera de la lista fija (no debería existir): se crea su estándar para no dejar presentaciones sin empaque.
INSERT INTO "empaques_decant" ("nombre", "cantidad_ml", "costo_bs", "es_estandar")
SELECT 'Estándar', p."cantidad_ml", 0, true FROM "presentaciones_venta" p WHERE p."empaque_id" IS NULL GROUP BY p."cantidad_ml";
UPDATE "presentaciones_venta" p SET "empaque_id" = (SELECT e."id" FROM "empaques_decant" e WHERE e."cantidad_ml" = p."cantidad_ml" AND e."es_estandar" LIMIT 1) WHERE p."empaque_id" IS NULL;

ALTER TABLE "presentaciones_venta" ALTER COLUMN "empaque_id" SET NOT NULL;
ALTER TABLE "presentaciones_venta" ALTER COLUMN "costo_empaque_bs" SET DEFAULT 0;
CREATE INDEX "presentaciones_venta_empaque_id_idx" ON "presentaciones_venta"("empaque_id");
ALTER TABLE "presentaciones_venta" ADD CONSTRAINT "presentaciones_venta_empaque_id_fkey" FOREIGN KEY ("empaque_id") REFERENCES "empaques_decant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
