"use client";

import { useEffect, useRef, useState } from "react";
import type { HistoriaDetalle } from "../../../lib/types";

const ANCHO = { desktop: 1100, movil: 390 } as const;
const ALTO_VISOR = 640;

/** Vista previa en vivo de la historia: un iframe con la página pública (portada + capítulos) que recibe los cambios por postMessage. */
export function HistoriaVistaPrevia({ historia }: { historia: HistoriaDetalle }) {
  const [modo, setModo] = useState<keyof typeof ANCHO>("desktop");
  const [ancho, setAncho] = useState(0);
  const caja = useRef<HTMLDivElement>(null);
  const iframe = useRef<HTMLIFrameElement>(null);
  const listo = useRef(false);

  useEffect(() => {
    const el = caja.current;
    if (!el) return;
    const medir = () => setAncho(el.clientWidth);
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  function enviar() {
    iframe.current?.contentWindow?.postMessage({ type: "historia-preview", historia }, window.location.origin);
  }

  // El iframe avisa cuando está listo; después de eso, cada cambio de la historia se le manda de nuevo.
  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.origin !== window.location.origin) return;
      if ((e.data as { type?: string } | null)?.type === "historia-preview-listo") {
        listo.current = true;
        enviar();
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historia]);

  useEffect(() => {
    if (listo.current) enviar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [historia]);

  const anchoIframe = ANCHO[modo];
  const escala = ancho > 0 ? Math.min(1, ancho / anchoIframe) : 1;

  return (
    <div className="card" style={{ padding: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>Vista previa</h2>
        <div role="group" aria-label="Tamaño de la vista previa" style={{ display: "inline-flex", border: "1px solid var(--line, #3a3e55)", borderRadius: 8, overflow: "hidden" }}>
          {(["desktop", "movil"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={modo === m}
              onClick={() => setModo(m)}
              style={{
                padding: "6px 12px",
                fontSize: 12.5,
                fontFamily: "inherit",
                border: "none",
                cursor: "pointer",
                color: modo === m ? "#13112a" : "inherit",
                background: modo === m ? "var(--color-accent, #9184d9)" : "transparent",
                fontWeight: modo === m ? 600 : 400,
              }}
            >
              {m === "desktop" ? "Desktop" : "Móvil"}
            </button>
          ))}
        </div>
      </div>

      <div ref={caja} style={{ height: ALTO_VISOR, overflow: "hidden", borderRadius: 8, background: "#efefef", position: "relative" }}>
        <iframe
          ref={iframe}
          src="/vista-previa-historia"
          title="Vista previa de la historia"
          onLoad={() => {
            listo.current = true;
            enviar();
          }}
          style={{
            width: anchoIframe,
            height: ALTO_VISOR / escala,
            border: 0,
            transform: `scale(${escala})`,
            transformOrigin: "top left",
            position: "absolute",
            left: modo === "movil" ? Math.max(0, (ancho - anchoIframe * escala) / 2) : 0,
            top: 0,
          }}
        />
      </div>
      <p className="cell-muted" style={{ fontSize: 12, margin: "10px 0 0" }}>
        Se actualiza mientras escribís, sin guardar. Muestra la portada y los bloques; la sugerencia final y las relacionadas no entran acá.
      </p>
    </div>
  );
}
