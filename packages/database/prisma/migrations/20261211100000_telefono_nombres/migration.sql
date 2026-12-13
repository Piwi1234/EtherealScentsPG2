-- Nombre de cada número de WhatsApp (mismo orden que "telefonos"): el navbar muestra el nombre, no el número.
ALTER TABLE "system_settings" ADD COLUMN "telefono_nombres" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
