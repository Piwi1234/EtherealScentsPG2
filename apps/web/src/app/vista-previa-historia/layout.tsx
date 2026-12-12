import type { Metadata } from "next";

// Página interna: solo la usa el iframe de la vista previa de Gestión → Historias; no debe indexarse.
export const metadata: Metadata = { title: "Vista previa de historia", robots: { index: false, follow: false } };

export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
