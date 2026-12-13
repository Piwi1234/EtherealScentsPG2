import { API_ORIGIN } from "../../../../lib/api";

/** Imágenes subidas antes de la migración a R2 tienen url relativo ("/uploads/..."); las nuevas ya vienen con la URL pública completa. */
export function imgSrc(url: string | null): string | null {
  if (!url) return null;
  return url.startsWith("http") ? url : `${API_ORIGIN}${url}`;
}

/** Medidas recomendadas de cada imagen del home (ver los comentarios de cada zona en la página). */
export type Medida = { w: number; h: number };

export const MEDIDAS = {
  heroPc: { w: 2400, h: 816 },
  heroMovil: { w: 1200, h: 900 },
  bannerPc: { w: 2000, h: 500 },
  bannerMovil: { w: 1000, h: 750 },
  catPrincipal: { w: 1400, h: 1180 },
  catOtra: { w: 1000, h: 560 },
  modal: { w: 1000, h: 1250 },
} satisfies Record<string, Medida>;

export function textoMedida(m: Medida): string {
  return `${m.w}×${m.h}`;
}

/** Compara la imagen real con la medida recomendada: baja resolución (menos del 90 % del ancho) o proporción distinta (se recortaría). */
export function evaluarMedida(w: number, h: number, m: Medida): { nivel: "ok" | "warn"; texto: string } {
  const real = `${w}×${h}`;
  if (w < m.w * 0.9) return { nivel: "warn", texto: `${real} · baja resolución` };
  const ratioReal = w / h;
  const ratioIdeal = m.w / m.h;
  if (Math.abs(ratioReal - ratioIdeal) / ratioIdeal > 0.12) return { nivel: "warn", texto: `${real} · otra proporción, se recorta` };
  return { nivel: "ok", texto: real };
}
