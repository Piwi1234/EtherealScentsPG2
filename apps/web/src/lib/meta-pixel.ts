import { getCookieConsent } from "./cookie-consent";

/** ID del Pixel de Meta (es público: viaja en el HTML de cualquier sitio que lo use). */
export const META_PIXEL_ID = "1636915698180439";

type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...args: unknown[]) => void; queue?: unknown[]; loaded?: boolean; version?: string; push?: unknown };
declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
  }
}

let iniciado = false;
// Eventos que se piden antes de que el Pixel esté cargado (ej. ViewContent de una ficha que se abre con el consentimiento ya dado).
let pendientes: { evento: string; datos?: Record<string, unknown> }[] = [];

/** Carga el Pixel — solo si la persona aceptó las cookies. Se puede llamar varias veces: carga una sola vez. */
export function iniciarMetaPixel(): void {
  if (typeof window === "undefined" || iniciado || getCookieConsent() !== "accepted") return;
  iniciado = true;
  // Fragmento oficial de Meta (con el ID de arriba), sin el <noscript>: sin JavaScript no hay consentimiento posible.
  if (!window.fbq) {
    const n = function (...args: unknown[]) {
      if (n.callMethod) n.callMethod(...args);
      else (n.queue as unknown[]).push(args);
    } as Fbq;
    window.fbq = n;
    if (!window._fbq) window._fbq = n;
    n.push = n;
    n.loaded = true;
    n.version = "2.0";
    n.queue = [];
    const script = document.createElement("script");
    script.async = true;
    script.src = "https://connect.facebook.net/en_US/fbevents.js";
    document.head.appendChild(script);
  }
  window.fbq!("init", META_PIXEL_ID);
  window.fbq!("track", "PageView");
  for (const p of pendientes) window.fbq!("track", p.evento, p.datos);
  pendientes = [];
}

/** Un cambio de página dentro del sitio (navegación del lado del cliente). */
export function metaPageView(): void {
  if (iniciado) window.fbq?.("track", "PageView");
}

/** Manda un evento estándar de Meta (ViewContent, AddToCart, Contact...). Sin consentimiento, no hace nada. */
export function trackMeta(evento: string, datos?: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  if (iniciado && window.fbq) {
    window.fbq("track", evento, datos);
    return;
  }
  if (getCookieConsent() === "rejected") return;
  if (pendientes.length < 20) pendientes.push({ evento, datos });
}
