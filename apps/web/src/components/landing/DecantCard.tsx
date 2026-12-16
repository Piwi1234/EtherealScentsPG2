"use client";

import { SmartImg } from "./SmartImg";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useCart } from "../../lib/cart-context";
import { FlashCountdown } from "./FlashCountdown";
import { cardImageUrl, formatPriceBs, productImageSrc } from "../../lib/catalog-display";
import type { DecantItem } from "../../lib/types";
import { formatAtributosTarjeta, formatCartAtributos } from "../proformas/AtributosVisibles";

/**
 * Tarjeta de la página de decants: un perfume con sus presentaciones (2, 5, 10 ml...) como botones. Se elige el tamaño, se ve su
 * precio y se agrega al carrito sin entrar a la ficha. Una presentación sin ml suficientes sale tachada y no se puede elegir.
 */
export function DecantCard({ item }: { item: DecantItem }) {
  const { addItem, removeItem, setQty, items } = useCart();
  const { decant } = item;
  const primeraDisponible = decant.presentaciones.find((p) => p.disponible) ?? null;
  const [elegidaId, setElegidaId] = useState<string | null>(primeraDisponible?.id ?? null);
  const elegida = decant.presentaciones.find((p) => p.id === elegidaId) ?? null;

  const variante = item.variants.find((v) => v.id === decant.varianteId) ?? null;
  const image = productImageSrc(cardImageUrl(item, variante));
  const href = `/producto/${item.slug}?v=${decant.variantCode}`;
  const agotado = primeraDisponible === null;
  // Sin los tamaños del frasco (90 ML...): acá lo que se elige es el tamaño del decant.
  const atributos = formatAtributosTarjeta(item.attributeValues, []);

  // El precio normal es `precioVentaBs`; el que se cobra es `precioFinalBs` (con el descuento vigente de la presentación, si tiene).
  const precioElegidaBs = elegida ? (elegida.precioFinalBs ?? Number(elegida.precioVentaBs)) : decant.desdeBs;
  const descuentoElegidaBs = elegida?.descuentoBs ?? 0;

  // Confirmación breve ("Agregado") antes de que el botón pase a ser el contador de cantidad.
  const [recienAgregado, setRecienAgregado] = useState(false);
  useEffect(() => {
    if (!recienAgregado) return;
    const t = window.setTimeout(() => setRecienAgregado(false), 1200);
    return () => window.clearTimeout(t);
  }, [recienAgregado]);

  const cartKey = elegida ? `${item.id}:${decant.varianteId}:${elegida.id}` : "";
  const qtyInCart = elegida ? (items.find((i) => i.key === cartKey)?.qty ?? 0) : 0;

  function agregar() {
    if (!elegida) return;
    addItem({
      key: cartKey,
      productId: item.id,
      productSlug: item.slug,
      variantId: decant.varianteId,
      name: item.name,
      brand: item.brand?.name ?? null,
      code: decant.variantCode,
      atributos: [`DECANT ${elegida.cantidadMl} ML`, formatCartAtributos(item.attributeValues, item.variantOptionValues, [])].filter(Boolean).join(", "),
      imageUrl: image,
      unitPriceBs: precioElegidaBs,
    });
  }

  return (
    <div className="landing-product-card landing-decant-card">
      <Link prefetch={false} href={href} className="landing-product-image-wrap" aria-label={item.name}>
        {image ? (
          <SmartImg className="landing-product-image" src={image} alt={item.name} sizes="(max-width: 768px) 46vw, 300px" widths={[400, 800]} />
        ) : (
          <div className="landing-product-image-placeholder" />
        )}
        {!agotado && <span className="landing-product-instock-badge">En Stock</span>}
      </Link>
      <div className="landing-product-body">
        {item.brand && <span className="landing-product-brand">{item.brand.name}</span>}
        <Link prefetch={false} href={href} className="landing-product-name landing-decant-name">
          {item.name}
        </Link>
        {atributos && <p className="landing-product-attrs">{atributos}</p>}

        <div className="landing-decant-sizes" role="group" aria-label="Tamaño del decant">
          {decant.presentaciones.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={!p.disponible}
              aria-pressed={p.id === elegidaId}
              className={`landing-decant-size${p.id === elegidaId ? " landing-decant-size--active" : ""}`}
              onClick={() => setElegidaId(p.id)}
              title={p.disponible ? `${p.cantidadMl} ml` : `${p.cantidadMl} ml: agotado`}
            >
              {p.cantidadMl} ml
            </button>
          ))}
        </div>

        {!agotado && descuentoElegidaBs > 0 && elegida?.ofertaFlashHasta && <FlashCountdown until={elegida.ofertaFlashHasta} variant="pill" />}

        {agotado ? (
          <span className="landing-product-price-soldout">Agotado</span>
        ) : (
          <div className="landing-decant-buy">
            {descuentoElegidaBs > 0 ? (
              <span className="landing-product-price landing-product-price--discounted">
                <span className="landing-product-price-old">Bs {formatPriceBs(precioElegidaBs + descuentoElegidaBs)}</span>
                <span className="landing-product-price-new">Bs {formatPriceBs(precioElegidaBs)}</span>
                <span className="landing-product-save">Ahorras Bs {formatPriceBs(descuentoElegidaBs)}</span>
              </span>
            ) : (
              <span className="landing-product-price">Bs {formatPriceBs(precioElegidaBs)}</span>
            )}
            {qtyInCart === 0 || recienAgregado ? (
              <button
                type="button"
                className={`landing-decant-add${recienAgregado ? " landing-decant-add--ok" : ""}`}
                disabled={!elegida}
                onClick={() => {
                  agregar();
                  setRecienAgregado(true);
                }}
              >
                {recienAgregado ? "✓ Agregado" : "Agregar al carrito"}
              </button>
            ) : (
              <div className="landing-decant-qty">
                <button type="button" aria-label={qtyInCart > 1 ? "Quitar uno" : "Quitar del carrito"} onClick={() => (qtyInCart <= 1 ? removeItem(cartKey) : setQty(cartKey, qtyInCart - 1))}>
                  −
                </button>
                <span>{qtyInCart}</span>
                <button type="button" aria-label="Agregar uno" onClick={agregar}>
                  +
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
