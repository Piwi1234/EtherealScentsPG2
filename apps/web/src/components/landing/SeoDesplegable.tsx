"use client";

import { useId, useState } from "react";
import type { ReactNode } from "react";

/** Fila que despliega/pliega su contenido con animación. El contenido queda siempre en el HTML (solo se
 * recorta visualmente), así que los buscadores lo siguen leyendo; cerrado, se oculta a lectores de pantalla y al teclado. */
export function SeoDesplegable({ titulo, children }: { titulo: string; children: ReactNode }) {
  const [abierto, setAbierto] = useState(false);
  const bodyId = useId();

  return (
    <div className={`landing-seo-details${abierto ? " landing-seo-details--open" : ""}`}>
      <button type="button" className="landing-seo-details-toggle" aria-expanded={abierto} aria-controls={bodyId} onClick={() => setAbierto((v) => !v)}>
        <span>{titulo}</span>
        <span className="landing-seo-details-icon" aria-hidden="true" />
      </button>
      <div className="landing-seo-details-panel" id={bodyId} inert={!abierto}>
        <div className="landing-seo-details-body">{children}</div>
      </div>
    </div>
  );
}
