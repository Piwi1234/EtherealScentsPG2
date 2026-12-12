import { randomBytes } from "node:crypto";
import { copyFile, readFile, unlink } from "node:fs/promises";
import { join } from "node:path";
import { S3Client, PutObjectCommand, DeleteObjectCommand, CopyObjectCommand } from "@aws-sdk/client-s3";
import { UPLOADS_ROOT } from "./uploads-root";

// Utilidad standalone (sin DI), mismo criterio que uploads-root.ts: lee todo de process.env directo
// en vez de un ConfigService inyectado, así se puede usar tanto desde servicios como desde
// WebpUploadInterceptor (que se registra a mano en @UseInterceptors, sin pasar por el container).
//
// El cliente se arma recién en el primer uso (no al importar el módulo): Nest hace require() de
// TODOS los archivos del proyecto para armar el grafo de DI antes de que ConfigModule.forRoot()
// llegue a cargar el .env — si el S3Client se construyera al importar este archivo, las credenciales
// todavía serían undefined en ese momento (el endpoint salía "https://undefined.r2..." y explotaba
// con un SSL handshake failure bastante críptico).
let client: S3Client | undefined;

function getClient(): S3Client {
  if (!client) {
    client = new S3Client({
      region: "auto",
      endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: process.env.R2_ACCESS_KEY_ID ?? "",
        secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "",
      },
    });
  }
  return client;
}

function getPublicUrlBase(): string {
  return (process.env.R2_PUBLIC_URL ?? "").replace(/\/+$/, "");
}

/** Sin esto configurado (dev local, sin pisar el bucket de producción con archivos de prueba) las
 * subidas caen de vuelta al volumen local servido por /uploads (ver convertAndUploadToR2/deleteFromR2
 * y app.useStaticAssets en main.ts) — mismo esquema de antes de la migración a R2. */
export function r2Configured(): boolean {
  return Boolean(
    process.env.R2_ACCOUNT_ID &&
      process.env.R2_ACCESS_KEY_ID &&
      process.env.R2_SECRET_ACCESS_KEY &&
      process.env.R2_BUCKET &&
      process.env.R2_PUBLIC_URL,
  );
}

/**
 * Sube un archivo ya escrito en disco (staging transitorio de multer/WebpUploadInterceptor — el
 * volumen local de Railway dejó de ser el storage final, ver ese interceptor) a R2 bajo `key` y
 * devuelve la URL pública completa. Esa URL completa es lo que se guarda en imageUrl/logoUrl de acá
 * en adelante, a diferencia de la ruta relativa "/uploads/..." de antes de esta migración.
 */
export async function uploadFileToR2(localPath: string, key: string, contentType: string): Promise<string> {
  return uploadBufferToR2(await readFile(localPath), key, contentType);
}

/** Los nombres de archivo llevan timestamp + id aleatorio y nunca se reescriben (una imagen nueva es un
 * archivo nuevo), así que el navegador y Cloudflare pueden guardarlas un año sin revalidar. */
export const IMAGE_CACHE_CONTROL = "public, max-age=31536000, immutable";

/** Anchos (px) de las versiones reducidas que se generan junto a cada imagen subida: "<nombre>-w400.webp", etc.
 * La imageUrl guardada sigue siendo la original; el sitio arma las URLs de estas variantes (ver
 * web/src/lib/image-variants.ts — mantener ambas listas iguales). */
export const IMAGE_VARIANT_WIDTHS = [400, 800, 1400] as const;

export function variantKey(key: string, width: number): string {
  return key.replace(/\.webp$/i, `-w${width}.webp`);
}

export async function uploadBufferToR2(body: Buffer, key: string, contentType: string): Promise<string> {
  await getClient().send(
    new PutObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key, Body: body, ContentType: contentType, CacheControl: IMAGE_CACHE_CONTROL }),
  );
  return `${getPublicUrlBase()}/${key}`;
}

/**
 * Borra el objeto de R2 correspondiente a una imageUrl/logoUrl ya guardada — mismo uso best-effort
 * (`.catch(() => {})` en el caller) que el unlink() que reemplaza. No-op silencioso si la URL no es
 * de nuestro bucket: cubre datos de antes de la migración (rutas relativas "/uploads/...", todavía
 * sin backfillear) sin que cada caller tenga que distinguir el caso.
 */
export async function deleteFromR2(imageUrl: string): Promise<void> {
  if (!r2Configured()) {
    // Mismo fallback que convertAndUploadToR2: sin R2 configurado, la imagen vive en el volumen
    // local bajo /uploads — borrar ahí en vez de llamar a R2 con credenciales inexistentes.
    if (!imageUrl.startsWith("/uploads/")) return;
    const rel = imageUrl.slice("/uploads/".length);
    await unlink(join(UPLOADS_ROOT, rel)).catch(() => {});
    if (/\.webp$/i.test(rel)) await Promise.all(IMAGE_VARIANT_WIDTHS.map((w) => unlink(join(UPLOADS_ROOT, variantKey(rel, w))).catch(() => {})));
    return;
  }
  const prefix = `${getPublicUrlBase()}/`;
  if (!imageUrl.startsWith(prefix)) return;
  const key = imageUrl.slice(prefix.length);
  await getClient().send(new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET, Key: key }));
  // Variantes reducidas (si existen; borrar una key inexistente en R2 no da error).
  if (/\.webp$/i.test(key)) {
    await Promise.all(
      IMAGE_VARIANT_WIDTHS.map((w) =>
        getClient()
          .send(new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET, Key: variantKey(key, w) }))
          .catch(() => {}),
      ),
    );
  }
}

/** Nombre nuevo para la copia de una imagen: mismo prefijo y extensión, sufijo aleatorio. */
function claveDeCopia(key: string): string {
  return key.replace(/(\.webp)$/i, `-c${randomBytes(4).toString("hex")}$1`);
}

/**
 * Copia una imagen ya guardada (original y variantes reducidas) a un archivo nuevo y devuelve su URL. Cada copia es independiente:
 * borrar o reemplazar la imagen de un bloque nunca toca la de otro. Devuelve null si la URL no es de nuestro almacenamiento o
 * si la copia falla (el que llama decide si eso es grave).
 */
export async function copyImageInR2(imageUrl: string): Promise<string | null> {
  try {
    if (!r2Configured()) {
      if (!imageUrl.startsWith("/uploads/")) return null;
      const rel = imageUrl.slice("/uploads/".length);
      const nueva = claveDeCopia(rel);
      await copyFile(join(UPLOADS_ROOT, rel), join(UPLOADS_ROOT, nueva));
      if (/\.webp$/i.test(rel)) {
        await Promise.all(
          IMAGE_VARIANT_WIDTHS.map((w) => copyFile(join(UPLOADS_ROOT, variantKey(rel, w)), join(UPLOADS_ROOT, variantKey(nueva, w))).catch(() => {})),
        );
      }
      return `/uploads/${nueva}`;
    }
    const prefix = `${getPublicUrlBase()}/`;
    if (!imageUrl.startsWith(prefix)) return null;
    const key = imageUrl.slice(prefix.length);
    const nueva = claveDeCopia(key);
    const copiar = (de: string, a: string) =>
      getClient().send(new CopyObjectCommand({ Bucket: process.env.R2_BUCKET, CopySource: `${process.env.R2_BUCKET}/${de}`, Key: a, CacheControl: IMAGE_CACHE_CONTROL, MetadataDirective: "REPLACE", ContentType: "image/webp" }));
    await copiar(key, nueva);
    if (/\.webp$/i.test(key)) {
      // Variantes: no todas existen (solo las menores que el original); las que falten se ignoran.
      await Promise.all(IMAGE_VARIANT_WIDTHS.map((w) => copiar(variantKey(key, w), variantKey(nueva, w)).catch(() => {})));
    }
    return `${prefix}${nueva}`;
  } catch {
    return null;
  }
}
