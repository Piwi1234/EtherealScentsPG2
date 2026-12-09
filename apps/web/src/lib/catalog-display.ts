import { API_ORIGIN } from "./api";
import type { Attribute, Brand, Product, ProductVariant } from "./types";

// Las imágenes subidas antes de la migración a R2 tienen imageUrl relativo ("/uploads/..."), servido
// por la API; las subidas desde ahí en adelante ya vienen con la URL pública completa de R2.
export function productImageSrc(imageUrl: string | null): string | null {
  if (!imageUrl) return null;
  return imageUrl.startsWith("http") ? imageUrl : `${API_ORIGIN}${imageUrl}`;
}

/** A dónde lleva el logo/nombre de una marca: la página de esa categoría raíz, con la marca ya
 * filtrada y, si está atada a una única subcategoría de esa raíz, esa subcategoría también filtrada
 * (si está en más de una, se deja sin filtro de subcategoría — el de marca ya alcanza para acotar).
 * El path usa el slug (URL corta); el filtro de subcategoría también va por slug ahora, no por id
 * (ver resolveSubCategorySlug en categoria-query.ts). */
export function brandLinkHref(rootCategory: { id: string; slug: string }, brand: Brand): string {
  const ownSubcategorySlugs = new Set(
    brand.categories.filter((bc) => bc.category.parentId === rootCategory.id).map((bc) => bc.category.slug),
  );
  const params = new URLSearchParams({ marca: brand.slug });
  if (ownSubcategorySlugs.size === 1) params.set("subcategoria", Array.from(ownSubcategorySlugs)[0]);
  return `/categoria/${rootCategory.slug}?${params.toString()}`;
}

/** Precio en Bs redondeado a entero (sin decimales) con "." como separador de miles — ej. 3240 →
 * "3.240". Usado en la tarjeta de producto pública (ver ProductCard); el resto de los lugares que
 * muestran Bs (detalle de producto, carrito, panel de gestión) siguen con su propio formato. */
export function formatPriceBs(value: number): string {
  return Math.round(value).toLocaleString("es-BO");
}

/** "discount"/"flash"/"preventa" — los 3 modos del carrusel de "Descuento y Ofertas" del home (ver
 * OffersMode en home/page.tsx). Pasado a `displayPrice`, hace que la tarjeta muestre la variante que
 * realmente calificó para esa sección, no la más barata a secas. */
export type OfferContext = "discount" | "flash" | "preventa";

/** true si ESTA variante puntual es la que hace que el producto entre en esa sección — mismo
 * criterio que hasDiscount/hasActiveFlash/isPreventa (que solo contestan si/no a nivel producto),
 * pero variante por variante. La auto-provista (isDefault) nunca tiene su propio discountBs/
 * ofertaFlashHasta sincronizado (queda congelado al crearse) — para esa, el dato real vive en el
 * producto, igual que en flashUntilFor/hasDiscount. */
export function variantMatchesContext(product: Product, variant: ProductVariant, context: OfferContext): boolean {
  if (context === "preventa") return variant.estado === "PREVENTA";
  // Una variante en Preventa con descuento también sale en "discount" (además de en su sección de Preventa). Con temporizador
  // ("flash") sigue sin contar (mismo criterio que el backend, ver onlyDiscounted/onlyFlash en browse.service.ts).
  if (context === "discount") {
    return variant.isDefault ? Number(product.discountBs) > 0 : Number(variant.discountBs) > 0;
  }
  if (variant.estado === "PREVENTA") return false;
  const until = variant.isDefault ? product.ofertaFlashHasta : variant.ofertaFlashHasta;
  return until !== null && new Date(until).getTime() > Date.now();
}

/** Una entrada por CADA variante que calificó para esta sección (no una por producto, a diferencia
 * de `displayPrice`) — así el carrusel de "Descuento y Ofertas" del home puede mostrar una tarjeta
 * por cada variante con descuento/flash/preventa, en vez de una sola por producto que esconde al
 * resto. NO_DISPONIBLE queda afuera siempre (ni para Preventa tiene sentido mostrarla). */
export function offerVariantEntries(
  products: Product[],
  context: OfferContext,
): { product: Product; variant: ProductVariant }[] {
  const entries: { product: Product; variant: ProductVariant }[] = [];
  for (const product of products) {
    for (const variant of product.variants) {
      if (variant.estado === "NO_DISPONIBLE") continue;
      if (variantMatchesContext(product, variant, context)) entries.push({ product, variant });
    }
  }
  return entries;
}

/**
 * Si el producto tiene variantes con precio propio, se muestra "Desde" el precio más bajo entre
 * ellas — devuelve también esa variante (`variant`), para poder usar su imagen propia si tiene
 * (ver `cardImageUrl`); si no hay variantes, `variant` es null.
 *
 * Si alguna variante está disponible, se elige la más barata SOLO entre las disponibles (así la
 * tarjeta no muestra el precio de algo que no se puede comprar) — recién si TODAS están marcadas no
 * disponibles (ver `isSoldOut`, que reemplaza el precio por el badge "Agotado") se cae a la más
 * barata en general, nada más para tener una variante representativa (imagen) que mostrar.
 *
 * `context`: acota el pool a solo las variantes que calificaron para esa sección (ej. las que
 * tienen descuento propio) antes de elegir la más barata entre ESAS — así la tarjeta de "Descuento y
 * Ofertas" no termina mostrando el precio de una variante sin descuento solo por ser más barata que
 * la que sí lo tiene. Si ninguna variante matchea (no debería pasar si el producto ya se filtró por
 * ese criterio), cae al pool normal sin acotar.
 */
export function displayPrice(
  product: Product,
  context?: OfferContext,
): { bs: number; usd: number; fromPrice: boolean; variant: ProductVariant | null; discountBs: number } {
  if (product.variants.length > 0) {
    // PREVENTA cuenta como disponible acá (se puede reservar): solo NO_DISPONIBLE queda afuera.
    const available = product.variants.filter((v) => v.estado !== "NO_DISPONIBLE");
    let pool = available.length > 0 ? available : product.variants;
    // Un decant (ml) no es el precio del perfume: si hay frascos, el "desde" sale de ellos.
    const frascos = pool.filter((v) => v.unidad !== "ML");
    if (frascos.length > 0) pool = frascos;
    if (context) {
      const matching = pool.filter((v) => variantMatchesContext(product, v, context));
      if (matching.length > 0) pool = matching;
    }
    const cheapest = pool.reduce((min, v) => (v.finalPriceBs < min.finalPriceBs ? v : min), pool[0]);
    return {
      bs: cheapest.finalPriceBs,
      usd: cheapest.price,
      fromPrice: pool.length > 1,
      variant: cheapest,
      discountBs: Number(cheapest.discountBs),
    };
  }
  return { bs: product.finalPriceBs, usd: product.price, fromPrice: false, variant: null, discountBs: Number(product.discountBs) };
}

/** Porcentaje de descuento (entero) de un precio final y su descuento en Bs: 0 si no hay descuento o es menor a 1%. */
export function descuentoPct(finalBs: number, discountBs: number): number {
  const lista = finalBs + discountBs;
  return discountBs > 0 && lista > 0 ? Math.round((discountBs / lista) * 100) : 0;
}

/** Precio de venta de una presentación de decant con su descuento vigente ya restado (sin descuento, o con el temporizador vencido, es el precio normal). */
export function precioFinalPresentacion(p: { precioVentaBs: string | number; descuentoBs?: string | number | null; ofertaFlashHasta?: string | null }): number {
  const descuento = Number(p.descuentoBs ?? 0);
  const vigente = descuento > 0 && !(p.ofertaFlashHasta && new Date(p.ofertaFlashHasta).getTime() <= Date.now());
  return Math.max(0, Number(p.precioVentaBs) - (vigente ? descuento : 0));
}

/** Imagen de tarjeta: la propia de la variante (más barata) si está cargada, si no la del producto. */
export function cardImageUrl(product: Product, variant: ProductVariant | null): string | null {
  return variant?.imageUrl ?? product.imageUrl;
}

/**
 * true si el producto está en oferta: descuento propio, o el de alguna de sus variantes con precio
 * propio. No mira la variante "default" auto-provista (isDefault) — su discountBs queda congelado al
 * crearse y el producto sigue siendo la fuente de verdad para catálogo simple. Misma lógica que el
 * filtro `onlyDiscounted` del backend (browse.service.ts).
 */
export function hasDiscount(product: Product): boolean {
  if (Number(product.discountBs) > 0) return true;
  return product.variants.some((v) => !v.isDefault && Number(v.discountBs) > 0);
}

/** true si el producto (o alguna de sus variantes con precio propio) tiene un temporizador de
 * Oferta Flash vigente ahora mismo — mismo criterio que el filtro `onlyFlash` del backend
 * (browse.service.ts), para poder contar/filtrar del lado del cliente sin ida y vuelta al server. */
export function hasActiveFlash(product: Product): boolean {
  const now = Date.now();
  if (product.ofertaFlashHasta && new Date(product.ofertaFlashHasta).getTime() > now) return true;
  return product.variants.some((v) => v.ofertaFlashHasta && new Date(v.ofertaFlashHasta).getTime() > now);
}

/** Instante (ISO) hasta el que corre la Oferta Flash a mostrar — de la variante puntual si tiene
 * precio propio (isDefault=false), del producto si no. A diferencia de otros lugares que usan
 * `variants.length > 1` como atajo, acá hace falta el campo real `isDefault`: un producto con
 * categoría de precio propio pero con una sola variante cargada hasta ahora también debe leer el
 * temporizador de ESA variante, no el del producto (que para ella no aplica). Mismo criterio que
 * `hasDiscount` de acá arriba. */
export function flashUntilFor(product: Product, variant: ProductVariant | null): string | null {
  return variant && !variant.isDefault ? variant.ofertaFlashHasta : product.ofertaFlashHasta;
}

/**
 * Instante (ISO) hasta el que corre la Oferta Flash a mostrar en la tarjeta de producto — a
 * diferencia de `flashUntilFor` (que sigue a UNA variante puntual, para la página de producto), acá
 * no importa cuál sea la variante que la tarjeta esté mostrando por precio: si el temporizador vigente
 * está en otra variante más cara, igual se avisa. Entre todos los temporizadores vigentes ahora mismo
 * (el del producto y el de cada variante con precio propio) se elige el que le quede MENOS tiempo.
 * Mismo criterio que `hasActiveFlash` (que solo devuelve si hay o no), pero con el valor a mostrar.
 */
export function cardFlashUntil(product: Product): string | null {
  const now = Date.now();
  const vigentes = [product.ofertaFlashHasta, ...product.variants.map((v) => v.ofertaFlashHasta)].filter(
    (iso): iso is string => iso !== null && new Date(iso).getTime() > now,
  );
  if (vigentes.length === 0) return null;
  return vigentes.reduce((soonest, iso) => (new Date(iso).getTime() < new Date(soonest).getTime() ? iso : soonest));
}

/** true si TODAS las variantes del producto están marcadas no disponibles — en ese caso la tarjeta
 * reemplaza el precio por el badge "Agotado" (y oculta el botón de agregar al carrito). PREVENTA no
 * cuenta como agotada (se puede reservar). Un producto sin variantes (no debería pasar en la
 * práctica, ver `ensureDefaultVariant`) no se considera agotado. */
export function isSoldOut(product: Product): boolean {
  return product.variants.length > 0 && product.variants.every((v) => v.estado === "NO_DISPONIBLE");
}

/** true si alguna variante del producto está en Preventa — ver EstadoVariante. Mismo criterio que
 * `hasDiscount`/`hasActiveFlash`: alcanza con una sola variante, no hace falta que sea la que se
 * esté mostrando por precio. Mismo criterio que el filtro `onlyPreventa` del backend
 * (browse.service.ts). */
/** Días que un producto recién agregado lleva la etiqueta «Nuevo» en su tarjeta. */
export const DIAS_PRODUCTO_NUEVO = 5;

/** true si el producto se creó hace menos de DIAS_PRODUCTO_NUEVO días (según su fecha de alta). */
export function isNuevo(createdAt: string | null | undefined): boolean {
  if (!createdAt) return false;
  const t = new Date(createdAt).getTime();
  if (Number.isNaN(t)) return false;
  return Date.now() - t < DIAS_PRODUCTO_NUEVO * 24 * 60 * 60 * 1000;
}

export function isPreventa(product: Product): boolean {
  return product.variants.some((v) => v.estado === "PREVENTA");
}

/** Negro o blanco según qué tan clara es la variante — así un bloque/pill relleno con un color
 * guardado (ej. un acorde, ver ScentFinder en home/page.tsx y /comparar) mantiene el texto legible
 * sin importar si ese color es claro u oscuro. Fórmula YIQ estándar (percepción de brillo), no
 * luminancia relativa WCAG completa — alcanza para este uso. */
export function getContrastTextColor(hex: string): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  const yiq = (r * 299 + g * 587 + b * 114) / 1000;
  return yiq >= 150 ? "#1a2234" : "#ffffff";
}

export type AttributeDetail = { key: string; nombre: string; valor: string; orden: number };

/**
 * Todos los atributos con valor del producto (a diferencia de `AtributosVisibles`/
 * `formatAtributosVisibles`, que solo trae los marcados mostrarEnProforma) — para la sección
 * "Detalles" de la página de producto, donde sí interesa mostrar la ficha completa. Excluye a
 * propósito los de precio propio (MULTI_VALUE no, esos sí se listan; PRICED_VARIANT no, esos ya se
 * muestran como los botones de variante).
 */
export function getAllAttributeDetails(product: Product): AttributeDetail[] {
  const porAtributo = new Map<string, AttributeDetail>();

  for (const pv of product.attributeValues) {
    const valor = pv.option
      ? pv.option.value
      : pv.valueText !== null
        ? pv.valueText
        : pv.valueNumber !== null
          ? pv.valueNumber
          : pv.valueBoolean !== null
            ? pv.valueBoolean
              ? "Sí"
              : "No"
            : "—";
    // Un atributo "select" con allowMultiple (ej. Acordes) trae una fila de attributeValues por
    // cada opción elegida — se acumulan todas en vez de quedarse con la última.
    const existing = porAtributo.get(pv.attributeId);
    if (existing) existing.valor = `${existing.valor}, ${valor}`;
    else porAtributo.set(pv.attributeId, { key: pv.attributeId, nombre: pv.attribute.name, valor, orden: pv.attribute.orden });
  }

  for (const v of product.variantOptionValues) {
    if (v.attribute.variantMode !== "MULTI_VALUE") continue;
    const existing = porAtributo.get(v.attributeId);
    if (existing) existing.valor = `${existing.valor}, ${v.value}`;
    else porAtributo.set(v.attributeId, { key: v.attributeId, nombre: v.attribute.name, valor: v.value, orden: v.attribute.orden });
  }

  return Array.from(porAtributo.values()).sort((a, b) => a.orden - b.orden);
}

export type AttributeFilterOption = { value: string; label: string; color: string | null };

/**
 * Valores posibles de un atributo filtrable, para armar sus checkboxes en el sidebar del catálogo.
 * - SELECT sin variante: la lista compartida de AttributeOption (canónica, no depende de qué haya
 *   cargado en la página actual de productos) — `value` es el optionId, como espera el backend.
 * - Cualquier otro caso filtrable (MULTI_VALUE, TEXT/NUMBER/BOOLEAN): no hay lista compartida, se
 *   derivan los valores distintos presentes entre los productos ya cargados.
 */
/** Lo mínimo de los productos que hace falta para armar las opciones de un filtro (ver `FilterValues`). */
export type FilterValues = {
  variantOptionValues: { attributeId: string; value: string }[];
  attributeValues: { attributeId: string; valueText: string | null; valueNumber: string | null; valueBoolean: boolean | null }[];
};

export function getAttributeFilterOptions(attribute: Attribute, source: FilterValues): AttributeFilterOption[] {
  if (attribute.type === "SELECT" && attribute.variantMode === "NONE") {
    // El color solo tiene sentido cuando se puede elegir más de una opción (ej. Acordes) — en un
    // atributo de una sola opción (ej. Género) no se muestra el swatch aunque haya quedado un color
    // guardado de antes (ver Gestión → Configuración → Atributos).
    return attribute.options.map((option) => ({
      value: option.id,
      label: option.value,
      color: attribute.allowMultiple ? option.color : null,
    }));
  }

  if (attribute.variantMode === "MULTI_VALUE") {
    const seen = new Map<string, AttributeFilterOption>();
    for (const ov of source.variantOptionValues) {
      if (ov.attributeId === attribute.id) seen.set(ov.value, { value: ov.value, label: ov.value, color: null });
    }
    return Array.from(seen.values()).sort((a, b) => a.label.localeCompare(b.label));
  }

  // TEXT / NUMBER / BOOLEAN sin variante.
  const seen = new Map<string, AttributeFilterOption>();
  for (const av of source.attributeValues) {
    if (av.attributeId !== attribute.id) continue;
    if (attribute.type === "BOOLEAN" && av.valueBoolean !== null) {
      const raw = String(av.valueBoolean);
      seen.set(raw, { value: raw, label: av.valueBoolean ? "Sí" : "No", color: null });
    } else if (attribute.type === "NUMBER" && av.valueNumber !== null) {
      seen.set(av.valueNumber, { value: av.valueNumber, label: av.valueNumber, color: null });
    } else if (attribute.type === "TEXT" && av.valueText) {
      seen.set(av.valueText, { value: av.valueText, label: av.valueText, color: null });
    }
  }
  return Array.from(seen.values()).sort((a, b) => a.label.localeCompare(b.label));
}
