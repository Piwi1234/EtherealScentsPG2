"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const PASOS = [
  { titulo: "Cotizá en el carrito", texto: "Agregá tus productos y armá tu cotización desde el carrito." },
  { titulo: "Confirmamos disponibilidad", texto: "Revisamos que todo lo que elegiste esté disponible." },
  { titulo: "Pagás el 50% para confirmar", texto: "Con la mitad del total queda confirmado tu pedido." },
  { titulo: "Llega a Santa Cruz", texto: "Tarda entre 8 y 10 días en llegar a Santa Cruz." },
  { titulo: "Pagás el saldo y lo enviamos", texto: "Cancelás el 50% restante y te lo enviamos a tu destino." },
];

/** Botón chico + ventana que explica cómo funcionan los pedidos (en el celular sale como hoja inferior). */
export function ComoFuncionanPedidos() {
  const [abierto, setAbierto] = useState(false);
  const cerrarRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!abierto) return;
    function tecla(e: KeyboardEvent) {
      if (e.key === "Escape") setAbierto(false);
    }
    document.addEventListener("keydown", tecla);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    cerrarRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", tecla);
      document.body.style.overflow = overflow;
    };
  }, [abierto]);

  return (
    <>
      <button type="button" className="pedidos-ayuda-btn" aria-haspopup="dialog" onClick={() => setAbierto(true)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" />
          <path d="M12 11v5M12 8h.01" />
        </svg>
        ¿Cómo funcionan los pedidos?
      </button>
      {abierto && createPortal(
        <div className="pedidos-ayuda-overlay" onClick={() => setAbierto(false)}>
          <div className="pedidos-ayuda-modal" role="dialog" aria-modal="true" aria-label="Cómo funcionan los pedidos" onClick={(e) => e.stopPropagation()}>
            <button ref={cerrarRef} type="button" className="pedidos-ayuda-cerrar" aria-label="Cerrar" onClick={() => setAbierto(false)}>
              ×
            </button>
            <p className="pedidos-ayuda-kicker">Paso a paso</p>
            <h2 className="pedidos-ayuda-titulo">¿Cómo funcionan los pedidos?</h2>
            <ol className="pedidos-ayuda-pasos">
              {PASOS.map((p, i) => (
                <li key={p.titulo}>
                  <span className="pedidos-ayuda-num">{i + 1}</span>
                  <div>
                    <strong>{p.titulo}</strong>
                    <p>{p.texto}</p>
                  </div>
                </li>
              ))}
            </ol>
            <button type="button" className="pedidos-ayuda-ok" onClick={() => setAbierto(false)}>
              Entendido
            </button>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
