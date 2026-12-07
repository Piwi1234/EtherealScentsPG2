-- Cada ítem de recepción de un envío queda ligado al lote que creó, para poder corregir sus costos después de recibir.
ALTER TABLE "envio_recepcion_items" ADD COLUMN "lote_compra_id" UUID;

CREATE INDEX "envio_recepcion_items_lote_compra_id_idx" ON "envio_recepcion_items"("lote_compra_id");

ALTER TABLE "envio_recepcion_items"
  ADD CONSTRAINT "envio_recepcion_items_lote_compra_id_fkey"
  FOREIGN KEY ("lote_compra_id") REFERENCES "lotes_compra"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Recepciones anteriores sin costos guardados: usaban los estimados de la línea de compra, que son los que quedaron en el lote.
UPDATE "envio_recepcion_items" eri
SET "costo_envio" = COALESCE(eri."costo_envio", pd."costo_envio"),
    "costo_seguridad" = COALESCE(eri."costo_seguridad", pd."costo_seguridad"),
    "costo_logistica" = COALESCE(eri."costo_logistica", pd."costo_logistica")
FROM "envio_items" ei
JOIN "proforma_detalles" pd ON pd."id" = ei."compra_detalle_id"
WHERE ei."id" = eri."envio_item_id"
  AND (eri."costo_envio" IS NULL OR eri."costo_seguridad" IS NULL OR eri."costo_logistica" IS NULL);

-- Se empareja cada ítem con su lote original (misma línea de compra, variante, cantidad y costo)
-- en orden cronológico. Los lotes que nacieron de un traspaso o de un decant no cuentan como candidatos.
WITH items AS (
  SELECT
    eri."id",
    ei."compra_detalle_id" AS detalle,
    eri."variante_recibida_id" AS variante,
    eri."cantidad",
    ROUND(COALESCE(pd."precio_compra", 0) + COALESCE(eri."costo_envio", 0) + COALESCE(eri."costo_seguridad", 0) + COALESCE(eri."costo_logistica", 0), 4) AS costo,
    ROW_NUMBER() OVER (
      PARTITION BY ei."compra_detalle_id", eri."variante_recibida_id", eri."cantidad",
        ROUND(COALESCE(pd."precio_compra", 0) + COALESCE(eri."costo_envio", 0) + COALESCE(eri."costo_seguridad", 0) + COALESCE(eri."costo_logistica", 0), 4)
      ORDER BY er."fecha", eri."id"
    ) AS rn
  FROM "envio_recepcion_items" eri
  JOIN "envio_recepciones" er ON er."id" = eri."recepcion_id"
  JOIN "envio_items" ei ON ei."id" = eri."envio_item_id"
  JOIN "proforma_detalles" pd ON pd."id" = ei."compra_detalle_id"
),
lotes AS (
  SELECT
    lc."id",
    lc."proforma_detalle_id" AS detalle,
    lc."variante_id" AS variante,
    lc."cantidad_inicial" AS cantidad,
    ROUND(lc."costo_unitario", 4) AS costo,
    ROW_NUMBER() OVER (
      PARTITION BY lc."proforma_detalle_id", lc."variante_id", lc."cantidad_inicial", ROUND(lc."costo_unitario", 4)
      ORDER BY lc."fecha", lc."id"
    ) AS rn
  FROM "lotes_compra" lc
  WHERE lc."proforma_detalle_id" IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM "traspasos_almacen_lote" t WHERE t."lote_destino_id" = lc."id")
    AND NOT EXISTS (SELECT 1 FROM "movimientos_decant_lote" d WHERE d."lote_destino_id" = lc."id")
)
UPDATE "envio_recepcion_items" eri
SET "lote_compra_id" = lotes."id"
FROM items
JOIN lotes
  ON lotes.detalle = items.detalle AND lotes.variante = items.variante AND lotes.cantidad = items.cantidad
 AND lotes.costo = items.costo AND lotes.rn = items.rn
WHERE eri."id" = items."id";
