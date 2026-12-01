-- Tema visual de la campaña (ESTANDAR = el de siempre; NOCHE_DE_INVIERNO = tema navideño).
CREATE TYPE "tema_campana" AS ENUM ('ESTANDAR', 'NOCHE_DE_INVIERNO');
ALTER TABLE "campanas" ADD COLUMN "tema" "tema_campana" NOT NULL DEFAULT 'ESTANDAR';
