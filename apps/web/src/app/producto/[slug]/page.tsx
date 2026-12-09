import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { apiGet, ApiError } from "../../../lib/api";
import { displayPrice, formatPriceBs, productImageSrc } from "../../../lib/catalog-display";
import type { Category, Page, Product } from "../../../lib/types";
import { SITE_ORIGIN, SITE_TITLE } from "../../layout";
import { ProductoDetailClient } from "./ProductoDetailClient";

async function getProductBySlug(slug: string): Promise<Product | null> {
  try {
    return await apiGet<Product>(`/catalog/products/slug/${slug}`);
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) return null;
    throw e;
  }
}

// Antes compartía el título/descripción/imagen genéricos del layout raíz — compartir el link de un
// producto puntual por WhatsApp mostraba siempre "Ethereal Scents" + el logo, nunca ese producto.
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const product = await getProductBySlug(slug);
  if (!product) return {};

  const title = `${product.name}${product.brand ? ` ${product.brand.name}` : ""} — Comprar en Bolivia | ${SITE_TITLE}`;
  const { bs, fromPrice } = displayPrice(product);
  const description = `Comprá ${product.name}${product.brand ? ` de ${product.brand.name}` : ""} original en Bolivia: ${fromPrice ? "desde " : ""}Bs ${formatPriceBs(bs)}${product.hasStock ? " (en stock)" : ""}. ${SITE_TITLE}.`;
  // Sin foto propia, cae al logo genérico en vez de no mandar ninguna imagen (WhatsApp prefiere
  // mostrar algo, aunque sea el logo, a no mostrar preview).
  const image = productImageSrc(product.imageUrl) ?? `${SITE_ORIGIN}/og-default.png`;

  return {
    title,
    description,
    // Una sola URL por producto: los links con ?v=... (variante) o ?variante=... apuntan a la misma página para Google.
    alternates: { canonical: `${SITE_ORIGIN}/producto/${product.slug}` },
    openGraph: {
      title,
      description,
      siteName: SITE_TITLE,
      locale: "es_BO",
      type: "website",
      url: `${SITE_ORIGIN}/producto/${product.slug}`,
      images: [{ url: image }],
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      images: [image],
    },
  };
}

/**
 * Server Component a propósito (antes era "use client" con fetch en useEffect): así el producto
 * devuelve un 404 real cuando no existe (notFound(), en vez de una página 200 vacía — lo que
 * Search Console reporta como "Rastreada: actualmente sin indexar"), y el contenido del producto
 * queda en el HTML inicial para que Google lo vea sin tener que ejecutar el JS. El selector de
 * variante/carrito sigue siendo interactivo — ver ProductoDetailClient.
 */
export default async function ProductoPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ v?: string; variante?: string }>;
}) {
  const { slug } = await params;
  // `v` = código corto de la variante (link actual); `variante` = id completo, de los links viejos ya compartidos.
  const { v, variante } = await searchParams;

  const product = await getProductBySlug(slug);
  if (!product) notFound();

  // Viene de una tarjeta de "Descuento y Ofertas" del home (ver ProductCard) — esa variante puntual
  // es la que calificó para esa sección (descuento/flash/preventa activo), no necesariamente la más
  // barata que el selector de abajo elegiría por default. Se valida contra las variantes reales del
  // producto antes de usarla, para no confiar a ciegas en un query param armado a mano.
  const initialVariantId =
    product.variants.find((x) => (v && x.variantCode.toUpperCase() === v.toUpperCase()) || (variante && x.id === variante))?.id ?? null;

  const categories = await apiGet<Category[]>("/categories").catch(() => [] as Category[]);

  // "También te puede gustar": los últimos 4 productos agregados de la misma marca, sin contar este.
  // Se pide uno de más (pageSize 5) para poder descartar el actual y aun así completar 4.
  const relatedProducts = product.brand
    ? await apiGet<Page<Product>>(`/catalog/products?brandId=${product.brand.id}&pageSize=5`)
        .then((page) => page.items.filter((p) => p.id !== product.id).slice(0, 4))
        .catch(() => [] as Product[])
    : [];

  // Datos estructurados (schema.org/Product): permiten a Google mostrar precio y disponibilidad en el resultado de búsqueda.
  const { bs } = displayPrice(product);
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: product.name,
    sku: product.productCode,
    url: `${SITE_ORIGIN}/producto/${product.slug}`,
    ...(productImageSrc(product.imageUrl) ? { image: [productImageSrc(product.imageUrl)] } : {}),
    ...(product.brand ? { brand: { "@type": "Brand", name: product.brand.name } } : {}),
    category: product.category?.name,
    offers: {
      "@type": "Offer",
      url: `${SITE_ORIGIN}/producto/${product.slug}`,
      priceCurrency: "BOB",
      price: bs,
      availability: product.hasStock ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
      itemCondition: "https://schema.org/NewCondition",
      seller: { "@type": "Organization", name: SITE_TITLE },
    },
  };

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />
      <ProductoDetailClient
        product={product}
        categories={categories}
        relatedProducts={relatedProducts}
        initialVariantId={initialVariantId}
      />
    </>
  );
}
