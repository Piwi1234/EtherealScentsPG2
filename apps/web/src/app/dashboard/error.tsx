"use client";

import { useEffect } from "react";

// Límite de error del dashboard: si una página falla al cargar (API caída, deploy a medias), muestra
// un mensaje con "Reintentar" en vez de dejar la pantalla pegada en el esqueleto de carga.
export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div role="alert" style={{ maxWidth: 480, margin: "12vh auto", padding: "0 24px", textAlign: "center" }}>
      <h1 style={{ fontSize: 22, fontWeight: 600, margin: "0 0 8px" }}>No pudimos cargar esta página</h1>
      <p style={{ margin: "0 0 20px", opacity: 0.7 }}>
        Hubo un problema al conectar con el servidor. Intenta de nuevo en unos segundos.
      </p>
      <button
        type="button"
        onClick={reset}
        style={{ padding: "10px 20px", borderRadius: 8, border: "1px solid currentColor", background: "transparent", color: "inherit", cursor: "pointer", fontFamily: "inherit", fontSize: 14 }}
      >
        Reintentar
      </button>
    </div>
  );
}
