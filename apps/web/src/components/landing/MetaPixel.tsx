"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { COOKIE_CONSENT_EVENT } from "../../lib/cookie-consent";
import { iniciarMetaPixel, metaPageView } from "../../lib/meta-pixel";

/** Pixel de Meta del sitio público: se carga solo con las cookies aceptadas y cuenta cada página que se visita. */
export function MetaPixel() {
  const pathname = usePathname();
  const ultimaRuta = useRef<string | null>(null);

  useEffect(() => {
    iniciarMetaPixel();
    // Si acepta las cookies recién ahora, el Pixel arranca en ese momento.
    window.addEventListener(COOKIE_CONSENT_EVENT, iniciarMetaPixel);
    return () => window.removeEventListener(COOKIE_CONSENT_EVENT, iniciarMetaPixel);
  }, []);

  useEffect(() => {
    // La primera página ya la cuenta el PageView de iniciarMetaPixel; las siguientes se cuentan acá.
    if (ultimaRuta.current !== null && ultimaRuta.current !== pathname) metaPageView();
    ultimaRuta.current = pathname;
  }, [pathname]);

  return null;
}
