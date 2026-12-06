-- Decants: ingreso excepcional de ml (regularización) de perfumes que ya existían físicamente y nunca se registraron con una compra.
ALTER TYPE "tipo_movimiento_decant" ADD VALUE IF NOT EXISTS 'INGRESO';

-- Un lote de regularización no cuelga de una línea de compra: su costo se pasa a Bs con su propio tipo de cambio (1 si ya está en Bs).
ALTER TABLE "lotes_compra" ALTER COLUMN "proforma_detalle_id" DROP NOT NULL;
ALTER TABLE "lotes_compra" ADD COLUMN "tipo_cambio_regularizacion" DECIMAL(12,4);

-- En INGRESO los ml no salen de ningún lote.
ALTER TABLE "movimientos_decant_lote" ALTER COLUMN "lote_origen_id" DROP NOT NULL;
