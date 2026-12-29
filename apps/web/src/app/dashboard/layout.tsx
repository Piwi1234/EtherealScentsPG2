import type { Metadata } from "next";
import { RegistrarServiceWorker } from "../../components/RegistrarServiceWorker";
import DashboardShell from "./DashboardShell";

// La app instalable (PWA) es solo para Gestión: el manifiesto, el service worker y los metadatos de iPad/iPhone se
// declaran acá y no en el layout raíz, así quien navega la web pública no ve la opción de instalar.
export const metadata: Metadata = {
  manifest: "/manifest.webmanifest",
  appleWebApp: { capable: true, title: "Ethereal Scents", statusBarStyle: "black-translucent" },
};

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <RegistrarServiceWorker />
      <DashboardShell>{children}</DashboardShell>
    </>
  );
}
