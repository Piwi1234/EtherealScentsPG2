"use client";

import { useEffect, useMemo, useState } from "react";
import type { HistoriaDetalle } from "../../lib/types";
import { HistoriaCuerpo } from "../historias/[slug]/HistoriaCuerpo";
import { HistoriaRelacionadas } from "../historias/[slug]/HistoriaRelacionadas";
import { HistoriaSugerenciaSection } from "../historias/[slug]/HistoriaSugerenciaSection";

/**
 * Vista previa de una historia dentro de un iframe (Gestión → Historias → editor). No pide nada a la API: recibe la historia por
 * postMessage desde el editor (incluido lo que se está escribiendo sin guardar) y la dibuja con el mismo componente que la página
 * pública. Va en un iframe, y no en un div, para que los estilos responsive reaccionen al ancho Desktop / Móvil elegido.
 */
export default function VistaPreviaHistoriaPage() {
  const [historia, setHistoria] = useState<HistoriaDetalle | null>(null);

  useEffect(() => {
    function onMessage(e: MessageEvent) {
      if (e.origin !== window.location.origin) return;
      const data = e.data as { type?: string; historia?: HistoriaDetalle } | null;
      if (data?.type === "historia-preview" && data.historia) setHistoria(data.historia);
    }
    window.addEventListener("message", onMessage);
    window.parent.postMessage({ type: "historia-preview-listo" }, window.location.origin);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  // La sugerencia pide productos a la API cada vez que cambia su historia: se le pasa un objeto estable mientras no cambie la
  // propia sugerencia, para no repetir esos pedidos con cada letra que se escribe.
  const claveSugerencia = historia
    ? JSON.stringify([
        historia.sugerenciaTipo,
        historia.sugerenciaBrand?.id,
        historia.sugerenciaAttributeOption?.id,
        historia.sugerenciaProductos.map((sp) => [sp.productId, sp.orden]),
      ])
    : "";
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const historiaSugerencia = useMemo(() => historia, [claveSugerencia]);

  return (
    <div className="landing-page" style={{ minHeight: "100vh" }}>
      {/* El aviso de cookies y el botón del carrito del layout general no tienen sentido dentro de la vista previa. */}
      <style>{".landing-cookie-banner, .landing-cart-fab { display: none !important; }"}</style>
      {historia && <HistoriaCuerpo historia={historia} />}
      {historiaSugerencia && <HistoriaSugerenciaSection historia={historiaSugerencia} />}
      {historia && <HistoriaRelacionadas relacionadas={historia.relacionadas.map((r) => r.historiaB)} />}
    </div>
  );
}
