"use client";

import { useEffect, useRef, useState, type ImgHTMLAttributes } from "react";
import { buildSrcSet } from "../../lib/image-variants";

type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, "srcSet" | "src"> & {
  src: string;
  /** Anchos de variante a ofrecer (por defecto 400/800/1400). Para tarjetas chicas alcanza con [400, 800]. */
  widths?: readonly number[];
};

/**
 * <img> que pide la versión reducida que corresponde al tamaño en pantalla (srcset + sizes), con carga
 * diferida. Si una variante no existe todavía (imágenes subidas antes de que la API las generara y que
 * aún no pasaron por `pnpm --filter api r2:backfill`) o falla, vuelve sola a la imagen original.
 */
export function SmartImg({ src, sizes, widths, loading = "lazy", alt = "", ...rest }: Props) {
  const [fallbackSrc, setFallbackSrc] = useState<string | null>(null);
  const ref = useRef<HTMLImageElement>(null);
  const usarFallback = fallbackSrc === src;

  // Si el error ocurrió antes de hidratar, onError ya se perdió: se detecta acá.
  useEffect(() => {
    const el = ref.current;
    if (el && el.complete && el.naturalWidth === 0) setFallbackSrc(src);
  }, [src]);

  const srcSet = usarFallback ? undefined : buildSrcSet(src, widths);
  return (
    <img
      ref={ref}
      src={src}
      srcSet={srcSet}
      sizes={srcSet ? sizes : undefined}
      loading={loading}
      decoding="async"
      alt={alt}
      onError={() => setFallbackSrc(src)}
      {...rest}
    />
  );
}
