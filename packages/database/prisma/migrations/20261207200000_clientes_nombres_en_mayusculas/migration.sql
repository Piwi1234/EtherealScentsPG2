-- Los nombres de clientes pasan a guardarse en MAYÚSCULAS y sin espacios de más (los nuevos ya se normalizan en la API;
-- esto normaliza los existentes). `nombre_search` es una columna generada: se recalcula sola.
-- translate() cubre las letras del español aunque la base use un locale que no suba las tildes con upper().
UPDATE "clientes"
SET "nombre" = translate(upper(regexp_replace(btrim("nombre"), '\s+', ' ', 'g')), 'áéíóúüñ', 'ÁÉÍÓÚÜÑ')
WHERE "nombre" <> translate(upper(regexp_replace(btrim("nombre"), '\s+', ' ', 'g')), 'áéíóúüñ', 'ÁÉÍÓÚÜÑ');
