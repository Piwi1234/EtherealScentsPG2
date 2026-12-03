-- Contenido para buscadores: texto/título/preguntas frecuentes en categorías y texto en marcas.
ALTER TABLE "categories" ADD COLUMN "seo_titulo" TEXT, ADD COLUMN "seo_texto" TEXT, ADD COLUMN "seo_faq" JSONB;
ALTER TABLE "brands" ADD COLUMN "seo_texto" TEXT;
