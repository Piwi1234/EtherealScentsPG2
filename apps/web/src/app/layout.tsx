import type { Metadata, Viewport } from "next";
import { Inter, Manrope, Playfair_Display } from "next/font/google";
import "./globals.css";
import { preload } from "react-dom";
import { RegistrarServiceWorker } from "../components/RegistrarServiceWorker";
import { CartRoot } from "../components/landing/CartRoot";
import { EmpresaLogoProvider } from "../components/landing/EmpresaLogoContext";
import { getCasaMatrizLogo } from "../lib/api";
import { productImageSrc } from "../lib/catalog-display";
import { buildSrcSet } from "../lib/image-variants";

// Inter: tipografía del Dashboard interno (.nocturne-theme) — declarada por nombre en globals.css
// pero nunca cargada de verdad hasta ahora (sin esto, el navegador caía al fallback system-ui).
//
// Manrope: tipografía del sitio público (.landing-page), texto y títulos por igual — misma familia
// para todo, como Clarkson (la tipografía propia de squarespace.com, no reutilizable por licencia:
// autoalojada en su CDN y exclusiva de Squarespace). Manrope es la alternativa libre (Google Fonts)
// con la estética más parecida: sans geométrica minimalista, con un peso liviano (300) para títulos
// grandes tipo display, igual que el .text--display de Clarkson.
// Fuentes variables (sin lista de pesos): un solo archivo por familia y estilo en vez de uno por peso. Inter solo se usa en Gestión,
// así que no se precarga en el sitio público.
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", preload: false });
const manrope = Manrope({ subsets: ["latin"], variable: "--font-manrope" });
// Serif elegante — título de "Encuentra tu aroma ideal" (ScentFinder, home) y toda la tipografía de
// "Historias" (título/nombre/epígrafe, estilo revista). El resto del sitio sigue con Manrope (ver
// más arriba). Antes solo se cargaba el corte itálico 600 (pensado nomás para ScentFinder) — como
// una familia con un solo corte se usa para CUALQUIER peso/estilo que se le pida (el navegador no
// tiene otra opción), el título de Historia (normal, no itálico) terminaba mostrándose inclinado
// igual; con los 4 cortes de abajo cada uso cae en el corte que realmente le corresponde.
const playfairDisplay = Playfair_Display({
  subsets: ["latin"],
  style: ["normal", "italic"],
  variable: "--font-playfair-display",
});

export const SITE_TITLE = "Ethereal Scents";
const SITE_DESCRIPTION = "Tienda online de perfumes originales en Bolivia: árabes, de nicho y de diseñador.";
export const SITE_ORIGIN = "https://www.etherealscents-bo.com";

export const viewport: Viewport = { themeColor: "#0d1a30" };

export async function generateMetadata(): Promise<Metadata> {
  // Ícono de pestaña y vista previa al compartir el enlace (WhatsApp, redes): el logo "E" sobre el navy del sitio. Los
  // íconos salen de los archivos app/icon.png, app/apple-icon.png y app/favicon.ico; la imagen de vista previa es
  // og-default.png (1200x630, fondo navy sólido: los PNG transparentes se componen sobre blanco y el logo se perdería).
  const ogImageUrl = `${SITE_ORIGIN}/og-default.png`;

  return {
    metadataBase: new URL(SITE_ORIGIN),
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    // En iPad/iPhone, al agregarla a la pantalla de inicio abre a pantalla completa con este nombre.
    appleWebApp: { capable: true, title: SITE_TITLE, statusBarStyle: "black-translucent" },
    openGraph: {
      title: SITE_TITLE,
      description: SITE_DESCRIPTION,
      siteName: SITE_TITLE,
      locale: "es_BO",
      type: "website",
      url: SITE_ORIGIN,
      images: [{ url: ogImageUrl, width: 1200, height: 630 }],
    },
    // Verificación del dominio en Meta Business (Seguridad de la marca → Dominios).
    other: { "facebook-domain-verification": "ecinkwfwllu1wglii0xmubi8775aei" },
    twitter: {
      card: "summary_large_image",
      title: SITE_TITLE,
      description: SITE_DESCRIPTION,
      images: [ogImageUrl],
    },
  };
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Logo del navbar/pie: se trae acá (cacheado 5 min) y se precarga, para que salga con el primer HTML sin retraso.
  const empresa = await getCasaMatrizLogo({ next: { revalidate: 300 } }).catch(() => null);
  const logoSrc = productImageSrc(empresa?.logoUrl ?? null);
  // Precarga con la versión reducida (si el logo es WebP) y sin prioridad alta: el logo es chico y no es lo que más cuenta en la primera pantalla (el hero).
  if (logoSrc) preload(logoSrc, { as: "image", imageSrcSet: buildSrcSet(logoSrc, [400]), imageSizes: "154px" });

  return (
    <html lang="es-BO" className={`${inter.variable} ${manrope.variable} ${playfairDisplay.variable}`}>
      <body>
        {/* Le dice a Google cómo se llama el sitio y cuál es su organización (nombre en el resultado, logo). */}
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: JSON.stringify([
              { "@context": "https://schema.org", "@type": "WebSite", name: SITE_TITLE, alternateName: "Ethereal Scents Bolivia", url: SITE_ORIGIN },
              { "@context": "https://schema.org", "@type": "Organization", name: SITE_TITLE, url: SITE_ORIGIN, logo: `${SITE_ORIGIN}/icon.png`, areaServed: { "@type": "Country", name: "Bolivia" } },
            ]),
          }}
        />
        <RegistrarServiceWorker />
        <EmpresaLogoProvider value={empresa}>
          <CartRoot>{children}</CartRoot>
        </EmpresaLogoProvider>
      </body>
    </html>
  );
}
