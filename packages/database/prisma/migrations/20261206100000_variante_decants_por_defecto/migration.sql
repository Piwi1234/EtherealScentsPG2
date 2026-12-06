-- Todo producto de una categoría que permite decants (propia o heredada) tiene su variante Decants (unidad ML), sin stock ni
-- precios propios. Es idempotente: solo toca productos que todavía no tienen una variante ML. La variante se ata a un valor
-- "DECANTS" del atributo con precio propio más cercano (primero por nombre, como en la API); si la categoría no tiene ninguno, se omite.
WITH RECURSIVE cadena AS (
  SELECT c.id AS categoria_id, c.id AS ancestro_id, c.parent_id, c.permite_decants FROM categories c
  UNION ALL
  SELECT cadena.categoria_id, p.id, p.parent_id, p.permite_decants
  FROM cadena JOIN categories p ON p.id = cadena.parent_id
),
permite AS (
  SELECT DISTINCT categoria_id FROM cadena WHERE permite_decants
),
objetivo AS (
  SELECT pr.id AS product_id,
    (SELECT a.id FROM attributes a
       WHERE a.variant_mode = 'PRICED_VARIANT' AND a.category_id IN (SELECT ancestro_id FROM cadena WHERE categoria_id = pr.category_id)
       ORDER BY a.name ASC LIMIT 1) AS attribute_id
  FROM products pr
  WHERE pr.category_id IN (SELECT categoria_id FROM permite)
    AND NOT EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id = pr.id AND v.unidad = 'ML')
),
valores AS (
  INSERT INTO product_variant_option_values (id, product_id, attribute_id, value, created_at)
  SELECT gen_random_uuid(), o.product_id, o.attribute_id, 'DECANTS', CURRENT_TIMESTAMP
  FROM objetivo o WHERE o.attribute_id IS NOT NULL
  ON CONFLICT (product_id, attribute_id, value) DO UPDATE SET value = EXCLUDED.value
  RETURNING id, product_id
),
variantes AS (
  INSERT INTO product_variants (id, product_id, variant_code, purchase_price, utility, discount_bs, is_default, unidad, created_at, updated_at)
  SELECT gen_random_uuid(), v.product_id, upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 7)), 0, 0, 0, false, 'ML', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
  FROM valores v
  RETURNING id, product_id
)
INSERT INTO product_variant_options (id, variant_id, option_value_id)
SELECT gen_random_uuid(), va.id, vl.id FROM variantes va JOIN valores vl ON vl.product_id = va.product_id;
