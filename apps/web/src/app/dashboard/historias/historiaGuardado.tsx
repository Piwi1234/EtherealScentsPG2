"use client";

import { createContext, useCallback, useContext, useRef, useState } from "react";
import { ApiError } from "../../../lib/api";

export type EstadoGuardado = { fase: "idle" | "guardando" | "guardado" | "error"; mensaje: string };

type GuardadoCtx = {
  /** Ejecuta un guardado: marca "Guardando…", luego "Guardado" o el error (sin `alert`). Devuelve si salió bien. */
  run: (fn: () => Promise<unknown>) => Promise<boolean>;
  estado: EstadoGuardado;
};

export function mensajeDeError(e: unknown): string {
  return e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e);
}

const GuardadoContext = createContext<GuardadoCtx>({
  run: async (fn) => {
    try {
      await fn();
      return true;
    } catch (e) {
      alert(mensajeDeError(e));
      return false;
    }
  },
  estado: { fase: "idle", mensaje: "" },
});

export function useGuardado() {
  return useContext(GuardadoContext);
}

/** Estado de guardado compartido por todo el editor de una historia: cada sección guarda sola y el encabezado muestra el resultado. */
export function GuardadoProvider({ children }: { children: React.ReactNode }) {
  const [estado, setEstado] = useState<EstadoGuardado>({ fase: "idle", mensaje: "" });
  const pendientes = useRef(0);

  const run = useCallback(async (fn: () => Promise<unknown>) => {
    pendientes.current += 1;
    setEstado({ fase: "guardando", mensaje: "" });
    try {
      await fn();
      pendientes.current -= 1;
      if (pendientes.current === 0) setEstado({ fase: "guardado", mensaje: "" });
      return true;
    } catch (e) {
      pendientes.current -= 1;
      setEstado({ fase: "error", mensaje: mensajeDeError(e) });
      return false;
    }
  }, []);

  return <GuardadoContext.Provider value={{ run, estado }}>{children}</GuardadoContext.Provider>;
}

export function EstadoGuardadoLabel() {
  const { estado } = useGuardado();
  if (estado.fase === "idle") return <span className="cell-muted" style={{ fontSize: 12.5 }}>Se guarda solo al salir de cada campo</span>;
  if (estado.fase === "guardando") return <span className="cell-muted" style={{ fontSize: 12.5 }}>Guardando…</span>;
  if (estado.fase === "error") {
    return (
      <span role="alert" className="error-text" style={{ fontSize: 12.5, margin: 0 }}>
        No se pudo guardar: {estado.mensaje}
      </span>
    );
  }
  return (
    <span className="cell-muted" style={{ fontSize: 12.5, display: "inline-flex", alignItems: "center", gap: 6 }}>
      <span className="historia-ed-dot" aria-hidden="true" /> Guardado
    </span>
  );
}
