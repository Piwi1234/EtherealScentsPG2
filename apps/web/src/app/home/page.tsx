import type { Metadata } from "next";
import { preload } from "react-dom";

export const metadata: Metadata = {
  title: "Ethereal Scents — Perfumes originales en Bolivia",
  description: "Tienda online de perfumes originales en Bolivia: árabes, de nicho y de diseñador. Decants, combos, ofertas y preventas.",
  alternates: { canonical: "https://www.etherealscents-bo.com/home" },
};

import { apiGet, getLandingImages } from "../../lib/api";
import { productImageSrc } from "../../lib/catalog-display";
import { buildSrcSet } from "../../lib/image-variants";
import type { Category, Page, Product } from "../../lib/types";
import { HomeClient } from "./HomeClient";

// Server Component a propósito (sin "use client") — trae las imágenes del Hero/Colección de la
// semana ANTES de mandar el HTML, así la URL real de la imagen del Hero (el elemento LCP del sitio,
// ver HomeClient.tsx) ya está en el HTML inicial en vez de aparecer recién después de hidratar y
// pedirla por useEffect. El resto de los datos de la página (categorías, marcas, ofertas, etc.)
// sigue armándose en el cliente como antes — solo esto importaba para el LCP.
//
// El bloque "Descuento y Ofertas" tenía el mismo problema (lo marcó Cloudflare, igual que el Hero):
// arrancaba vacío con un "Cargando..." hasta que categorías → flash/preventa → productos se
// resolvían en cadena en el cliente. Acá se resuelve de entrada el modo/categoría por default
// (Descuentos + primera categoría raíz) — ver InitialOffers en HomeClient.tsx.
//
// force-dynamic a propósito: a diferencia de /categoria/[slug] (dinámica sola, porque lee
// searchParams) o /historias/[slug] (idem, por el param dinámico), esta página no tenía NADA que le
// avisara a Next.js "esto cambia por request" — sin parámetros ni searchParams, Next.js la
// pre-renderizó UNA sola vez como página estática y la sirvió cacheada (visto en prod:
// x-nextjs-prerender:1, Cache-Control s-maxage=31536000 — un año) desde que se agregó este fetch
// server-side. Clientes/precios/ofertas/imágenes del carrusel quedaban congelados en lo que fuera
// que hubiera en ese momento, y lo que se borrara/cambiara después en gestión sencillamente no se
// reflejaba más — así se rompieron las imágenes del bloque "Producto destacado" (apuntaban a
// archivos que ya no existían). force-dynamic fuerza SSR en cada request, igual que esas otras dos.
export const dynamic = "force-dynamic";

// Los datos que arman la portada se guardan 30 s en la caché de datos de Next.js (el HTML se sigue generando en cada
// request, así que nada queda congelado como pasaba con la página estática): sin esto, cada visita esperaba a la API y
// la base de datos antes de recibir el primer byte. Un cambio en gestión se ve en la portada en menos de ~30 s.
const CACHE_SERVIDOR: RequestInit = { next: { revalidate: 30 } };

export default async function HomePage() {
  const [landingImages, categories] = await Promise.all([
    getLandingImages(CACHE_SERVIDOR).catch(() => null),
    apiGet<Category[]>("/categories", CACHE_SERVIDOR).catch(() => [] as Category[]),
  ]);

  // La imagen del Hero es el elemento más grande de la primera pantalla (LCP): se avisa en el <head> para que el
  // navegador la pida de inmediato, en paralelo al JS, con la versión reducida que corresponde al ancho de pantalla.
  // Si tiene versión mobile (<picture>), cada una se precarga solo en su rango de pantalla (1000px, igual que ImageCarousel).
  const heroImage = landingImages?.heroImages?.[0];
  const heroSrc = heroImage ? productImageSrc(heroImage.imageUrl) : null;
  if (heroImage && heroSrc) {
    const heroMobileSrc = heroImage.mobileImageUrl ? productImageSrc(heroImage.mobileImageUrl) : null;
    preload(heroSrc, {
      as: "image",
      fetchPriority: "high",
      imageSrcSet: buildSrcSet(heroSrc),
      imageSizes: "100vw",
      ...(heroMobileSrc ? { media: "(min-width: 1001px)" } : {}),
    });
    if (heroMobileSrc) preload(heroMobileSrc, { as: "image", fetchPriority: "high", media: "(max-width: 1000px)" });
  }

  const defaultCategoryId = categories.find((c) => c.parentId === null)?.id ?? null;

  let hasFlashOffers = false;
  let hasPreventaProducts = false;
  let productsPage: Page<Product> | null = null;

  if (defaultCategoryId) {
    const [flashPage, preventaPage, offersPage] = await Promise.all([
      apiGet<Page<Product>>("/catalog/products?onlyFlash=true&pageSize=1", CACHE_SERVIDOR).catch(() => null),
      apiGet<Page<Product>>("/catalog/products?onlyPreventa=true&pageSize=1", CACHE_SERVIDOR).catch(() => null),
      apiGet<Page<Product>>(
        `/catalog/products?onlyDiscounted=true&categoryId=${defaultCategoryId}&pageSize=40&sortBy=actualizados`,
        CACHE_SERVIDOR,
      ).catch(() => null),
    ]);
    hasFlashOffers = (flashPage?.total ?? 0) > 0;
    hasPreventaProducts = (preventaPage?.total ?? 0) > 0;
    productsPage = offersPage;
  }

  return (
    <HomeClient
      initialLandingImages={landingImages}
      initialOffers={categories.length > 0 ? { categories, defaultCategoryId, hasFlashOffers, hasPreventaProducts, productsPage } : null}
    />
  );
}
