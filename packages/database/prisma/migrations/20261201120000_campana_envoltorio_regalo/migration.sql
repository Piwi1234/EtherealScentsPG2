-- Aviso de envoltorio de regalo, activable por campaña.
ALTER TABLE "campanas" ADD COLUMN "envoltorio_regalo" BOOLEAN NOT NULL DEFAULT false;
