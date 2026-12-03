"use client";

import { createContext, useContext, type ReactNode } from "react";

export type EmpresaLogo = { nombre: string | null; logoUrl: string | null };

const EmpresaLogoContext = createContext<EmpresaLogo | null>(null);

/** Nombre y logo de la casa matriz, traídos en el servidor desde el layout: el navbar y el pie de página arrancan con el
 * logo ya en el HTML (y precargado) en vez de esperar a hidratar y pedirlo por useEffect, que era lo que hacía que el
 * logo apareciera con retraso. */
export function EmpresaLogoProvider({ value, children }: { value: EmpresaLogo | null; children: ReactNode }) {
  return <EmpresaLogoContext.Provider value={value}>{children}</EmpresaLogoContext.Provider>;
}

export function useEmpresaLogoInicial(): EmpresaLogo | null {
  return useContext(EmpresaLogoContext);
}
