import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { LandingFooter } from "../../../components/landing/LandingFooter";
import { LandingNavbar } from "../../../components/landing/LandingNavbar";
import { ProductCard } from "../../../components/landing/ProductCard";
import { SeoBloque } from "../../../components/landing/SeoBloque";
import { apiGet, ApiError } from "../../../lib/api";
import type { Brand, Page, Product } from "../../../lib/types";

const SITE_ORIGIN = "https://www.etherealscents-bo.com";
const PAGE_SIZE = 24;

// Los datos se guardan 60 s en la caché de Next.js (la página se sigue generando en cada visita).
const CACHE: RequestInit = { next: { revalidate: 60 } };

async function getBrand(slug: string): Promise<Brand | null> {
  try {
    return await apiGet<Brand>(`/brands/slug/${encodeURIComponent(slug)}`, CACHE);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

function pageNumber(raw: string | string[] | undefined): number {
  const n = Math.floor(Number(Array.isArray(raw) ? raw[0] : raw));
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/** Página pública de una marca: todos sus productos, con título y texto propios para que Google la muestre en búsquedas
 * como "<marca> Bolivia". Antes la marca solo existía como filtro (?marca=) dentro de una categoría. */
export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<Metadata> {
  const { slug } = await params;
  const page = pageNumber((await searchParams).page);
  const brand = await getBrand(slug).catch(() => null);
  if (!brand) return { robots: { index: false, follow: false } };
  const result = await apiGet<Page<Product>>(`/catalog/products?brandId=${encodeURIComponent(brand.slug)}&pageSize=1`, CACHE).catch(() => null);
  const canonical = `${SITE_ORIGIN}/marca/${brand.slug}${page > 1 ? `?page=${page}` : ""}`;
  return {
    title: `${brand.name} en Bolivia — Comprar originales | Ethereal Scents`,
    description: `Compra ${brand.name} originales en Bolivia: catálogo completo con precios en bolivianos, ofertas y envíos. Ethereal Scents.`,
    alternates: { canonical },
    // Una marca sin productos publicados sería una página vacía: que Google no la indexe.
    robots: result && result.total === 0 ? { index: false, follow: true } : undefined,
  };
}

export default async function MarcaPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { slug } = await params;
  const page = pageNumber((await searchParams).page);
  const brand = await getBrand(slug);
  if (!brand) notFound();

  const result = await apiGet<Page<Product>>(
    `/catalog/products?brandId=${encodeURIComponent(brand.slug)}&page=${page}&pageSize=${PAGE_SIZE}`,
    CACHE,
  ).catch(() => null);
  const products = result?.items ?? [];
  const total = result?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const base = `/marca/${brand.slug}`;

  const breadcrumbJsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Inicio", item: `${SITE_ORIGIN}/home` },
      { "@type": "ListItem", position: 2, name: "Marcas", item: `${SITE_ORIGIN}/marcas` },
      { "@type": "ListItem", position: 3, name: brand.name, item: `${SITE_ORIGIN}${base}` },
    ],
  }).replace(/</g, "\\u003c");

  const categoriaLinks = brand.categories
    .map((bc) => bc.category)
    .filter((c) => c && c.slug)
    .map((c) => ({ href: `/categoria/${c.slug}?marca=${brand.slug}`, label: `${brand.name} en ${c.name}` }));

  return (
    <div className="landing-page">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: breadcrumbJsonLd }} />
      <LandingNavbar variant="dark" overlay={false} />

      <div className="landing-breadcrumb-bar">
        <div className="landing-container">
          <p className="landing-breadcrumb">
            <Link href="/home">Inicio</Link>
            <span>/</span>
            <Link href="/marcas">Marcas</Link>
            <span>/</span>
            <span className="landing-breadcrumb-current">{brand.name}</span>
          </p>
        </div>
      </div>

      <section className="landing-category-header">
        <div className="landing-container">
          <h1>{`${brand.name} en Bolivia`}</h1>
          <p className="landing-category-lead">
            {total > 0
              ? `${total} producto${total === 1 ? "" : "s"} originales de ${brand.name}, con precios en bolivianos.`
              : `Por ahora no tenemos productos de ${brand.name} disponibles.`}
          </p>
        </div>
      </section>

      <section className="landing-section landing-section--category">
        <div className="landing-container">
          {products.length > 0 ? (
            <div className="landing-product-grid" id="product-grid">
              {products.map((product) => (
                <ProductCard product={product} key={product.id} />
              ))}
            </div>
          ) : (
            <p className="landing-section-lead">
              Mira el resto del catálogo en <Link href="/marcas">Marcas</Link>.
            </p>
          )}

          {totalPages > 1 && (
            <nav className="landing-marca-pagination" aria-label="Paginación">
              {Array.from({ length: totalPages }, (_, i) => i + 1).map((n) =>
                n === page ? (
                  <span key={n} aria-current="page">
                    {n}
                  </span>
                ) : (
                  <Link key={n} href={n === 1 ? base : `${base}?page=${n}`}>
                    {n}
                  </Link>
                ),
              )}
            </nav>
          )}
        </div>
      </section>

      <SeoBloque
        titulo={`${brand.name} originales en Bolivia`}
        texto={
          brand.seoTexto ||
          `En Ethereal Scents encuentras productos ${brand.name} originales con precios en bolivianos (Bs), ofertas y stock real. Explora el catálogo completo de ${brand.name} y elige el que más te guste.`
        }
        enlacesTitulo="Explora"
        enlaces={categoriaLinks}
      />

      <LandingFooter />
    </div>
  );
}
