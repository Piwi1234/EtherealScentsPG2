import { basename, dirname, extname, join, relative, sep } from "node:path";
import { unlink, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { UPLOADS_ROOT } from "./uploads-root";
import { IMAGE_VARIANT_WIDTHS, r2Configured, uploadBufferToR2, uploadFileToR2, variantKey } from "./r2-storage";

const CONVERTIBLE_MIME_TYPES = /^image\/(png|jpeg)$/;
const REDIMENSIONABLE_MIME_TYPES = /^image\/(png|jpeg|webp)$/;

/**
 * Núcleo de WebpUploadInterceptor, extraído para poder llamarlo directamente en loops (ej. import
 * masivo de imágenes por código) sin pasar por el ciclo request/response de un interceptor. Mismo
 * comportamiento: convierte PNG/JPEG a WebP, sube a R2, borra el/los archivo(s) locales, y deja
 * `file.filename` apuntando a la URL pública final de R2.
 */
export async function convertAndUploadToR2(file: Express.Multer.File, opciones: { maxWidth?: number } = {}): Promise<string> {
  let finalPath = file.path;
  let contentType = file.mimetype;

  if (opciones.maxWidth && REDIMENSIONABLE_MIME_TYPES.test(file.mimetype)) {
    // Íconos chicos (redes sociales, WhatsApp): se achican al ancho máximo (sin agrandar) y quedan en WebP.
    const base = basename(file.filename, extname(file.filename));
    const newFilename = `${base}-i.webp`;
    const newPath = join(dirname(file.path), newFilename);
    try {
      await sharp(file.path).resize({ width: opciones.maxWidth, withoutEnlargement: true }).webp({ quality: 85 }).toFile(newPath);
      await unlink(file.path).catch(() => {});
      file.filename = newFilename;
      finalPath = newPath;
      contentType = "image/webp";
    } catch {
      // Falla: sigue con el original.
    }
  } else if (CONVERTIBLE_MIME_TYPES.test(file.mimetype)) {
    const newFilename = `${basename(file.filename, extname(file.filename))}.webp`;
    const newPath = join(dirname(file.path), newFilename);

    try {
      await sharp(file.path).webp({ quality: 82 }).toFile(newPath);
      await unlink(file.path).catch(() => {});
      file.filename = newFilename;
      finalPath = newPath;
      contentType = "image/webp";
    } catch {
      // Conversión fallida: seguir con el archivo original en vez de tirar abajo la subida.
    }
  }

  const key = relative(UPLOADS_ROOT, finalPath).split(sep).join("/");
  const variants = await buildVariants(finalPath, key);

  if (!r2Configured()) {
    // Dev local sin credenciales de R2: se queda en el volumen local en vez de fallar — servido por
    // /uploads (ver app.useStaticAssets en main.ts), mismo esquema de antes de la migración a R2.
    // Las variantes también quedan en el volumen local, junto a la original.
    await Promise.all(variants.map((v) => writeFile(join(UPLOADS_ROOT, v.key), v.body).catch(() => {})));
    file.filename = `/uploads/${key}`;
    return file.filename;
  }

  try {
    file.filename = await uploadFileToR2(finalPath, key, contentType);
    // Versiones reducidas (best-effort: si alguna falla, el sitio cae a la original sin romper nada).
    await Promise.all(variants.map((v) => uploadBufferToR2(v.body, v.key, "image/webp").catch(() => {})));
    return file.filename;
  } finally {
    await unlink(finalPath).catch(() => {});
  }
}

/** Versiones reducidas de una imagen WebP (solo anchos menores que el original). Para PNG/JPEG sin
 * convertir, GIF u otros formatos no se generan variantes. */
async function buildVariants(path: string, key: string): Promise<{ key: string; body: Buffer }[]> {
  if (!/\.webp$/i.test(key)) return [];
  try {
    const width = (await sharp(path).metadata()).width ?? 0;
    const out: { key: string; body: Buffer }[] = [];
    for (const w of IMAGE_VARIANT_WIDTHS) {
      if (width <= w) continue;
      out.push({ key: variantKey(key, w), body: await sharp(path).resize({ width: w }).webp({ quality: 80 }).toBuffer() });
    }
    return out;
  } catch {
    return [];
  }
}
