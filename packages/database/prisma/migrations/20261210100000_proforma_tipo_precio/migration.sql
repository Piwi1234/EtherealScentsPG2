-- Lista de precios de la nota de venta (Final / Mayorista) y costo unitario en $ de la línea (para la utilidad del administrador).
CREATE TYPE "tipo_precio_proforma" AS ENUM ('FINAL', 'MAYORISTA');
ALTER TABLE "proformas" ADD COLUMN "tipo_precio" "tipo_precio_proforma" NOT NULL DEFAULT 'FINAL';
ALTER TABLE "proforma_detalles" ADD COLUMN "costo_unitario_usd" DECIMAL(12,4);
