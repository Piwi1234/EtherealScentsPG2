-- Devoluciones de productos de notas de venta completadas: vuelven al stock y el dinero devuelto sale de una cartera.
CREATE TABLE "devoluciones_venta" (
    "id" UUID NOT NULL,
    "proforma_id" UUID NOT NULL,
    "fecha" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "motivo" TEXT,
    "monto_productos" DECIMAL(14,2) NOT NULL,
    "monto_devuelto" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "movimiento_cartera_id" UUID,
    "creado_por_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "devoluciones_venta_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "devoluciones_venta_lineas" (
    "id" UUID NOT NULL,
    "devolucion_id" UUID NOT NULL,
    "proforma_detalle_id" UUID NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "precio_unitario" DECIMAL(12,4) NOT NULL,
    "descuento_unitario" DECIMAL(12,4) NOT NULL DEFAULT 0,

    CONSTRAINT "devoluciones_venta_lineas_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "devoluciones_venta_lineas_cantidad_check" CHECK ("cantidad" > 0)
);

CREATE UNIQUE INDEX "devoluciones_venta_movimiento_cartera_id_key" ON "devoluciones_venta"("movimiento_cartera_id");
CREATE INDEX "devoluciones_venta_proforma_id_idx" ON "devoluciones_venta"("proforma_id");
CREATE INDEX "devoluciones_venta_lineas_devolucion_id_idx" ON "devoluciones_venta_lineas"("devolucion_id");
CREATE INDEX "devoluciones_venta_lineas_proforma_detalle_id_idx" ON "devoluciones_venta_lineas"("proforma_detalle_id");

ALTER TABLE "devoluciones_venta" ADD CONSTRAINT "devoluciones_venta_proforma_id_fkey" FOREIGN KEY ("proforma_id") REFERENCES "proformas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "devoluciones_venta" ADD CONSTRAINT "devoluciones_venta_movimiento_cartera_id_fkey" FOREIGN KEY ("movimiento_cartera_id") REFERENCES "movimientos_cartera"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "devoluciones_venta" ADD CONSTRAINT "devoluciones_venta_creado_por_id_fkey" FOREIGN KEY ("creado_por_id") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "devoluciones_venta_lineas" ADD CONSTRAINT "devoluciones_venta_lineas_devolucion_id_fkey" FOREIGN KEY ("devolucion_id") REFERENCES "devoluciones_venta"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "devoluciones_venta_lineas" ADD CONSTRAINT "devoluciones_venta_lineas_proforma_detalle_id_fkey" FOREIGN KEY ("proforma_detalle_id") REFERENCES "proforma_detalles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
