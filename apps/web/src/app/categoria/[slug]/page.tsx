import type { Metadata } from "next";
import { apiGet, ApiError } from "../../../lib/api";
import { buildCategoriaProductsParams, categoriaOfreceDecants, parseCategoriaFiltersFromSearchParams, resolveSubCategorySlug } from "../../../lib/categoria-query";
import type { Category, Page, Product } from "../../../lib/types";
import { CARDS_PER_PAGE, CategoriaClient } from "./CategoriaClient";

/** Título y descripción propios de cada categoría (antes todas se llamaban «Ethereal Scents» en Google). */
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const category = await apiGet<Category>(`/categories/slug/${slug}`).catch(() => null);
  if (!category) return {};
  return {
    title: `${category.name} originales en Bolivia | Ethereal Scents`,
    description: `Compra ${category.name.toLowerCase()} originales en Ethereal Scents, Bolivia: catálogo completo con precios en bolivianos, ofertas y decants.`,
    alternates: { canonical: `https://www.etherealscents-bo.com/categoria/${category.slug}` },
  };
}

/** Server Component a propósito (ver historias/[slug]/page.tsx, el mismo patrón ya probado) — la
 * primera imagen del grid de productos es el elemento LCP de esta página (lo marcó Cloudflare: el
 * "Resource Load Delay" eran ~2.7s, porque pedirla recién en un useEffect del cliente significaba
 * esperar HTML + JS + hidratación antes de siquiera conocer su URL). Resolviendo la categoría y el
 * primer page de productos acá, con los mismos filtros que ya traiga la URL (?subcategoria=,
 * ?descuento=, ?attr[...]=, etc. — ver parseCategoriaFiltersFromSearchParams), esa URL ya está en el
 * HTML inicial. El resto de la página (sidebar, cambiar de filtro/página/orden) sigue 100% en el
 * cliente, sin tocar — ver el comentario de CategoriaClient. */
export default async function CategoriaPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const rawSearchParams = await searchParams;

  const urlSearchParams = new URLSearchParams();
  for (const [key, value] of Object.entries(rawSearchParams)) {
    if (typeof value === "string") urlSearchParams.set(key, value);
    else if (Array.isArray(value) && value.length > 0) urlSearchParams.set(key, value[0]);
  }

  const filters = parseCategoriaFiltersFromSearchParams(urlSearchParams);

  let category: Category | null = null;
  let notFound = false;
  try {
    category = await apiGet<Category>(`/categories/slug/${slug}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound = true;
  }

  let initialProductsPage: Page<Product> | null = null;
  let subCategory: Category | null = null;
  // ?vista=decants solo vale en categorías con decants (Perfumes, sus subcategorías...): si no, se ignora y sale la lista normal.
  const todasLasCategorias = category ? await apiGet<Category[]>("/categories").catch(() => [] as Category[]) : [];
  const ofreceDecantsEnServidor = category ? categoriaOfreceDecants(category, todasLasCategorias) : false;
  // ¿Esta página lleva pestañas (Frascos/Decants/Kits)? Se avisa al cliente para reservar su lugar y que la grilla no salte cuando llegan los conteos.
  const raizId = category ? (category.parentId ?? category.id) : null;
  const hayPestanasEnServidor = ofreceDecantsEnServidor || todasLasCategorias.some((c) => c.parentId === raizId && c.pestanaPropia);
  const decantsEnServidor = filters.decantsView && ofreceDecantsEnServidor;
  if (category) {
    subCategory = await resolveSubCategorySlug(filters.subCategorySlug);
    const productsParams = buildCategoriaProductsParams({
      categoryId: subCategory?.id || category.id,
      page: filters.page,
      pageSize: CARDS_PER_PAGE,
      attributeFilters: filters.attributeFilters,
      discountOnly: filters.discountOnly,
      flashOnly: filters.flashOnly,
      preventaOnly: filters.preventaOnly,
      ofertasOr: filters.ofertasOr,
      inStockOnly: filters.inStockOnly,
      onlyDecants: decantsEnServidor,
      soloFrascos: ofreceDecantsEnServidor && !decantsEnServidor,
      brandFilters: filters.brandFilters,
      priceApplied: filters.priceApplied,
      sortBy: filters.sortBy,
    });
    initialProductsPage = await apiGet<Page<Product>>(`/catalog/products?${productsParams.toString()}`).catch(() => null);
  }

  // Preguntas frecuentes de la categoría (cargadas en Gestión) como datos estructurados para Google.
  const faqJsonLd =
    category?.seoFaq && category.seoFaq.length > 0
      ? JSON.stringify({
          "@context": "https://schema.org",
          "@type": "FAQPage",
          mainEntity: category.seoFaq.map((f) => ({ "@type": "Question", name: f.pregunta, acceptedAnswer: { "@type": "Answer", text: f.respuesta } })),
        }).replace(/</g, "\\u003c")
      : null;

  return (
    <>
      {faqJsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: faqJsonLd }} />}
    <CategoriaClient
      initialCategory={category}
      initialNotFound={notFound}
      initialProductsPage={initialProductsPage}
      initialPageNumber={filters.page}
      initialHayPestanas={hayPestanasEnServidor}
      // Si `category` en sí ya es una subcategoría (se entró directo a su propia ruta, ej.
      // /categoria/arabes, sin pasar por ?subcategoria=), esa es la que arranca marcada en el
      // sidebar — mismo criterio que el efecto de slug de CategoriaClient para esto mismo.
      initialSubCategoryId={subCategory?.id ?? (category?.parentId ? category.id : "")}
    />
    </>
  );
}
