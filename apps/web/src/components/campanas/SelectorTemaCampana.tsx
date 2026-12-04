"use client";

import { TEMAS_CAMPANA } from "../../lib/campana";
import type { TemaCampana } from "../../lib/types";

/** Miniatura de cada tema: el fondo y los colores con que se vería la campaña en la tienda. */
const MINIATURA: Record<TemaCampana, { fondo: string; barra: string; linea: string }> = {
  ESTANDAR: { fondo: "#0a0a0f", barra: "#c9a96e", linea: "#2c2c3a" },
  NOCHE_DE_INVIERNO: { fondo: "linear-gradient(180deg,#1c2f5e,#0d1730)", barra: "#c9a96e", linea: "#2c3d68" },
  ANO_NUEVO: { fondo: "linear-gradient(180deg,#070b19,#141c3a)", barra: "#d8b866", linea: "#c9d2e6" },
  DIA_DE_LA_MADRE: { fondo: "linear-gradient(180deg,#fdf1ec,#f7dfd8)", barra: "#c75b78", linea: "#7b9a7e" },
  SAN_VALENTIN: { fondo: "linear-gradient(160deg,#2a0612,#5a0f26)", barra: "#e5b86b", linea: "#d4294f" },
  DIA_DE_LA_MUJER: { fondo: "linear-gradient(135deg,#efe6fb,#c6b0ee)", barra: "#6a3fc4", linea: "#e0b25a" },
  DIA_DEL_PADRE: { fondo: "linear-gradient(160deg,#0c2229,#14373f)", barra: "#c4783a", linea: "#f2e6d4" },
  BLACK_FRIDAY: { fondo: "radial-gradient(ellipse at 50% 0%,#1a0a2e,#05050a 70%)", barra: "#ff2fa0", linea: "#19e3ff" },
  HALLOWEEN: { fondo: "linear-gradient(180deg,#0e0716,#2a1236)", barra: "#ff8a1f", linea: "#8e5cd6" },
  CARNAVAL: { fondo: "linear-gradient(135deg,#2b1055,#7a1f7c 50%,#e8458c)", barra: "#ffd23f", linea: "#2ee6c5" },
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
