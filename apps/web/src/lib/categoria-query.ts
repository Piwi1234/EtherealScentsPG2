// Compartido entre page.tsx (Server Component, primer fetch antes de mandar el HTML — ver su
// comentario) y CategoriaClient.tsx (el resto de la interactividad: cambiar de filtro, página,
// orden). Una sola fuente de verdad para "qué filtros trae la URL" y "cómo se arma la query de
// /catalog/products a partir de esos filtros" — si se duplicara en los dos lados, en algún momento
// iban a quedar desalineados entre sí.

import { apiGet, ApiError } from "./api";
import type { Category } from "./types";

export type SortBy = "relevancia" | "recientes" | "precio-asc" | "precio-desc" | "nombre-asc";
export type PriceRange = [number, number];

export type CategoriaFiltersFromUrl = {
  // Slug de la subcategoría, no su id — ver resolveSubCategorySlug (igual que el slug de la
  // categoría raíz en la propia ruta, "?subcategoria=d3d87bc5-..." era ilegible y larguísimo).
  subCategorySlug: string;
  discountOnly: boolean;
  flashOnly: boolean;
  preventaOnly: boolean;
  /** Modo "O" (URL modo=o): las ofertas marcadas se combinan con OR en vez de AND. */
  ofertasOr: boolean;
  /** "?combos=true": en vez de productos, la lista muestra los combos de la categoría. */
  combosOnly: boolean;
  inStockOnly: boolean;
  /** "?vista=decants" (solo categorías con decants): la grilla muestra los perfumes por sus presentaciones en ml. */
  decantsView: boolean;
  priceApplied: PriceRange | null;
  brandFilters: string[];
  attributeFilters: Record<string, string[]>;
  /** "?orden=recientes" (Nuevos, del navbar): arranca ordenado por los más recientes. */
  sortBy: SortBy;
  page: number;
};

/** "?subcategoria=", "?descuento=true", "?attr[id]=valor1,valor2", etc. — mismo formato que ya
 * entendía esta página (ver ScentFinder del home, el desplegable ¡¡OFERTAS!! del navbar, y el logo
 * de marca del carrusel "Explora Nuestras Marcas"). */
export function parseCategoriaFiltersFromSearchParams(searchParams: URLSearchParams): CategoriaFiltersFromUrl {
  const attributeFilters: Record<string, string[]> = {};
  for (const [key, value] of searchParams.entries()) {
    const match = key.match(/^attr\[(.+)\]$/);
    if (match) attributeFilters[match[1]] = value.split(",").map((v) => v.trim()).filter(Boolean);
  }
  const marcaFromQuery = searchParams.get("marca");
  const minPriceFromQuery = searchParams.get("minPriceBs");
  const maxPriceFromQuery = searchParams.get("maxPriceBs");
  // Entero positivo o 1 — una página inválida en la URL (texto, 0, negativo) cae a la primera en vez
  // de romper el fetch.
  const pageFromQuery = Math.floor(Number(searchParams.get("page")));
  const page = Number.isFinite(pageFromQuery) && pageFromQuery > 0 ? pageFromQuery : 1;

  return {
    subCategorySlug: searchParams.get("subcategoria") ?? "",
    discountOnly: searchParams.get("descuento") === "true",
    flashOnly: searchParams.get("flash") === "true",
    preventaOnly: searchParams.get("preventa") === "true",
    ofertasOr: searchParams.get("modo") === "o",
    combosOnly: searchParams.get("combos") === "true",
    inStockOnly: searchParams.get("stock") === "true",
    decantsView: searchParams.get("vista") === "decants",
    priceApplied:
      minPriceFromQuery !== null || maxPriceFromQuery !== null
        ? [Number(minPriceFromQuery ?? 0), Number(maxPriceFromQuery ?? 10_000_000)]
        : null,
    brandFilters: marcaFromQuery ? marcaFromQuery.split(",").map((v) => v.trim()).filter(Boolean) : [],
    attributeFilters,
    sortBy: searchParams.get("orden") === "recientes" ? "recientes" : "relevancia",
    page,
  };
}

/** El slug de una subcategoría es único en toda la tabla Category (no solo entre hermanas, ver
 * schema.prisma) — por eso /categories/slug/:slug (pensado originalmente para la categoría raíz de
 * la propia ruta /categoria/[slug]) también sirve para resolver el de una subcategoría puesto en
 * ?subcategoria=. Devuelve null si el slug viene vacío o ya no existe (se borró/cambió la
 * subcategoría) — en vez de romper el fetch de productos con un id inválido, el filtro
 * simplemente queda sin aplicar. */
export async function resolveSubCategorySlug(slug: string): Promise<Category | null> {
  if (!slug) return null;
  try {
    return await apiGet<Category>(`/categories/slug/${slug}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

/** Arma la query de /catalog/products a partir de filtros ya resueltos (no de la URL directamente)
 * — tanto el primer fetch del server (page.tsx) como cada cambio de filtro/página/orden del cliente
 * (CategoriaClient.tsx) terminan en esta misma forma. */
export function buildCategoriaProductsParams(filters: {
  categoryId: string;
  page: number;
  pageSize: number;
  attributeFilters: Record<string, string[]>;
  discountOnly: boolean;
  flashOnly: boolean;
  preventaOnly: boolean;
  ofertasOr?: boolean;
  inStockOnly: boolean;
  brandFilters: string[];
  priceApplied: PriceRange | null;
  sortBy: SortBy;
  /** Vista de decants: el backend devuelve solo perfumes con presentaciones activas (ver findDecants). */
  onlyDecants?: boolean;
  /** Vista de frascos en categorías con decants: sin perfumes que solo existen en decants y sin las variantes en ml en la tarjeta. */
  soloFrascos?: boolean;
}): URLSearchParams {
  const params = new URLSearchParams();
  params.set("categoryId", filters.categoryId);
  params.set("page", String(filters.page));
  params.set("pageSize", String(filters.pageSize));
  for (const [attributeId, values] of Object.entries(filters.attributeFilters)) {
    if (values.length > 0) params.set(`attr[${attributeId}]`, values.join(","));
  }
  const ofertasMarcadas = [
    filters.discountOnly && "descuento",
    filters.flashOnly && "flash",
    filters.preventaOnly && "preventa",
  ].filter(Boolean) as string[];
  if (filters.ofertasOr && ofertasMarcadas.length > 1) {
    params.set("onlyAny", ofertasMarcadas.join(","));
  } else {
    if (filters.discountOnly) params.set("onlyDiscounted", "true");
    if (filters.flashOnly) params.set("onlyFlash", "true");
    if (filters.preventaOnly) params.set("onlyPreventa", "true");
  }
  if (filters.inStockOnly) params.set("onlyInStock", "true");
  if (filters.onlyDecants) params.set("onlyDecants", "true");
  if (filters.soloFrascos) params.set("soloFrascos", "true");
  if (filters.brandFilters.length > 0) params.set("brandId", filters.brandFilters.join(","));
  if (filters.priceApplied) {
    params.set("minPriceBs", String(filters.priceApplied[0]));
    params.set("maxPriceBs", String(filters.priceApplied[1]));
  }
  // "recientes" es el orden por defecto del backend (createdAt desc) — no hace falta mandar el
  // parámetro para ese. "relevancia" sí se manda: ordena por total histórico vendido, no es lo
  // mismo que el default.
  if (filters.sortBy !== "recientes") params.set("sortBy", filters.sortBy);
  return params;
}

/** ¿Esta categoría ofrece decants? El permiso (permiteDecants) puede estar en ella, en su padre o, como en Perfumes, solo en alguna de
 * sus subcategorías (Árabes, Diseñador, Nicho): la raíz las agrupa, así que también cuenta. */
export function categoriaOfreceDecants(category: Category | null, todas: Category[]): boolean {
  if (!category) return false;
  if (category.permiteDecants) return true;
  const padre = category.parentId ? todas.find((c) => c.id === category.parentId) : null;
  if (padre?.permiteDecants) return true;
  return !category.parentId && todas.some((c) => c.parentId === category.id && c.permiteDecants);
}
