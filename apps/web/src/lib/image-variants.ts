// Versiones reducidas de las imágenes WebP: al subir una imagen, la API genera junto a ella
// "<nombre>-w400.webp", "-w800.webp" y "-w1400.webp" (solo las menores que la original — ver
// apps/api/src/common/webp-upload.ts; mantener esta lista igual a IMAGE_VARIANT_WIDTHS de la API).
// La imageUrl guardada sigue siendo la original; acá se arman las URLs de las variantes.
export const IMAGE_VARIANT_WIDTHS = [400, 800, 1400] as const;

export function variantUrl(src: string, width: number): string {
  return src.replace(/\.webp(\?.*)?$/i, `-w${width}.webp$1`);
}

/** srcset con las variantes pedidas + la original (declarada de 1600w, por encima de las variantes, para que el
 * navegador prefiera una variante cuando alcanza). Devuelve undefined si no es una WebP: ahí se usa la original. */
export function buildSrcSet(src: string, widths: readonly number[] = IMAGE_VARIANT_WIDTHS): string | undefined {
  if (!/\.webp(\?.*)?$/i.test(src) || /-w(400|800|1400)\.webp/i.test(src)) return undefined;
  return [...widths.map((w) => `${variantUrl(src, w)} ${w}w`), `${src} 1600w`].join(", ");
}
