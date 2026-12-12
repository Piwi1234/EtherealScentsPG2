// Una sola vez sobre las imágenes que ya estaban en R2 antes de las variantes reducidas:
//   1) crea "<nombre>-w400/-w800/-w1400.webp" para cada WebP que no las tenga (solo anchos menores al original),
//   2) les pone Cache-Control de 1 año (immutable) a todas las imágenes que no lo tengan.
// Es seguro repetirlo: lo que ya está hecho se salta. Uso (desde apps/api, con el .env de R2 cargado):
//   node --env-file=.env scripts/r2-backfill.mjs --dry     # solo cuenta, no escribe nada
//   node --env-file=.env scripts/r2-backfill.mjs           # ejecuta
import { S3Client, ListObjectsV2Command, HeadObjectCommand, GetObjectCommand, PutObjectCommand, CopyObjectCommand } from "@aws-sdk/client-s3";
import sharp from "sharp";

const WIDTHS = [400, 800, 1400];
const CACHE = "public, max-age=31536000, immutable";
const dry = process.argv.includes("--dry");
const bucket = process.env.R2_BUCKET;
if (!bucket || !process.env.R2_ACCOUNT_ID) throw new Error("Faltan variables R2_* (¿cargaste el .env?)");

const s3 = new S3Client({
  region: "auto",
  endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID ?? "", secretAccessKey: process.env.R2_SECRET_ACCESS_KEY ?? "" },
});

const keys = [];
let token;
do {
  const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, ContinuationToken: token }));
  for (const o of page.Contents ?? []) keys.push(o.Key);
  token = page.NextContinuationToken;
} while (token);

const existing = new Set(keys);
const isVariant = (k) => /-w(400|800|1400)\.webp$/i.test(k);
const variantKey = (k, w) => k.replace(/\.webp$/i, `-w${w}.webp`);
let variantsMade = 0;
let cacheSet = 0;
let errors = 0;
let revisadas = 0;

console.log(`${dry ? "[DRY] " : ""}${keys.length} objetos en el bucket. Revisando…`);

for (const key of keys) {
  revisadas++;
  if (revisadas % 25 === 0 || revisadas === keys.length) {
    console.log(`  ${revisadas} / ${keys.length} revisados · variantes ${dry ? "por crear" : "creadas"}: ${variantsMade} · errores: ${errors}`);
  }
  try {
    const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    const contentType = head.ContentType ?? "application/octet-stream";

    if (head.CacheControl !== CACHE) {
      cacheSet++;
      if (!dry) {
        await s3.send(
          new CopyObjectCommand({
            Bucket: bucket,
            Key: key,
            CopySource: `${bucket}/${encodeURI(key)}`,
            MetadataDirective: "REPLACE",
            ContentType: contentType,
            CacheControl: CACHE,
          }),
        );
      }
    }

    if (isVariant(key) || !/\.webp$/i.test(key)) continue;
    const missing = WIDTHS.filter((w) => !existing.has(variantKey(key, w)));
    if (missing.length === 0) continue;
    const original = Buffer.from(await (await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }))).Body.transformToByteArray());
    const width = (await sharp(original).metadata()).width ?? 0;
    for (const w of missing) {
      if (width <= w) continue;
      variantsMade++;
      if (dry) continue;
      const body = await sharp(original).resize({ width: w }).webp({ quality: 80 }).toBuffer();
      await s3.send(new PutObjectCommand({ Bucket: bucket, Key: variantKey(key, w), Body: body, ContentType: "image/webp", CacheControl: CACHE }));
    }
  } catch (e) {
    errors++;
    console.error("Error con", key, String(e));
  }
}

console.log(`${dry ? "[DRY] " : ""}Objetos: ${keys.length} · variantes ${dry ? "por crear" : "creadas"}: ${variantsMade} · Cache-Control ${dry ? "por poner" : "puesto"}: ${cacheSet} · errores: ${errors}`);
