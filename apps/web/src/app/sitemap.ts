import type { MetadataRoute } from "next";
import { apiGet, getHistorias, getPublicCombos } from "../lib/api";
import type { Category, Combo, HistoriaResumen, Page, Product } from "../lib/types";

const SITE_ORIGIN = "https://www.etherealscents-bo.com";
const PRODUCTS_PAGE_SIZE = 100;
// Tope de seguridad — a este ritmo cubre 10 000 productos, muy por encima del catálogo real.
const MAX_PRODUCT_PAGES = 100;

async function getAllProducts(): Promise<Product[]> {
  const products: Product[] = [];
  for (let page = 1; page <= MAX_PRODUCT_PAGES; page++) {
    const result = await apiGet<Page<Product>>(`/catalog/products?page=${page}&pageSize=${PRODUCTS_PAGE_SIZE}`);
    products.push(...result.items);
    if (result.items.length < PRODUCTS_PAGE_SIZE) break;
  }
  return products;
}

/**
 * Lista las URLs públicas reales (home, marcas, categorías, productos) para que Google las
 * descubra directo, sin depender solo de los links internos. Si la API no responde, el sitemap
 * queda con las rutas estáticas nomás — no rompe el build (mismo criterio que generateMetadata en
 * layout.tsx).
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const staticEntries: MetadataRoute.Sitemap = [
    // "/" no entra: es un redirect permanente a "/home" (ver app/page.tsx), nunca sirve contenido
    // propio — listarlo acá era la señal contradictoria que hacía que Search Console reportara
    // "Google ha elegido una versión canónica diferente a la del usuario" (Google ya elegía /home
    // bien, por ser la que de verdad linkea todo el sitio — ver LandingNavbar).
    { url: `${SITE_ORIGIN}/home`, changeFrequency: "daily", priority: 1 },
    { url: `${SITE_ORIGIN}/marcas`, changeFrequency: "weekly", priority: 0.6 },
    { url: `${SITE_ORIGIN}/encuentra-tu-aroma`, changeFrequency: "weekly", priority: 0.7 },
    { url: `${SITE_ORIGIN}/combos`, changeFrequency: "weekly", priority: 0.6 },
    { url: `${SITE_ORIGIN}/decants`, changeFrequency: "weekly", priority: 0.6 },
    { url: `${SITE_ORIGIN}/historias`, changeFrequency: "weekly", priority: 0.5 },
  ];

  let categories: Category[] = [];
  let products: Product[] = [];
  try {
    [categories, products] = await Promise.all([apiGet<Category[]>("/categories"), getAllProducts()]);
  } catch {
    return staticEntries;
  }

  const categoryEntries: MetadataRoute.Sitemap = categories.map((c) => ({
    url: `${SITE_ORIGIN}/categoria/${c.slug}`,
    changeFrequency: "weekly",
    priority: c.parentId ? 0.6 : 0.7,
  }));

  const productEntries: MetadataRoute.Sitemap = products.map((p) => ({
    url: `${SITE_ORIGIN}/producto/${p.slug}`,
    changeFrequency: "weekly",
    priority: 0.8,
  }));

  // Páginas de marca (/marca/[slug]): solo las que tienen al menos un producto publicado.
  const brandSlugs = new Set(products.map((p) => p.brand?.slug).filter((s): s is string => Boolean(s)));
  const brandEntries: MetadataRoute.Sitemap = Array.from(brandSlugs).map((slug) => ({
    url: `${SITE_ORIGIN}/marca/${slug}`,
    changeFrequency: "weekly",
    priority: 0.7,
  }));

  // Combos e historias: cada uno tiene su propia página pública (/combo/[slug], /historias/[slug]).
  // Si alguna de las dos listas falla, el resto del sitemap sale igual.
  const [combos, historias] = await Promise.all([
    getPublicCombos().catch(() => [] as Combo[]),
    getHistorias().catch(() => [] as HistoriaResumen[]),
  ]);
  const comboEntries: MetadataRoute.Sitemap = combos.map((c) => ({
    url: `${SITE_ORIGIN}/combo/${c.slug}`,
    changeFrequency: "weekly",
    priority: 0.6,
  }));
  const historiaEntries: MetadataRoute.Sitemap = historias.map((h) => ({
    url: `${SITE_ORIGIN}/historias/${h.slug}`,
    changeFrequency: "monthly",
    priority: 0.5,
  }));

  return [...staticEntries, ...categoryEntries, ...brandEntries, ...productEntries, ...comboEntries, ...historiaEntries];
}
