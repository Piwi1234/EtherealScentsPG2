import type { MetadataRoute } from "next";

/** Manifiesto de la app instalable (PWA): al instalarla desde la tablet o el celular abre Gestión a pantalla completa. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/dashboard",
    name: "Ethereal Scents",
    short_name: "Ethereal",
    description: "Gestión de Ethereal Scents: proformas, stock, envíos y finanzas.",
    lang: "es-BO",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#0d1a30",
    theme_color: "#0d1a30",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
