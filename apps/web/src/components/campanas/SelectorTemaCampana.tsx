"use client";

import { TEMAS_CAMPANA } from "../../lib/campana";
import type { TemaCampana } from "../../lib/types";

/** Miniatura de cada tema: el fondo y los colores con que se vería la campaña en la tienda. */
const MINIATURA: Record<TemaCampana, { fondo: string; barra: string; linea: string }> = {
  ESTANDAR: { fondo: "#0a0a0f", barra: "#c9a96e", linea: "#2c2c3a" },
  NOCHE_DE_INVIERNO: { fondo: "linear-gradient(180deg,#1c2f5e,#0d1730)", barra: "#c9a96e", linea: "#2c3d68" },
};

/** Elige el tema de la campaña (cómo se ve en la tienda): tarjetas con una miniatura de cada uno. */
export function SelectorTemaCampana({ valor, onChange }: { valor: TemaCampana; onChange: (tema: TemaCampana) => void }) {
  return (
    <div className="tema-campana-grid" role="radiogroup" aria-label="Tema de la campaña">
      {TEMAS_CAMPANA.map((t) => {
        const m = MINIATURA[t.valor];
        return (
          <button key={t.valor} type="button" role="radio" aria-checked={valor === t.valor} className={`tema-campana${valor === t.valor ? " tema-campana--on" : ""}`} onClick={() => onChange(t.valor)}>
            <span className="tema-campana-mini" style={{ background: m.fondo }}>
              <i style={{ background: m.barra, width: "58%" }} />
              <i style={{ background: m.linea, width: "88%" }} />
            </span>
            <strong>{t.nombre}</strong>
            <small>{t.detalle}</small>
          </button>
        );
      })}
    </div>
  );
}
