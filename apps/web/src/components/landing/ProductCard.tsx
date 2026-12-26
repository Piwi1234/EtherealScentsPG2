"use client";

import { SmartImg } from "./SmartImg";
import type { MouseEvent } from "react";
import Link from "next/link";
import { useCart } from "../../lib/cart-context";
import {
  cardFlashUntil,
  cardImageUrl,
  descuentoPct,
  displayPrice,
  flashUntilFor,
  formatPriceBs,
  getContrastTextColor,
  hasDiscount,
  isNuevo,
  isPreventa,
  isSoldOut,
  productImageSrc,
  type OfferContext,
} from "../../lib/catalog-display";
import type { Product, ProductVariant } from "../../lib/types";
import { formatAtributosTarjeta, formatCartAtributos } from "../proformas/AtributosVisibles";
import { FlashCountdown } from "./FlashCountdown";

/** Reemplaza el cuadrado con degradé + inicial de antes — un frasco genérico en línea, discreto,
 * para cuando el producto todavía no tiene foto cargada (muy común recién importado). */
function ProductPlaceholderBottle() {
  return (
    <svg className="landing-product-image-placeholder-icon" viewBox="0 0 80 100" fill="none" xmlns="http://www.w3.org/2000/svg">
      <rect x="32" y="2" width="16" height="13" rx="2.5" fill="#eef0f5" stroke="#aab2c2" strokeWidth="2" />
      <rect x="35" y="14" width="10" height="9" fill="#eef0f5" stroke="#aab2c2" strokeWidth="2" />
      <rect x="13" y="21" width="54" height="76" rx="18" fill="#eef0f5" stroke="#aab2c2" strokeWidth="2" />
    </svg>
  );
}

// Tarjeta de producto compartida por home (ofertas + colección de la semana), /categoria y /buscar —
// antes cada página inlineaba esta misma marcación por separado; se unificó acá al agregarle el botón
// de "agregar al carrito", para no repetir esa lógica en 4 lugares.
export function ProductCard({
  product,
  className = "",
  flashVariant = "pill",
  context,
  forcedVariant,
  accords,
}: {
  product: Product;
  className?: string;
  /** "boxes": casilleros HH/MM/SS — usado por el carrusel de "Descuento y Ofertas" del home. */
  flashVariant?: "pill" | "boxes";
  /** Carrusel de "Descuento y Ofertas" del home: qué modo está activo ahora mismo. La tarjeta
   * entonces muestra precio/imagen de la variante que calificó para ese modo (ver displayPrice) y
   * lleva esa variante como query al link del producto, para que la página de detalle la abra
   * preseleccionada en vez de la más barata a secas. */
  context?: OfferContext;
  /** Si viene, la tarjeta representa ESTA variante puntual (precio, imagen, atributos, badges) en
   * vez de que ProductCard resuelva sola cuál mostrar — usado cuando un producto tiene más de una
   * variante calificando para `context` (ver offerVariantEntries): ahí sale una tarjeta por cada
   * una, no una sola por producto. */
  forcedVariant?: ProductVariant;
  /** Acordes a mostrar como pills al final de la tarjeta — solo /comparar lo pasa. Se recibe como
   * DATA (no JSX ya armado) a propósito: page.tsx es un Server Component y ProductCard un Client
   * Component ("use client"), y pasar un elemento ya armado con una lista adentro a través de ese
   * límite server/client confundía el chequeo de keys de React (avisaba de un key faltante que en
   * realidad sí estaba puesto, con la pila apuntando al Server Component en vez del renderer real).
   * Construyendo el JSX acá adentro, del lado del cliente, se evita ese cruce. */
  accords?: { id: string; name: string; color: string | null }[];
}) {
  const { addItem, removeItem, setQty, items } = useCart();
  const { bs, fromPrice, variant, discountBs } = forcedVariant
    ? {
        bs: forcedVariant.finalPriceBs,
        fromPrice: false,
        variant: forcedVariant,
        discountBs: Number(forcedVariant.discountBs),
      }
    : displayPrice(product, context);
  const image = productImageSrc(cardImageUrl(product, variant));
  // Con forcedVariant, solo el valor de ESA variante (ej. "200 ML") — si no, dos tarjetas del mismo
  // producto se verían con el mismo texto ("100 ML, 200 ML" las dos), que es lo que muestra
  // formatAtributosTarjeta por default (todos los tamaños disponibles, pensado para una sola
  // tarjeta por producto).
  const atributos = forcedVariant
    ? formatCartAtributos(product.attributeValues, product.variantOptionValues, forcedVariant.options)
    : formatAtributosTarjeta(
        product.attributeValues,
        // El valor de una variante de decants (ej. "DECANTS") no es un tamaño que se compre: no se lista (en la ficha salen sus presentaciones).
        product.variantOptionValues.filter((ov) => !product.variants.some((v) => v.unidad === "ML" && v.options.some((o) => o.optionValueId === ov.id))),
      );
  // Con los frascos todos en "No disponible" pero decants a la venta, la tarjeta se muestra como agotada pero lo dice (la ficha tiene las presentaciones).
  const soloEnDecants = !forcedVariant && product.soloEnDecants === true;
  const soldOut = isSoldOut(product) || soloEnDecants;
  const preventa = forcedVariant ? forcedVariant.estado === "PREVENTA" : isPreventa(product);
  const codigo = variant && product.variants.length > 1 ? variant.variantCode : product.productCode;
  const flashUntil = forcedVariant ? flashUntilFor(product, forcedVariant) : cardFlashUntil(product);
  const hasOffer = forcedVariant ? discountBs > 0 : hasDiscount(product);
  // "En Stock" solo si hay frascos completos (variantes por unidad): el stock de decants (ml) no cuenta, porque el frasco se pediría igual.
  const inStock = forcedVariant ? forcedVariant.hasStock : product.variants.some((v) => v.unidad !== "ML" && v.hasStock);
  const esNuevo = isNuevo(product.createdAt);

  // Misma key que usa CartItem para acumular cantidad (ver cart-context.tsx) — de acá sale cuánto ya
  // hay en el carrito de ESTA variante puntual, para decidir si la franja de abajo muestra "Agregar
  // al carrito" o el selector +/-.
  const cartKey = `${product.id}:${variant?.id ?? "base"}`;
  const qtyInCart = items.find((i) => i.key === cartKey)?.qty ?? 0;
  // Con más de una variante (sea cual sea su disponibilidad — incluso si alguna está NO_DISPONIBLE y
  // otras no) no hay una sola variante obvia para agregar directo: la franja muestra "Ver opciones"
  // en vez de "Agregar al carrito"/+-, y lleva a la ficha del producto a elegir. forcedVariant queda
  // afuera a propósito: esa tarjeta ya representa una variante puntual (ver el comentario de la prop,
  // más arriba), no hay nada que "elegir".
  const showVerOpciones = !forcedVariant && product.variants.length > 1;

  function handleAdd(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    addItem({
      key: cartKey,
      productId: product.id,
      productSlug: product.slug,
      variantId: variant?.id ?? null,
      name: product.name,
      brand: product.brand?.name ?? null,
      code: codigo,
      atributos: formatCartAtributos(product.attributeValues, product.variantOptionValues, variant?.options ?? []),
      imageUrl: image,
      unitPriceBs: bs,
    });
  }

  function handleDecrement(e: MouseEvent<HTMLButtonElement>) {
    e.preventDefault();
    e.stopPropagation();
    if (qtyInCart <= 1) removeItem(cartKey);
    else setQty(cartKey, qtyInCart - 1);
  }

  const href = context && variant ? `/producto/${product.slug}?v=${variant.variantCode}` : `/producto/${product.slug}`;

  return (
    <Link prefetch={false} href={href} className={`landing-product-card${className ? ` ${className}` : ""}`}>
      <div className="landing-product-image-wrap">
        {image ? (
          <SmartImg className="landing-product-image" src={image} alt={product.name} sizes="(max-width: 768px) 46vw, 300px" widths={[400, 800]} />
        ) : (
          <div className="landing-product-image-placeholder">
            <ProductPlaceholderBottle />
          </div>
        )}
        {hasOffer && (
          <span className="landing-product-offer-badge">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="9" cy="20" r="1.4" fill="currentColor" stroke="none" />
              <circle cx="18" cy="20" r="1.4" fill="currentColor" stroke="none" />
              <path d="M2.5 3h2.4l2.2 11.2a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 2-1.6L21 7H6" />
            </svg>
            {descuentoPct(bs, discountBs) >= 1 ? `−${descuentoPct(bs, discountBs)}%` : "Oferta"}
          </span>
        )}
        {esNuevo && (
          <span className={`landing-product-new-badge${hasOffer ? "" : " landing-product-new-badge--solo"}`}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 1l2.2 6.8L21 10l-6.8 2.2L12 19l-2.2-6.8L3 10l6.8-2.2z" fill="currentColor" />
            </svg>
            Nuevo
          </span>
        )}
        {preventa ? (
          <span className="landing-product-preventa-badge">Preventa</span>
        ) : (
          !soldOut && <span className={inStock ? "landing-product-instock-badge" : "landing-product-pedido-badge"}>
            {inStock ? "En Stock" : "A pedido"}
          </span>
        )}
        {!soldOut && showVerOpciones && (
          <div className="landing-product-cart-control">
            <span className="landing-product-cart-add">
              <svg
                className="landing-product-cart-mobile-icon"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="3" y="3" width="7" height="7" rx="1.5" />
                <rect x="14" y="3" width="7" height="7" rx="1.5" />
                <rect x="3" y="14" width="7" height="7" rx="1.5" />
                <rect x="14" y="14" width="7" height="7" rx="1.5" />
              </svg>
              <span className="landing-product-cart-add-text">Ver opciones</span>
            </span>
          </div>
        )}
        {!soldOut && !showVerOpciones && (
          <div
            className={`landing-product-cart-control${qtyInCart > 0 ? " landing-product-cart-control--active" : ""}`}
          >
            {qtyInCart === 0 ? (
              <button type="button" className="landing-product-cart-add" onClick={handleAdd}>
                <svg
                  className="landing-product-cart-mobile-icon"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M2 2h2l2.68 12.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L22 6H6" />
                  <circle cx="9" cy="21" r="1.4" fill="currentColor" stroke="none" />
                  <circle cx="19" cy="21" r="1.4" fill="currentColor" stroke="none" />
                </svg>
                <span className="landing-product-cart-add-text">Agregar al carrito</span>
              </button>
            ) : (
              <div className="landing-product-cart-qty">
                <button
                  type="button"
                  className="landing-product-cart-qty-btn"
                  aria-label={qtyInCart > 1 ? "Quitar uno" : "Quitar del carrito"}
                  onClick={handleDecrement}
                >
                  {qtyInCart > 1 ? (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M5 12h14" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />
                    </svg>
                  )}
                </button>
                <span className="landing-product-cart-qty-num" key={qtyInCart}>
                  {qtyInCart}
                </span>
                <button type="button" className="landing-product-cart-qty-btn" aria-label="Agregar uno" onClick={handleAdd}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M12 5v14M5 12h14" />
                  </svg>
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      <div className="landing-product-body">
        {product.brand && <span className="landing-product-brand">{product.brand.name}</span>}
        <p className="landing-product-name">{product.name}</p>
        {atributos && <p className="landing-product-attrs">{atributos}</p>}
        {!forcedVariant && !soloEnDecants && product.variants.some((v) => v.unidad === "ML" && (v.presentaciones?.length ?? 0) > 0) && (
          <span className="landing-product-decant-tag">También en decants</span>
        )}
        {soldOut ? (
          <span className="landing-product-price-soldout">
            {!soloEnDecants && (
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="9" />
                <path d="M6 6l12 12" />
              </svg>
            )}
            {soloEnDecants ? "Disponible solo en decants" : "Agotado"}
          </span>
        ) : discountBs > 0 ? (
          <span className="landing-product-price landing-product-price--discounted">
            <span className="landing-product-price-old">Bs {formatPriceBs(bs + discountBs)}</span>
            <span className="landing-product-price-new">
              {fromPrice ? "Desde " : ""}Bs {formatPriceBs(bs)}
            </span>
            <span className="landing-product-save">Ahorras Bs {formatPriceBs(discountBs)}</span>
          </span>
        ) : (
          <span className="landing-product-price">
            {fromPrice ? "Desde " : ""}Bs {formatPriceBs(bs)}
          </span>
        )}
        {/* Slot de alto fijo siempre presente (con o sin oferta flash) — así el precio, que va justo
            antes, cae en el mismo lugar en toda la fila de tarjetas (carrusel de ofertas y colección
            de la semana); antes el countdown solo ocupaba espacio cuando estaba presente, y el
            precio de las tarjetas sin oferta flash terminaba más abajo que el de las que sí tenían.
            Sin alto reservado por CSS fuera de esos dos lugares (ver .landing-flash-slot), así que no
            cambia nada en los demás usos de ProductCard. */}
        <div className={`landing-flash-slot landing-flash-slot--${flashVariant}`}>
          {flashUntil && <FlashCountdown until={flashUntil} variant={flashVariant} />}
        </div>
        {accords && accords.length > 0 && (
          <div className="landing-compare-card-accords">
            {accords.map((accord) => (
              <span
                key={accord.id}
                className="landing-compare-card-accord"
                style={accord.color ? { background: accord.color, color: getContrastTextColor(accord.color) } : undefined}
              >
                {accord.name.toLowerCase()}
              </span>
            ))}
          </div>
        )}
      </div>
    </Link>
  );
}
