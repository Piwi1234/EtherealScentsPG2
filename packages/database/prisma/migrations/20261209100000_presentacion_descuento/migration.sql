-- Descuento por presentación de decant (monto en Bs, con temporizador opcional).
ALTER TABLE "presentaciones_venta" ADD COLUMN "descuento_bs" DECIMAL(12,2) NOT NULL DEFAULT 0;
ALTER TABLE "presentaciones_venta" ADD COLUMN "oferta_flash_hasta" TIMESTAMP(3);
