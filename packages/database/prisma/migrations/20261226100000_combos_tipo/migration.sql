-- Combos de frascos completos o de decants (cada componente con su presentación).
CREATE TYPE "TipoCombo" AS ENUM ('FRASCOS', 'DECANTS');

ALTER TABLE "combos" ADD COLUMN "tipo" "TipoCombo" NOT NULL DEFAULT 'FRASCOS';

ALTER TABLE "combo_items" ADD COLUMN "presentacion_id" UUID;
ALTER TABLE "combo_items" ADD CONSTRAINT "combo_items_presentacion_id_fkey" FOREIGN KEY ("presentacion_id") REFERENCES "presentaciones_venta"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Un mismo perfume puede ir con dos presentaciones distintas en un combo de decants.
DROP INDEX "combo_items_combo_id_variante_id_key";
CREATE UNIQUE INDEX "combo_items_combo_id_variante_id_presentacion_id_key" ON "combo_items"("combo_id", "variante_id", "presentacion_id");
CREATE INDEX "combo_items_presentacion_id_idx" ON "combo_items"("presentacion_id");
