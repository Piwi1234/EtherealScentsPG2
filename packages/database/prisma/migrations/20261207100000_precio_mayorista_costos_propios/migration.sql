-- Precio mayorista (May Bs) con su propia fila de costos por categoría, y fin de "Add May".
--   May Bs   = (Compra + Logística May + Envío May + Seguridad May + Utilidad) × TC
--   Final Bs = redondear↑5 ((Compra + Logística + Envío + Seguridad + Utilidad) × TC − Descuento)
-- Un costo May vacío usa el costo normal de esa categoría (ver apps/api/src/catalog/product-price.ts).

ALTER TABLE "categories"
  ADD COLUMN "logistics_cost_may" DECIMAL(12,2),
  ADD COLUMN "shipping_cost_may"  DECIMAL(12,2),
  ADD COLUMN "security_cost_may"  DECIMAL(12,2);

-- Para que el precio mayorista de hoy no se mueva, los costos May arrancan iguales a los normales.
UPDATE "categories" SET
  "logistics_cost_may" = "logistics_cost",
  "shipping_cost_may"  = "shipping_cost",
  "security_cost_may"  = "security_cost";

-- Add May ya no existe: se suma a la Utilidad (en dólares, igual que Add May) para que el precio final no cambie.
UPDATE "products" SET "utility" = "utility" + "min_price_bs" WHERE "min_price_bs" IS NOT NULL;
UPDATE "product_variants" SET "utility" = "utility" + "min_price_bs" WHERE "min_price_bs" IS NOT NULL;
UPDATE "products" SET "min_price_bs" = NULL WHERE "min_price_bs" IS NOT NULL;
UPDATE "product_variants" SET "min_price_bs" = NULL WHERE "min_price_bs" IS NOT NULL;
