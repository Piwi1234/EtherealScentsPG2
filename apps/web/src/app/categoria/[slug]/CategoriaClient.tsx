"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { apiGet, ApiError, getPublicCombos } from "../../../lib/api";
import { cardImageUrl, displayPrice, getAttributeFilterOptions, productImageSrc, type FilterValues } from "../../../lib/catalog-display";
import { buildSrcSet } from "../../../lib/image-variants";
import { buildCategoriaProductsParams, categoriaOfreceDecants, parseCategoriaFiltersFromSearchParams, resolveSubCategorySlug } from "../../../lib/categoria-query";
import type { SortBy, PriceRange } from "../../../lib/categoria-query";
import type { Attribute, Category, CategoryAggregates, Combo, DecantItem, Page, Product } from "../../../lib/types";
import { LandingNavbar } from "../../../components/landing/LandingNavbar";
import { LandingFooter } from "../../../components/landing/LandingFooter";
import { SeoBloque } from "../../../components/landing/SeoBloque";
import { ProductCard } from "../../../components/landing/ProductCard";
import { DecantCard } from "../../../components/landing/DecantCard";
import { ComboCard } from "../../../components/landing/ComboCard";
import { FilterOptionList, type FilterOption } from "../../../components/landing/FilterOptionList";

type BrandCount = { id: string; name: string; slug: string; count: number };

// 4 tarjetas por fila x 5 filas visibles — a partir de ahí se pagina.
// Exportada — page.tsx (Server Component) la necesita igual para pedir el mismo tamaño de página en
// el primer fetch (ver su comentario).
export const CARDS_PER_PAGE = 16;
/** Cuánto vale una página pedida por adelantado (la de la otra pestaña) antes de volver a pedirla. */
const PRECARGA_VIGENCIA_MS = 60_000;
/** Mismo `sizes` que usan las tarjetas, para que la imagen que se calienta sea la misma que luego se pinta. */
const IMAGEN_TARJETA_SIZES = "(max-width: 768px) 46vw, 300px";
// Tope de valores simultáneos para un filtro "allowMultiple" (ej. Acordes) — coincide con el límite
// que valida el backend en browse.service.ts, donde el producto debe coincidir con TODOS los
// seleccionados (no con cualquiera).
const MAX_ALLOW_MULTIPLE_FILTER_VALUES = 4;

// Paginado estilo Google: números de página clickeables entre Anterior/Siguiente, ventana deslizante
// de a lo sumo PAGINATION_WINDOW páginas contiguas (sin "...", a diferencia del Google real).
const PAGINATION_WINDOW = 8;

// Duración de la animación del drawer de filtros (mobile) — igual que landing-filters-drawer-in/-out en globals.css.
const FILTERS_DRAWER_ANIMATION_MS = 250;

function getPageWindow(current: number, total: number): number[] {
  if (total <= PAGINATION_WINDOW) return Array.from({ length: total }, (_, i) => i + 1);
  let start = Math.max(1, current - Math.floor(PAGINATION_WINDOW / 2));
  const end = Math.min(total, start + PAGINATION_WINDOW - 1);
  start = Math.max(1, end - PAGINATION_WINDOW + 1);
  return Array.from({ length: end - start + 1 }, (_, i) => start + i);
}

/** page.tsx (Server Component) resuelve la categoría y el primer page de productos ANTES de mandar
 * el HTML — la primera imagen del grid es el elemento LCP de esta página (lo marcó Cloudflare, ~3s
 * de "Resource Load Delay": el navegador tardaba en siquiera empezar a pedirla porque, pidiéndose
 * recién en un useEffect de acá, tenía que esperar HTML + JS + hidratación antes de conocer su URL).
 * Esos dos datos llegan como prop y arrancan el estado ya resueltos; el resto de la página (sidebar,
 * paginación, cambiar de filtro/orden) sigue 100% en el cliente como antes — las refs de abajo son
 * para no re-pedir lo que ya vino del servidor en el primer montaje, sin dejar de pedirlo normal
 * ante un cambio real de filtro/slug después. */
const SIN_VALORES: FilterValues = { variantOptionValues: [], attributeValues: [] };

/** Pedidos de aggregates en curso: raíz y subcategoría marcada suelen ser la misma y no se piden dos veces. */
const aggregatesEnCurso = new Map<string, Promise<CategoryAggregates>>();
function pedirAggregates(categoryId: string): Promise<CategoryAggregates> {
  let p = aggregatesEnCurso.get(categoryId);
  if (!p) {
    p = apiGet<CategoryAggregates>(`/catalog/categories/${categoryId}/aggregates`).finally(() => aggregatesEnCurso.delete(categoryId));
    aggregatesEnCurso.set(categoryId, p);
  }
  return p;
}

export function CategoriaClient({
  initialCategory,
  initialNotFound,
  initialProductsPage,
  initialPageNumber,
  initialSubCategoryId,
  initialHayPestanas,
}: {
  initialCategory: Category | null;
  initialNotFound: boolean;
  initialProductsPage: Page<Product> | null;
  initialPageNumber: number;
  initialSubCategoryId: string;
  initialHayPestanas: boolean;
}) {
  const { slug } = useParams<{ slug: string }>();
  const skipInitialCategoryFetch = useRef(Boolean(initialCategory || initialNotFound));
  const skipInitialProductsFetch = useRef(Boolean(initialProductsPage));
  const ultimaConsultaProductos = useRef("");
  const paginasPrecargadas = useRef(new Map<string, { t: number; page: Page<Product> }>());
  // page.tsx ya resolvió el slug de ?subcategoria= (ver resolveSubCategorySlug) para el primer
  // montaje — nada que resolver de nuevo ahí, solo en un cambio real después.
  const skipInitialSubCategoryResolve = useRef(Boolean(initialCategory || initialNotFound));

  const [category, setCategory] = useState<Category | null>(initialCategory);
  const [categories, setCategories] = useState<Category[]>([]);
  // Sin filtro de subcategoría/atributo: de acá salen las opciones de los filtros de atributo tipo
  // MULTI_VALUE/TEXT/NUMBER/BOOLEAN (ver getAttributeFilterOptions) — los SELECT (ej. Acordes) no la
  // necesitan, sus opciones salen directo de filterableAttributes. Los conteos del sidebar
  // (subcategoría/marca/ofertas/precio) NO salen de acá — ver `aggregates`, más abajo: antes salían
  // de esta misma tanda paginada (pageSize=200, recortado a 100 por el backend) y con miles de
  // productos ni de cerca alcanzaba a cubrir todas las marcas que existen.
  const [basePage, setBasePage] = useState<FilterValues | null>(null);
  // Conteo por subcategoría (para el propio grupo "Subcategoría" del sidebar) — siempre a nivel raíz,
  // independiente de cuál esté marcada, para que se sigan viendo los conteos de las hermanas.
  const [rootSubcategoryCounts, setRootSubcategoryCounts] = useState<Record<string, number>>({});
  // Marca/ofertas/stock/precio del sidebar — a nivel raíz, o de la subcategoría marcada si hay una
  // (ver el efecto de abajo), para que la lista de marcas coincida con lo que se está mostrando.
  const [aggregates, setAggregates] = useState<CategoryAggregates | null>(null);
  // Con categoría (o subcategoría) + atributos ya aplicados server-side: es lo que se muestra.
  const [productsPage, setProductsPage] = useState<Page<Product> | null>(initialProductsPage);
  const [notFound, setNotFound] = useState(initialNotFound);
  const [error, setError] = useState("");

  const [subCategoryFilter, setSubCategoryFilter] = useState(initialSubCategoryId);
  const [discountOnly, setDiscountOnly] = useState(false);
  const [flashOnly, setFlashOnly] = useState(false);
  const [preventaOnly, setPreventaOnly] = useState(false);
  const [ofertasOr, setOfertasOr] = useState(false);
  // Filtro "Combos": en vez de productos, la lista muestra los combos de la categoría (o subcategoría) marcada.
  const [combosOnly, setCombosOnly] = useState(false);
  const [combos, setCombos] = useState<Combo[]>([]);
  const [inStockOnly, setInStockOnly] = useState(false);
  // Pestaña "Decants" (solo categorías con decants, ver `puedeDecants`): la grilla muestra los perfumes por presentaciones en ml.
  const [decantsView, setDecantsView] = useState(false);
  // Totales de cada pestaña para la categoría (o subcategoría) marcada, sin los demás filtros.
  const [viewCounts, setViewCounts] = useState<{ frascos: number; decants: number; kits: number | null } | null>(null);
  // priceRange: posición actual del slider (se ve en vivo). priceApplied: lo que realmente filtra
  // — se actualiza recién al tocar "Filtrar", como en el mock de referencia.
  const [priceRange, setPriceRange] = useState<PriceRange | null>(null);
  const [priceApplied, setPriceApplied] = useState<PriceRange | null>(null);
  const [brandFilters, setBrandFilters] = useState<string[]>([]);
  const [sortBy, setSortBy] = useState<SortBy>("relevancia");
  const [pageNumber, setPageNumber] = useState(initialPageNumber);
  const [filtersDrawerOpen, setFiltersDrawerOpen] = useState(false);
  // El drawer sigue montado un instante después de cerrarse para reproducir la animación de salida (mismo
  // mecanismo que el carrito, ver CartWidget) — FILTERS_DRAWER_ANIMATION_MS tiene que coincidir con landing-filters-drawer-in/-out.
  const [filtersDrawerRendered, setFiltersDrawerRendered] = useState(false);
  const [filtersDrawerClosing, setFiltersDrawerClosing] = useState(false);

  const [filterableAttributes, setFilterableAttributes] = useState<Attribute[]>([]);
  const [attributeFilters, setAttributeFilters] = useState<Record<string, string[]>>({});

  // Bloquea el scroll del fondo mientras el drawer de filtros (mobile) está abierto — si no, al
  // arrastrar con el dedo dentro del drawer (sobre todo si el toque empieza en el header/footer, no
  // en el área con overflow-y:auto) el touch "pasa" y scrollea la página de atrás en vez del drawer
  // (y en iOS Safari, overflow:hidden solo en el body no alcanza: sigue dejando pasar el scroll por
  // "rubber-banding"). position:fixed con el scroll actual guardado en `top` es el fix estándar para
  // iOS, y se restaura el scroll exacto al cerrar — mismo patrón que usa LandingNavbar para su menú.
  useEffect(() => {
    if (filtersDrawerOpen) {
      setFiltersDrawerRendered(true);
      setFiltersDrawerClosing(false);
      return;
    }
    if (!filtersDrawerRendered) return;
    setFiltersDrawerClosing(true);
    const timeout = setTimeout(() => {
      setFiltersDrawerRendered(false);
      setFiltersDrawerClosing(false);
    }, FILTERS_DRAWER_ANIMATION_MS);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filtersDrawerOpen]);

  useEffect(() => {
    if (!filtersDrawerRendered) return;
    const scrollY = window.scrollY;
    const body = document.body;
    body.style.position = "fixed";
    body.style.top = `-${scrollY}px`;
    body.style.left = "0";
    body.style.right = "0";
    body.style.overflow = "hidden";
    return () => {
      body.style.position = "";
      body.style.top = "";
      body.style.left = "";
      body.style.right = "";
      body.style.overflow = "";
      window.scrollTo(0, scrollY);
    };
  }, [filtersDrawerRendered]);

  // Todas las categorías (para armar el breadcrumb y las subcategorías) — la categoría cambia con la ruta.
  useEffect(() => {
    // "?descuento=true" (desplegable de ¡¡OFERTAS!! del navbar), "?subcategoria=" + "?marca="
    // (logo de marca del carrusel "Explora Nuestras Marcas" del home) arrancan sus filtros ya
    // marcados. "?attr[id]=valor1,valor2" + "?minPriceBs="/"?maxPriceBs=" (mismo formato que arma
    // toggleAttributeValue/applyPriceFilter acá abajo) los arma el buscador "¿Qué te gusta oler?"
    // del home (ver ScentFinder en home/page.tsx).
    const searchParams = new URLSearchParams(window.location.search);
    const filters = parseCategoriaFiltersFromSearchParams(searchParams);
    setDiscountOnly(filters.discountOnly);
    setFlashOnly(filters.flashOnly);
    setPreventaOnly(filters.preventaOnly);
    setOfertasOr(filters.ofertasOr);
    setCombosOnly(filters.combosOnly);
    setInStockOnly(filters.inStockOnly);
    setDecantsView(filters.decantsView);
    setPriceRange(null);
    // El slider en sí (priceRange) arranca en su rango completo de siempre apenas se resuelva
    // priceBoundsMax (ver el efecto de abajo) — esto solo precarga el filtro YA aplicado, para que
    // el fetch de productos salga filtrado desde el primer render sin esperar a que alguien mueva
    // el slider a mano.
    setPriceApplied(filters.priceApplied);
    setBrandFilters(filters.brandFilters);
    setSortBy(filters.sortBy);
    setAttributeFilters(filters.attributeFilters);
    setPageNumber(filters.page);
    setFiltersDrawerOpen(false);
    // Se resetea acá (y no solo al resolver la categoría nueva) para no mostrar de arranque los
    // filtros de la categoría anterior mientras se resuelve el slug de la URL.
    setFilterableAttributes([]);
    apiGet<Category[]>("/categories").then(setCategories).catch(() => {});

    // page.tsx ya resolvió ?subcategoria= (un slug, no un id — ver resolveSubCategorySlug) para
    // este primer montaje, vía initialSubCategoryId. Un cambio de slug real después (navegar a otra
    // categoría sin recargar la página) sí lo resuelve acá.
    if (skipInitialSubCategoryResolve.current) {
      skipInitialSubCategoryResolve.current = false;
    } else if (filters.subCategorySlug) {
      resolveSubCategorySlug(filters.subCategorySlug)
        .then((sub) => setSubCategoryFilter(sub?.id ?? ""))
        .catch(() => setSubCategoryFilter(""));
    } else {
      setSubCategoryFilter("");
    }

    // page.tsx ya resolvió la categoría de este primer montaje (ver el comentario del componente) —
    // nada que pedir de nuevo, solo falta el mismo efecto secundario de abajo (auto-marcar la
    // subcategoría si se entró directo a una). Un cambio de slug real después de este primer
    // montaje (navegar a otra categoría sin recargar la página) sí vuelve a pedirlo, como siempre.
    if (skipInitialCategoryFetch.current) {
      skipInitialCategoryFetch.current = false;
      if (initialCategory?.parentId && !filters.subCategorySlug) setSubCategoryFilter(initialCategory.id);
      return;
    }

    setNotFound(false);
    setCategory(null);
    apiGet<Category>(`/categories/slug/${slug}`)
      .then((cat) => {
        setCategory(cat);
        // Si se entra directo a una subcategoría (ej. desde el desplegable del navbar) y no vino
        // ninguna subcategoría puntual por query, esa subcategoría arranca marcada en el filtro — el
        // grid ya la mostraba igual, esto solo hace que el checkbox y sus hermanas aparezcan.
        if (cat.parentId && !filters.subCategorySlug) setSubCategoryFilter(cat.id);
      })
      .catch((e) => {
        if (e instanceof ApiError && e.status === 404) setNotFound(true);
        else setError(e instanceof Error ? e.message : String(e));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  // Separado del efecto de arriba porque necesita el id real de la categoría (recién se conoce
  // después de resolver el slug de la URL), no el slug en sí.
  // Categoría raíz "efectiva": si `category` ya es una subcategoría, sus hermanas están bajo su
  // propio padre, no bajo ella misma. De acá salen tanto la lista de subcategorías del sidebar
  // como `basePage` (para que los contadores/rango de precio/marcas cubran todas las hermanas, no
  // solo la actual).
  const effectiveRootId = category ? category.parentId ?? category.id : null;
  const parentCategory = category?.parentId ? categories.find((c) => c.id === category.parentId) ?? null : null;
  // Decants solo en categorías que los ofrecen (Perfumes, por sus subcategorías, y ellas mismas).
  const puedeDecants = categoriaOfreceDecants(category, categories);
  const vistaDecants = decantsView && puedeDecants;
  // Subcategoría con pestaña propia (Kits): tiene su pestaña y no sale entre los filtros de subcategoría.
  const kitsCategory = effectiveRootId ? (categories.find((c) => c.parentId === effectiveRootId && c.pestanaPropia) ?? null) : null;
  const enKits = Boolean(kitsCategory) && subCategoryFilter === kitsCategory!.id;
  // Las pestañas de la categoría: Decants si la categoría raíz los ofrece (aunque se esté en la ruta de Kits) y Kits si tiene.
  const raizCategory = effectiveRootId ? (categories.find((c) => c.id === effectiveRootId) ?? null) : null;
  const ofreceDecantsRaiz = raizCategory ? categoriaOfreceDecants(raizCategory, categories) : puedeDecants;
  const hayPestanas = ofreceDecantsRaiz || Boolean(kitsCategory);

  // Filtros del sidebar: los de la categoría, o los de Kits mientras se ve esa pestaña (Kits tiene sus propios atributos).
  const categoriaFiltrosId = enKits ? kitsCategory!.id : category?.id;
  useEffect(() => {
    if (!categoriaFiltrosId) return;
    apiGet<Attribute[]>(`/catalog/categories/${categoriaFiltrosId}/filters`).then(setFilterableAttributes).catch(() => {});
  }, [categoriaFiltrosId]);

  // Totales de las pestañas (cada una cuenta lo suyo, sin los demás filtros).
  useEffect(() => {
    if (!category || !hayPestanas || !effectiveRootId) {
      setViewCounts(null);
      return;
    }
    // Con Kits marcado, Frascos y Decants cuentan sobre la categoría raíz; si no, sobre la subcategoría marcada (si hay una).
    const categoryId = enKits ? effectiveRootId : subCategoryFilter || category.id;
    const base = `categoryId=${categoryId}&pageSize=1`;
    Promise.all([
      apiGet<Page<Product>>(`/catalog/products?${base}&soloFrascos=true`),
      ofreceDecantsRaiz ? apiGet<Page<DecantItem>>(`/catalog/products?${base}&onlyDecants=true`) : Promise.resolve(null),
      kitsCategory ? apiGet<Page<Product>>(`/catalog/products?categoryId=${kitsCategory.id}&pageSize=1`) : Promise.resolve(null),
    ])
      .then(([frascos, decants, kits]) => setViewCounts({ frascos: frascos.total, decants: decants?.total ?? 0, kits: kits ? kits.total : null }))
      .catch(() => setViewCounts(null));
  }, [category, hayPestanas, ofreceDecantsRaiz, kitsCategory?.id, enKits, effectiveRootId, subCategoryFilter]);

  useEffect(() => {
    if (!effectiveRootId) return;
    apiGet<FilterValues>(`/catalog/categories/${effectiveRootId}/filter-values`)
      .then(setBasePage)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    pedirAggregates(effectiveRootId)
      .then((data) => setRootSubcategoryCounts(data.subcategoryCounts))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [effectiveRootId]);

  // Marca/ofertas/stock/precio del sidebar, acotados a la subcategoría marcada cuando hay una — así
  // "Marca" solo ofrece las que realmente tienen productos ahí, no todas las de la categoría raíz.
  useEffect(() => {
    if (!effectiveRootId) return;
    const targetCategoryId = subCategoryFilter || effectiveRootId;
    pedirAggregates(targetCategoryId)
      .then(setAggregates)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [effectiveRootId, subCategoryFilter]);

  // Paginado 100% del lado del servidor — antes se traía como mucho una sola tanda de 100 productos
  // y se paginaba/ordenaba/filtraba por marca y precio en el navegador sobre esos mismos 100, así que
  // una categoría con más de 100 productos (ej. tras un import masivo) nunca mostraba el resto. Ahora
  // cada cambio de página/filtro/orden dispara un fetch nuevo con exactamente lo que hace falta.
  // Consulta de productos de una pestaña (Frascos / Decants) con los filtros de ahora.
  function armarConsulta(decants: boolean, pagina: number): string {
    return buildCategoriaProductsParams({
      categoryId: subCategoryFilter || category!.id,
      page: pagina,
      pageSize: CARDS_PER_PAGE,
      attributeFilters,
      discountOnly,
      flashOnly,
      preventaOnly,
      ofertasOr,
      inStockOnly,
      brandFilters,
      priceApplied,
      sortBy,
      onlyDecants: decants,
      soloFrascos: puedeDecants && !decants,
    }).toString();
  }

  useEffect(() => {
    if (!category) return;
    // page.tsx ya trajo exactamente este mismo page de productos para el primer montaje (mismos
    // filtros, página 1 — ver el comentario del componente); nada que repetir. Cualquier cambio real
    // después (de filtro, página u orden) sí dispara el fetch, como siempre.
    // Se compara el CONTENIDO de la consulta, no las referencias: los efectos de arriba re-setean
    // brandFilters/attributeFilters con arreglos/objetos nuevos al montar, y eso repetía el pedido de
    // la misma página que el servidor ya había traído.
    const consulta = armarConsulta(vistaDecants, pageNumber);
    if (skipInitialProductsFetch.current) {
      skipInitialProductsFetch.current = false;
      ultimaConsultaProductos.current = consulta;
      return;
    }
    if (consulta === ultimaConsultaProductos.current) return;
    ultimaConsultaProductos.current = consulta;
    // Si ya se trajo hace poco (la pestaña de al lado se pide por adelantado, ver abajo), se muestra al instante.
    const guardada = paginasPrecargadas.current.get(consulta);
    if (guardada && Date.now() - guardada.t < PRECARGA_VIGENCIA_MS) {
      setProductsPage(guardada.page);
      return;
    }
    // Si los filtros cambian antes de que llegue la respuesta, la vieja se descarta (no pisa a la nueva).
    const vigente = () => ultimaConsultaProductos.current === consulta;
    apiGet<Page<Product>>(`/catalog/products?${consulta}`)
      .then((r) => vigente() && setProductsPage(r))
      .catch((e) => vigente() && setError(e instanceof Error ? e.message : String(e)));
  }, [
    vistaDecants,
    puedeDecants,
    category,
    subCategoryFilter,
    attributeFilters,
    discountOnly,
    flashOnly,
    preventaOnly,
    ofertasOr,
    inStockOnly,
    brandFilters,
    priceApplied,
    sortBy,
    pageNumber,
  ]);

  // Al cambiar de Frascos a Decants (o al revés) había que esperar el pedido y, después, la descarga de las imágenes del otro
  // listado. Con la página ya cargada, se pide por adelantado la primera página de la pestaña de al lado (con los mismos filtros)
  // y se calientan sus primeras imágenes, para que el cambio sea inmediato.
  useEffect(() => {
    if (!category || !puedeDecants || enKits || combosOnly || !productsPage) return;
    const otraVista = !vistaDecants;
    const consulta = armarConsulta(otraVista, 1);
    const temporizador = window.setTimeout(() => {
      const guardada = paginasPrecargadas.current.get(consulta);
      if (guardada && Date.now() - guardada.t < PRECARGA_VIGENCIA_MS) return;
      apiGet<Page<Product>>(`/catalog/products?${consulta}`)
        .then((r) => {
          paginasPrecargadas.current.set(consulta, { t: Date.now(), page: r });
          for (const item of r.items.slice(0, 8)) {
            const decant = otraVista && "decant" in item ? (item as unknown as DecantItem) : null;
            const variante = decant ? (decant.variants.find((v) => v.id === decant.decant.varianteId) ?? null) : displayPrice(item).variant;
            const src = productImageSrc(cardImageUrl(item, variante));
            if (!src) continue;
            const img = new Image();
            const srcSet = buildSrcSet(src, [400, 800]);
            if (srcSet) {
              img.sizes = IMAGEN_TARJETA_SIZES;
              img.srcset = srcSet;
            }
            img.src = src;
          }
        })
        .catch(() => {});
    }, 400);
    return () => window.clearTimeout(temporizador);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productsPage, vistaDecants, puedeDecants, combosOnly]);

  // Combos de la categoría (o subcategoría) marcada: dan el contador del filtro "Combos" y la lista cuando está activo.
  useEffect(() => {
    if (!category) return;
    getPublicCombos(subCategoryFilter || category.id)
      .then(setCombos)
      .catch(() => setCombos([]));
  }, [category, subCategoryFilter]);

  // Los filtros viven solo en memoria (useState) — nunca se reflejaban en la URL del navegador. Si
  // alguien tocaba un filtro acá y después entraba al detalle de un producto, el botón "Atrás" volvía
  // a esta misma entrada de historial, pero con la URL tal cual estaba ANTES de tocar nada: sin
  // filtros. El remount volvía a leer la URL (ver el efecto de arriba) y los perdía todos. Este efecto
  // mantiene la URL sincronizada con los filtros activos (history.replaceState, no agrega historial propio)
  // para que esa vuelta atrás restaure la página tal como había quedado — incluida la página puntual
  // del paginado (?page=), así la URL siempre dice en qué página real se está parado.
  useEffect(() => {
    // `categories` (con sus slugs) también tiene que estar listo — si no, no hay cómo traducir
    // subCategoryFilter (id) al slug que va en la URL. Se re-sincroniza solo apenas llegue (está en
    // las deps de abajo), así que esto solo pospone un instante la primera escritura, nunca la pierde.
    if (!category || categories.length === 0) return;
    const params = new URLSearchParams(window.location.search);
    const setOrDelete = (key: string, value: string | null) => {
      if (value) params.set(key, value);
      else params.delete(key);
    };
    // La URL guarda el slug de la subcategoría, no su id (ver resolveSubCategorySlug) — mucho más
    // corto y legible que el uuid que tenía antes.
    const subCategorySlug = subCategoryFilter ? (categories.find((c) => c.id === subCategoryFilter)?.slug ?? "") : "";
    setOrDelete("subcategoria", subCategorySlug || null);
    // La URL guarda el slug de la marca (?marca=lattafa), no su uuid. Mientras `aggregates` (de donde sale el slug) no
    // llegó, se deja ?marca= como esté en vez de reescribirlo con ids.
    const brandSlugs = brandFilters.map((v) => brandsWithCounts.find((b) => b.id === v)?.slug ?? (brandsWithCounts.some((b) => b.slug === v) ? v : null));
    if (brandFilters.length === 0) params.delete("marca");
    else if (brandSlugs.every((s): s is string => s !== null)) params.set("marca", brandSlugs.join(","));
    setOrDelete("descuento", discountOnly ? "true" : null);
    setOrDelete("flash", flashOnly ? "true" : null);
    setOrDelete("preventa", preventaOnly ? "true" : null);
    setOrDelete("modo", ofertasOr && (discountOnly || flashOnly || preventaOnly) ? "o" : null);
    setOrDelete("combos", combosOnly ? "true" : null);
    setOrDelete("stock", inStockOnly ? "true" : null);
    // Solo se escribe si la categoría tiene decants; mientras se resuelve el padre no se borra lo que vino en la URL.
    if (!category.parentId || parentCategory) setOrDelete("vista", vistaDecants ? "decants" : null);
    setOrDelete("orden", sortBy === "recientes" ? "recientes" : null);
    setOrDelete("minPriceBs", priceApplied ? String(priceApplied[0]) : null);
    setOrDelete("maxPriceBs", priceApplied ? String(priceApplied[1]) : null);
    // Página 1 no se escribe (es el default implícito) — así la URL queda limpia salvo que
    // efectivamente se esté parado en otra página.
    setOrDelete("page", pageNumber > 1 ? String(pageNumber) : null);
    // Saca del query string los "attr[...]" existentes antes de reescribir los activos — si no, uno
    // que se desmarcó del todo (sin valores) quedaría pegado ahí para siempre.
    for (const key of Array.from(params.keys())) {
      if (/^attr\[.+\]$/.test(key)) params.delete(key);
    }
    for (const [attributeId, values] of Object.entries(attributeFilters)) {
      if (values.length > 0) params.set(`attr[${attributeId}]`, values.join(","));
    }
    const query = params.toString();
    // history.replaceState (que Next integra con su router) en vez de router.replace: este último volvía a ejecutar la página en el
    // servidor (otra tanda de pedidos a la API + ~19 KB de RSC) al cargar y en cada cambio de filtro, para nada: los datos ya los
    // pide el cliente. Y si la URL ya está igual, no se toca.
    const destino = query ? `${window.location.pathname}?${query}` : window.location.pathname;
    if (destino !== window.location.pathname + window.location.search) {
      window.history.replaceState(window.history.state, "", destino);
    }
  }, [
    category,
    categories,
    subCategoryFilter,
    brandFilters,
    aggregates,
    discountOnly,
    flashOnly,
    preventaOnly,
    ofertasOr,
    combosOnly,
    inStockOnly,
    vistaDecants,
    priceApplied,
    attributeFilters,
    sortBy,
    pageNumber,
  ]);

  // Techo del slider de precio: precio más alto entre los productos de la categoría, ya calculado
  // por el backend (ver getCategoryAggregates) sobre el total real, no sobre una muestra.
  const priceBoundsMax = aggregates?.maxPriceBs ?? 0;
  // Piso del slider: el precio más bajo de la categoría (no 0).
  const priceBoundsMin = Math.min(aggregates?.minPriceBs ?? 0, Math.max(0, priceBoundsMax - 1));

  useEffect(() => {
    if (priceBoundsMax > 0) setPriceRange([priceBoundsMin, priceBoundsMax]);
  }, [priceBoundsMin, priceBoundsMax]);

  // Cada handler de filtro vuelve a la página 1 en el mismo evento que cambia el filtro (no en un
  // efecto aparte) — así React junta los dos `setState` en un solo render y el fetch de productos
  // sale una sola vez, ya con la página correcta, en vez de una vez con la página vieja y otra con
  // la 1 apenas se re-renderiza.
  function toggleAttributeValue(attributeId: string, value: string) {
    setAttributeFilters((prev) => {
      const current = prev[attributeId] ?? [];
      const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value];
      const updated = { ...prev };
      if (next.length > 0) updated[attributeId] = next;
      else delete updated[attributeId];
      return updated;
    });
    setPageNumber(1);
  }

  function toggleBrand(brandId: string) {
    setBrandFilters((prev) => (prev.includes(brandId) ? prev.filter((v) => v !== brandId) : [...prev, brandId]));
    setPageNumber(1);
  }

  function selectSubcategory(subId: string) {
    setSubCategoryFilter((prev) => (prev === subId ? "" : subId));
    setPageNumber(1);
  }

  function toggleDiscountOnly() {
    setDiscountOnly((prev) => !prev);
    setPageNumber(1);
  }

  function toggleFlashOnly() {
    setFlashOnly((prev) => !prev);
    setPageNumber(1);
  }

  function togglePreventaOnly() {
    setPreventaOnly((prev) => !prev);
    setPageNumber(1);
  }

  function toggleCombosOnly() {
    setCombosOnly((prev) => !prev);
  }

  function selectView(decants: boolean) {
    // Desde la ruta propia de Kits (/categoria/kits) Frascos y Decants están en la categoría raíz.
    if (category?.parentId && kitsCategory && category.id === kitsCategory.id && raizCategory) {
      window.location.assign(`/categoria/${raizCategory.slug}${decants ? "?vista=decants" : ""}`);
      return;
    }
    if (enKits) setSubCategoryFilter("");
    setDecantsView(decants);
    // Los combos son otra lista: al cambiar de pestaña se sale de ellos.
    setCombosOnly(false);
    setPageNumber(1);
  }

  function toggleInStockOnly() {
    setInStockOnly((prev) => !prev);
    setPageNumber(1);
  }

  function handlePriceMinChange(value: number) {
    setPriceRange((prev) => {
      const max = prev ? prev[1] : priceBoundsMax;
      return [Math.min(value, max), max];
    });
  }

  function handlePriceMaxChange(value: number) {
    setPriceRange((prev) => {
      const min = prev ? prev[0] : priceBoundsMin;
      return [min, Math.max(value, min)];
    });
  }

  function applyPriceFilter() {
    if (priceRange) setPriceApplied(priceRange);
    setPageNumber(1);
  }

  function clearPriceFilter() {
    setPriceApplied(null);
    setPriceRange(priceBoundsMax > 0 ? [priceBoundsMin, priceBoundsMax] : null);
    setPageNumber(1);
  }

  function clearAllFilters() {
    setSubCategoryFilter("");
    setDiscountOnly(false);
    setFlashOnly(false);
    setPreventaOnly(false);
    setOfertasOr(false);
    setCombosOnly(false);
    setInStockOnly(false);
    setPriceRange(priceBoundsMax > 0 ? [priceBoundsMin, priceBoundsMax] : null);
    setPriceApplied(null);
    setBrandFilters([]);
    setAttributeFilters({});
    setPageNumber(1);
  }

  const hasActiveAttributeFilters = Object.keys(attributeFilters).length > 0;
  const hasActiveFilters =
    hasActiveAttributeFilters ||
    (subCategoryFilter !== "" && !enKits) ||
    discountOnly ||
    flashOnly ||
    preventaOnly ||
    combosOnly ||
    inStockOnly ||
    brandFilters.length > 0 ||
    priceApplied !== null;
  const activeFilterCount =
    Object.keys(attributeFilters).length +
    (subCategoryFilter && !enKits ? 1 : 0) +
    (discountOnly ? 1 : 0) +
    (flashOnly ? 1 : 0) +
    (preventaOnly ? 1 : 0) +
    (combosOnly ? 1 : 0) +
    (inStockOnly ? 1 : 0) +
    brandFilters.length +
    (priceApplied ? 1 : 0);

  const subcategories = categories.filter((c) => c.parentId === effectiveRootId && !c.pestanaPropia);

  // Estos ya vienen calculados del backend sobre el total real de la categoría (antes se armaban
  // acá mismo contando sobre `basePage.items`, una muestra chica). subcategoryCounts es siempre a
  // nivel raíz (`rootSubcategoryCounts`); el resto sigue a la subcategoría marcada (`aggregates`).
  const subcategoryCounts = rootSubcategoryCounts;
  const discountCount = aggregates?.discountCount ?? 0;
  const flashCount = aggregates?.flashCount ?? 0;
  const preventaCount = aggregates?.preventaCount ?? 0;
  const inStockCount = aggregates?.inStockCount ?? 0;
  const brandsWithCounts: BrandCount[] = aggregates?.brands ?? [];

  // ?marca= llega con slugs (o con uuids de links viejos): apenas se conocen las marcas de la categoría, los slugs se
  // pasan a id, que es lo que usa el resto de esta página (chips, casillas del filtro).
  useEffect(() => {
    if (brandsWithCounts.length === 0) return;
    setBrandFilters((prev) => {
      const mapped = prev.map((v) => brandsWithCounts.find((b) => b.slug === v)?.id ?? v);
      return mapped.some((v, i) => v !== prev[i]) ? mapped : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aggregates]);

  // Marca, precio y orden ya se resuelven en el fetch de arriba (server-side) — acá no queda nada
  // que filtrar/ordenar/paginar de nuevo: `productsPage.items` ya es exactamente la página pedida.
  const totalPages = productsPage ? Math.max(1, Math.ceil(productsPage.total / CARDS_PER_PAGE)) : 1;

  // Un chip por valor activo (no por grupo: "Acordes" con 2 valores tildados son 2 chips, cada uno
  // sacable por separado) — solo se muestran en el filtro superior de desktop, ver
  // .landing-active-filters en globals.css.
  const activeFilterChips: { key: string; label: string; onRemove: () => void }[] = [];
  if (subCategoryFilter) {
    const sub = subcategories.find((s) => s.id === subCategoryFilter);
    if (sub) activeFilterChips.push({ key: `sub-${sub.id}`, label: sub.name, onRemove: () => selectSubcategory(sub.id) });
  }
  for (const brandId of brandFilters) {
    // Mismo criterio que el chip de subcategoría de arriba: aggregates.brands (de donde sale el
    // nombre) tarda un toque en cargar — sin este guard, mientras tanto el chip mostraba el uuid
    // crudo de brandId en vez de no aparecer todavía.
    const brand = brandsWithCounts.find((b) => b.id === brandId);
    if (brand) {
      activeFilterChips.push({ key: `brand-${brandId}`, label: brand.name, onRemove: () => toggleBrand(brandId) });
    }
  }
  if (inStockOnly) activeFilterChips.push({ key: "stock", label: "En Stock", onRemove: toggleInStockOnly });
  if (discountOnly) activeFilterChips.push({ key: "discount", label: "Con Descuento", onRemove: toggleDiscountOnly });
  if (flashOnly) activeFilterChips.push({ key: "flash", label: "Por tiempo limitado", onRemove: toggleFlashOnly });
  if (preventaOnly) activeFilterChips.push({ key: "preventa", label: "Preventa", onRemove: togglePreventaOnly });
  if (combosOnly) activeFilterChips.push({ key: "combos", label: "Combos", onRemove: toggleCombosOnly });
  if (priceApplied) {
    activeFilterChips.push({
      key: "price",
      label: `Bs ${priceApplied[0]} — Bs ${priceApplied[1]}`,
      onRemove: clearPriceFilter,
    });
  }
  for (const [attributeId, values] of Object.entries(attributeFilters)) {
    const attribute = filterableAttributes.find((a) => a.id === attributeId);
    if (!attribute) continue;
    const options = getAttributeFilterOptions(attribute, basePage ?? SIN_VALORES);
    for (const value of values) {
      const option = options.find((o) => o.value === value);
      activeFilterChips.push({
        key: `attr-${attributeId}-${value}`,
        label: option?.label ?? value,
        onRemove: () => toggleAttributeValue(attributeId, value),
      });
    }
  }

  if (notFound) {
    return (
      <div className="landing-page">
        <LandingNavbar variant="dark" overlay={false} />
        <section className="landing-category-header">
          <div className="landing-container">
            <h1>Categoría no encontrada</h1>
            <p className="landing-category-lead">
              No pudimos encontrar esta categoría. <Link href="/home">Volvé al inicio</Link>.
            </p>
          </div>
        </section>
        <LandingFooter />
      </div>
    );
  }

  const hasSidebarContent =
    subcategories.length > 0 ||
    discountCount > 0 ||
    flashCount > 0 ||
    preventaCount > 0 ||
    combos.length > 0 ||
    inStockCount > 0 ||
    brandsWithCounts.length > 0 ||
    filterableAttributes.length > 0;

  const filterGroupsProps = {
    resetKey: slug,
    priceBoundsMin,
    priceBoundsMax,
    priceRange,
    priceApplied,
    onPriceMinChange: handlePriceMinChange,
    onPriceMaxChange: handlePriceMaxChange,
    onApplyPriceFilter: applyPriceFilter,
    inStockOnly,
    onToggleInStockOnly: toggleInStockOnly,
    inStockCount,
    discountOnly,
    onToggleDiscountOnly: toggleDiscountOnly,
    discountCount,
    flashOnly,
    onToggleFlashOnly: toggleFlashOnly,
    flashCount,
    preventaOnly,
    onTogglePreventaOnly: togglePreventaOnly,
    preventaCount,
    combosOnly,
    onToggleCombosOnly: toggleCombosOnly,
    combosCount: combos.length,
    // Con la pestaña Kits no se ofrece el filtro de subcategoría (Kits ya es su propia pestaña).
    subcategories: enKits ? [] : subcategories,
    subCategoryFilter,
    onSelectSubcategory: selectSubcategory,
    subcategoryCounts,
    filterableAttributes,
    attributeFilters,
    onToggleAttributeValue: toggleAttributeValue,
    baseItems: basePage ?? SIN_VALORES,
    brandsWithCounts,
    brandFilters,
    onToggleBrand: toggleBrand,
  };

  return (
    <div className="landing-page">
      <LandingNavbar variant="dark" overlay={false} />

      <div className="landing-breadcrumb-bar">
        <div className="landing-container">
          <p className="landing-breadcrumb">
            <Link href="/home">Inicio</Link>
            <span>/</span>
            {parentCategory && (
              <>
                <Link href={`/categoria/${parentCategory.slug}`}>{parentCategory.name}</Link>
                <span>/</span>
              </>
            )}
            <span className="landing-breadcrumb-current">{category?.name ?? "..."}</span>
          </p>
        </div>
      </div>

      <section className="landing-category-header">
        <div className="landing-container">
          <h1>{category?.seoTitulo || category?.name || "Cargando..."}</h1>
          <p className="landing-category-lead">
            {category?.comentario || `Descubrí nuestra selección de ${(category?.name ?? "").toLowerCase()}, con stock real y precios claros.`}
          </p>
        </div>
      </section>

      <section className="landing-section landing-section--category">
        <div className="landing-container landing-category-layout" id="category-filters-top">
          {hasSidebarContent && (
            <aside className="landing-filters-sidebar">
              <div className="landing-filters-sidebar-header">
                <p className="landing-toolbar-filter-label">Filtros</p>
                {/* Siempre ocupa su lugar (solo se oculta) para que los filtros no se corran al aparecer. */}
                <button
                  type="button"
                  className="landing-filter-clear"
                  onClick={clearAllFilters}
                  style={hasActiveFilters ? undefined : { visibility: "hidden" }}
                  tabIndex={hasActiveFilters ? 0 : -1}
                  aria-hidden={!hasActiveFilters}
                >
                  Limpiar
                </button>
              </div>
              <FilterGroups {...filterGroupsProps} />
            </aside>
          )}

          {activeFilterChips.length > 0 && (
            <div className="landing-active-filters">
              {activeFilterChips.map((chip) => (
                <span className="landing-active-filter-chip" key={chip.key}>
                  {chip.label}
                  <button
                    type="button"
                    className="landing-active-filter-chip-remove"
                    aria-label={`Quitar filtro ${chip.label}`}
                    onClick={chip.onRemove}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="landing-category-main">
            {/* Mientras llegan los conteos se reserva el lugar de las pestañas, así la grilla no baja de golpe. */}
            {initialHayPestanas && !viewCounts && (
              <div className="landing-view-tabs" aria-hidden="true" style={{ visibility: "hidden" }}>
                <button type="button" tabIndex={-1}>Frascos completos 00</button>
              </div>
            )}
            {hayPestanas && viewCounts && (
              <div className="landing-view-tabs" role="tablist" aria-label="Tipo de presentación">
                <button type="button" role="tab" aria-selected={!vistaDecants && !enKits} className={!vistaDecants && !enKits ? "is-active" : undefined} onClick={() => selectView(false)}>
                  {ofreceDecantsRaiz ? "Frascos completos" : "Todos"} <span className="landing-view-tab-count">{viewCounts.frascos}</span>
                </button>
                {ofreceDecantsRaiz && (
                  <button type="button" role="tab" aria-selected={vistaDecants && !enKits} className={vistaDecants && !enKits ? "is-active" : undefined} onClick={() => selectView(true)}>
                    Decants <span className="landing-view-tab-count">{viewCounts.decants}</span>
                  </button>
                )}
                {kitsCategory && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={enKits}
                    className={enKits ? "is-active" : undefined}
                    onClick={() => {
                      setDecantsView(false);
                      setCombosOnly(false);
                      setSubCategoryFilter(kitsCategory.id);
                      setPageNumber(1);
                    }}
                  >
                    {kitsCategory.name} {viewCounts.kits !== null && <span className="landing-view-tab-count">{viewCounts.kits}</span>}
                  </button>
                )}
              </div>
            )}
            <div className="landing-toolbar">
              {hasSidebarContent && (
                <button type="button" className="landing-filters-mobile-btn" onClick={() => setFiltersDrawerOpen(true)}>
                  Filtros{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
                </button>
              )}
              <p className="landing-toolbar-count">
                {combosOnly
                  ? `${combos.length} combo${combos.length === 1 ? "" : "s"}`
                  : productsPage
                    ? `${productsPage.total} producto${productsPage.total === 1 ? "" : "s"}`
                    : ""}
              </p>

              {!combosOnly && (
              <label className="landing-sort-control">
                <span className="landing-sort-label">Ordenar por:</span>
                <select
                  className="landing-select"
                  value={sortBy}
                  onChange={(e) => {
                    setSortBy(e.target.value as SortBy);
                    setPageNumber(1);
                  }}
                >
                  <option value="relevancia">Relevancia</option>
                  <option value="recientes">Más recientes</option>
                  <option value="precio-asc">Precio: menor a mayor</option>
                  <option value="precio-desc">Precio: mayor a menor</option>
                  <option value="nombre-asc">Nombre: A-Z</option>
                </select>
              </label>
              )}
            </div>

            {error && <p className="error-text">{error}</p>}
            {combosOnly && (
              <div className="landing-product-grid" id="product-grid">
                {combos.map((combo) => (
                  <ComboCard combo={combo} key={combo.id} />
                ))}
              </div>
            )}
            {combosOnly && combos.length === 0 && <p className="landing-empty-note">No hay combos para mostrar en esta categoría.</p>}
            {!combosOnly && !productsPage && !error && <p className="landing-empty-note">Cargando...</p>}
            {!combosOnly && productsPage && productsPage.total === 0 && (
              <p className="landing-empty-note">No hay productos para mostrar con estos filtros.</p>
            )}

            {!combosOnly && productsPage && productsPage.total > 0 && (
              <>
                <div className="landing-product-grid" id="product-grid">
                  {productsPage.items.map((product) =>
                    vistaDecants && "decant" in product ? (
                      <DecantCard item={product as DecantItem} key={product.id} />
                    ) : (
                      <ProductCard product={product} key={product.id} />
                    ),
                  )}
                </div>

                {totalPages > 1 && (
                  <div className="landing-pagination">
                    <button
                      type="button"
                      className="landing-btn landing-btn-outline-dark landing-pagination-btn"
                      aria-label="Página anterior"
                      disabled={pageNumber <= 1}
                      onClick={() => {
                        setPageNumber((p) => p - 1);
                        document.getElementById("category-filters-top")?.scrollIntoView({ behavior: "smooth", block: "start" });
                      }}
                    >
                      <span aria-hidden="true">←</span>
                      <span className="landing-pagination-btn-label">Anterior</span>
                    </button>
                    <div className="landing-pagination-numbers">
                      {getPageWindow(pageNumber, totalPages).map((p) => (
                        <button
                          key={p}
                          type="button"
                          className={`landing-pagination-number${p === pageNumber ? " landing-pagination-number--active" : ""}`}
                          disabled={p === pageNumber}
                          onClick={() => {
                            setPageNumber(p);
                            document.getElementById("category-filters-top")?.scrollIntoView({ behavior: "smooth", block: "start" });
                          }}
                        >
                          {p}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      className="landing-btn landing-btn-outline-dark landing-pagination-btn"
                      aria-label="Página siguiente"
                      disabled={pageNumber >= totalPages}
                      onClick={() => {
                        setPageNumber((p) => p + 1);
                        document.getElementById("category-filters-top")?.scrollIntoView({ behavior: "smooth", block: "start" });
                      }}
                    >
                      <span className="landing-pagination-btn-label">Siguiente</span>
                      <span aria-hidden="true">→</span>
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </section>

      {filtersDrawerRendered && (
        <div
          className={`landing-filters-drawer-overlay${filtersDrawerClosing ? " landing-filters-drawer-overlay--closing" : ""}`}
          onClick={() => setFiltersDrawerOpen(false)}
        >
          <div
            className={`landing-filters-drawer${filtersDrawerClosing ? " landing-filters-drawer--closing" : ""}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="landing-filters-drawer-header">
              <p className="landing-toolbar-filter-label">Filtros</p>
              <button
                type="button"
                className="landing-filters-drawer-close"
                aria-label="Cerrar filtros"
                onClick={() => setFiltersDrawerOpen(false)}
              >
                ×
              </button>
            </div>
            <div className="landing-filters-drawer-body">
              <FilterGroups {...filterGroupsProps} />
            </div>
            <div className="landing-filters-drawer-footer">
              {hasActiveFilters && (
                <button type="button" className="landing-btn landing-btn-outline-dark" onClick={clearAllFilters}>
                  Limpiar
                </button>
              )}
              <button type="button" className="landing-btn landing-btn-primary" onClick={() => setFiltersDrawerOpen(false)}>
                Ver {productsPage?.total ?? 0} producto{(productsPage?.total ?? 0) === 1 ? "" : "s"}
              </button>
            </div>
          </div>
        </div>
      )}

      {category && (
        <SeoBloque
          titulo={`${category.name} originales en Bolivia`}
          texto={
            category.seoTexto ||
            `En Ethereal Scents encuentras ${category.name.toLowerCase()} originales con precios en bolivianos (Bs), ofertas y stock real. Filtra por marca, subcategoría y precio para encontrar lo que buscas.`
          }
          enlacesTitulo="Explora"
          enlaces={[
            ...subcategories.map((s) => ({ href: `/categoria/${s.slug}`, label: s.name })),
            ...brandsWithCounts.slice(0, 12).map((b) => ({ href: `/marca/${b.slug}`, label: b.name })),
          ].filter((e) => e.href !== `/categoria/${category.slug}`)}
          faq={category.seoFaq}
        />
      )}

      <LandingFooter />
    </div>
  );
}

type FilterGroupsProps = {
  /** Route param de la categoría actual — se usa como `key` de los grupos con buscador propio
   * (Subcategoría/Atributos/Marca) para que su texto de búsqueda y "mostrar más" arranquen frescos
   * al navegar a otra categoría. */
  resetKey: string;
  priceBoundsMin: number;
  priceBoundsMax: number;
  priceRange: PriceRange | null;
  priceApplied: PriceRange | null;
  onPriceMinChange: (value: number) => void;
  onPriceMaxChange: (value: number) => void;
  onApplyPriceFilter: () => void;
  inStockOnly: boolean;
  onToggleInStockOnly: () => void;
  inStockCount: number;
  discountOnly: boolean;
  onToggleDiscountOnly: () => void;
  discountCount: number;
  flashOnly: boolean;
  onToggleFlashOnly: () => void;
  flashCount: number;
  preventaOnly: boolean;
  onTogglePreventaOnly: () => void;
  preventaCount: number;
  combosOnly: boolean;
  onToggleCombosOnly: () => void;
  combosCount: number;
  subcategories: Category[];
  subCategoryFilter: string;
  onSelectSubcategory: (id: string) => void;
  subcategoryCounts: Record<string, number>;
  filterableAttributes: Attribute[];
  attributeFilters: Record<string, string[]>;
  onToggleAttributeValue: (attributeId: string, value: string) => void;
  baseItems: FilterValues;
  brandsWithCounts: BrandCount[];
  brandFilters: string[];
  onToggleBrand: (id: string) => void;
};

/** Contenido de filtros compartido entre el sidebar (desktop) y el drawer (mobile). Orden: Precio,
 * Ofertas, Subcategoría, Marca, Atributos — Precio vivía aparte, como desplegable al lado de
 * "Ordenar por" en la barra de herramientas, pero ese panel flotante se salía de la pantalla en
 * mobile (ancho fijo + posición anclada al botón, que podía caer cerca del borde). Al quedar inline
 * acá, hereda el mismo scroll del sidebar/drawer y no necesita ningún cálculo de posición propio.
 * Subcategoría/Marca/Atributos están ordenados alfabéticamente (los Atributos, además, por
 * `ordenFiltro` — ver attribute.service.ts); si superan los 10 valores suman un buscador, y
 * Marca/Atributos (variant="scroll") muestran todo dentro de una caja con scroll propio en vez de
 * "Mostrar más/menos" — ver `FilterOptionList`. */
function FilterGroups({
  resetKey,
  priceBoundsMin,
  priceBoundsMax,
  priceRange,
  priceApplied,
  onPriceMinChange,
  onPriceMaxChange,
  onApplyPriceFilter,
  inStockOnly,
  onToggleInStockOnly,
  inStockCount,
  discountOnly,
  onToggleDiscountOnly,
  discountCount,
  flashOnly,
  onToggleFlashOnly,
  flashCount,
  preventaOnly,
  onTogglePreventaOnly,
  preventaCount,
  combosOnly,
  onToggleCombosOnly,
  combosCount,
  subcategories,
  subCategoryFilter,
  onSelectSubcategory,
  subcategoryCounts,
  filterableAttributes,
  attributeFilters,
  onToggleAttributeValue,
  baseItems,
  brandsWithCounts,
  brandFilters,
  onToggleBrand,
}: FilterGroupsProps) {
  return (
    <div
      className="landing-filter-groups-box"
      onMouseOver={(e) => {
        // En desktop, cada .landing-filter-group abre su desplegable por :hover o :focus-within (ver
        // la media query de 901px en globals.css). Si se tildó un checkbox con el mouse, el foco
        // queda adentro — al pasar a OTRO filtro sin que ese foco se mueva, :focus-within lo seguía
        // manteniendo abierto aunque el mouse ya esté en otro lado, superpuesto al que se está
        // hovereando ahora (el bug reportado). Al entrar a un grupo, si hay foco activo dentro de
        // OTRO grupo, se lo saca — así ese otro se cierra en vez de quedar pegado.
        const group = (e.target as HTMLElement).closest(".landing-filter-group");
        if (!group) return;
        const active = document.activeElement;
        if (active instanceof HTMLElement && active !== document.body && !group.contains(active)) {
          active.blur();
        }
      }}
    >
      {/* "Solo en stock": fuera de Ofertas y primero de todo. No usa .landing-filter-group a propósito: en
          escritorio ese grupo es un botón con desplegable, y esto es un interruptor de un solo toque. */}
      {(inStockCount > 0 || inStockOnly) && (
        <label className={`landing-stock-filter${inStockOnly ? " is-on" : ""}`}>
          <input type="checkbox" checked={inStockOnly} onChange={onToggleInStockOnly} />
          <span className="landing-stock-switch" aria-hidden="true" />
          <span className="landing-stock-text">
            <span className="landing-stock-title">Solo en stock</span>
            <span className="landing-stock-hint">Productos que puedes llevar hoy</span>
          </span>
          <span className="landing-stock-count">{inStockCount}</span>
        </label>
      )}

      {priceBoundsMax > 0 && priceRange && (
        <div className="landing-filter-group">
          <p className="landing-filter-group-title">Precio</p>
          <div className="landing-price-slider">
            <div className="landing-price-slider-track">
              <div
                className="landing-price-slider-fill"
                style={{
                  left: `${((priceRange[0] - priceBoundsMin) / (priceBoundsMax - priceBoundsMin)) * 100}%`,
                  right: `${100 - ((priceRange[1] - priceBoundsMin) / (priceBoundsMax - priceBoundsMin)) * 100}%`,
                }}
              />
            </div>
            <input
              type="range"
              className="landing-price-slider-input"
              min={priceBoundsMin}
              max={priceBoundsMax}
              value={priceRange[0]}
              onChange={(e) => onPriceMinChange(Number(e.target.value))}
              aria-label="Precio mínimo"
            />
            <input
              type="range"
              className="landing-price-slider-input"
              min={priceBoundsMin}
              max={priceBoundsMax}
              value={priceRange[1]}
              onChange={(e) => onPriceMaxChange(Number(e.target.value))}
              aria-label="Precio máximo"
            />
          </div>
          <div className="landing-price-slider-footer">
            <span className="landing-price-slider-value">
              Bs {priceRange[0]} — Bs {priceRange[1]}
            </span>
            <button
              type="button"
              className="landing-btn landing-btn-outline-dark landing-price-slider-btn"
              onClick={onApplyPriceFilter}
              disabled={priceApplied !== null && priceApplied[0] === priceRange[0] && priceApplied[1] === priceRange[1]}
            >
              Filtrar
            </button>
          </div>
        </div>
      )}

      {(discountCount > 0 ||
        discountOnly ||
        flashCount > 0 ||
        flashOnly ||
        preventaCount > 0 ||
        preventaOnly ||
        combosCount > 0 ||
        combosOnly) && (
        <div className="landing-filter-group">
          <p className="landing-filter-group-title">Ofertas</p>
          {(discountCount > 0 || discountOnly) && (
            <label className="landing-filter-checkbox">
              <input type="checkbox" checked={discountOnly} onChange={onToggleDiscountOnly} />
              <span className="landing-filter-checkbox-label">Productos con Descuento</span>
              <span className="landing-filter-count">{discountCount}</span>
            </label>
          )}
          {(flashCount > 0 || flashOnly) && (
            <label className="landing-filter-checkbox">
              <input type="checkbox" checked={flashOnly} onChange={onToggleFlashOnly} />
              <span className="landing-filter-checkbox-label landing-filter-checkbox-label--flash">
                Por tiempo limitado
                <svg viewBox="0 0 24 24">
                  <path
                    fill="#f97316"
                    d="M12.963 2.286a.75.75 0 0 0-1.071-.136 9.742 9.742 0 0 0-3.539 6.176 7.547 7.547 0 0 1-1.705-1.715.75.75 0 0 0-1.152-.082A9 9 0 1 0 15.68 4.534a7.46 7.46 0 0 1-2.717-2.248Z"
                  />
                  <path
                    fill="#fde047"
                    d="M15.75 14.25a3.75 3.75 0 1 1-7.313-1.172c.628.465 1.35.81 2.133 1a5.99 5.99 0 0 1 1.925-3.545 3.75 3.75 0 0 1 3.255 3.717Z"
                  />
                </svg>
                <svg viewBox="0 0 24 24">
                  <path
                    fill="#f97316"
                    d="M12.963 2.286a.75.75 0 0 0-1.071-.136 9.742 9.742 0 0 0-3.539 6.176 7.547 7.547 0 0 1-1.705-1.715.75.75 0 0 0-1.152-.082A9 9 0 1 0 15.68 4.534a7.46 7.46 0 0 1-2.717-2.248Z"
                  />
                  <path
                    fill="#fde047"
                    d="M15.75 14.25a3.75 3.75 0 1 1-7.313-1.172c.628.465 1.35.81 2.133 1a5.99 5.99 0 0 1 1.925-3.545 3.75 3.75 0 0 1 3.255 3.717Z"
                  />
                </svg>
              </span>
              <span className="landing-filter-count">{flashCount}</span>
            </label>
          )}
          {(preventaCount > 0 || preventaOnly) && (
            <label className="landing-filter-checkbox">
              <input type="checkbox" checked={preventaOnly} onChange={onTogglePreventaOnly} />
              <span className="landing-filter-checkbox-label">Preventa</span>
              <span className="landing-filter-count">{preventaCount}</span>
            </label>
          )}
          {(combosCount > 0 || combosOnly) && (
            <label className="landing-filter-checkbox">
              <input type="checkbox" checked={combosOnly} onChange={onToggleCombosOnly} />
              <span className="landing-filter-checkbox-label">Combos</span>
              <span className="landing-filter-count">{combosCount}</span>
            </label>
          )}
        </div>
      )}

      {subcategories.length > 0 && (
        <FilterOptionList
          key={`${resetKey}-subcategoria`}
          title="Subcategoría"
          options={subcategories.map((sub) => ({
            value: sub.id,
            label: sub.name,
            count: subcategoryCounts[sub.id] ?? 0,
          }))}
          selected={subCategoryFilter ? [subCategoryFilter] : []}
          onToggle={onSelectSubcategory}
        />
      )}

      {brandsWithCounts.length > 0 && (
        <FilterOptionList
          key={`${resetKey}-marca`}
          title="Marca"
          options={brandsWithCounts.map((brand) => ({ value: brand.id, label: brand.name, count: brand.count }))}
          selected={brandFilters}
          onToggle={onToggleBrand}
          variant="scroll"
        />
      )}

      {filterableAttributes.map((attribute) => {
        const options = getAttributeFilterOptions(attribute, baseItems);
        if (options.length === 0) return null;
        return (
          <FilterOptionList
            key={`${resetKey}-${attribute.id}`}
            title={attribute.name}
            options={options}
            selected={attributeFilters[attribute.id] ?? []}
            onToggle={(value) => onToggleAttributeValue(attribute.id, value)}
            variant="scroll"
            maxSelected={attribute.allowMultiple ? MAX_ALLOW_MULTIPLE_FILTER_VALUES : undefined}
          />
        );
      })}
    </div>
  );
}

