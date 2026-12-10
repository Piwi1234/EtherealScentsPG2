import { Prisma } from "@app/database";

type CategoryCosts = {
  logisticsCost: Prisma.Decimal | null;
  shippingCost: Prisma.Decimal | null;
  securityCost: Prisma.Decimal | null;
  /** Segunda fila de costos, solo para el precio mayorista; vacío = se usa el costo normal. */
  logisticsCostMay: Prisma.Decimal | null;
  shippingCostMay: Prisma.Decimal | null;
  securityCostMay: Prisma.Decimal | null;
};

type PriceFields = { purchasePrice: Prisma.Decimal; utility: Prisma.Decimal };
type BsPriceFields = { discountBs: Prisma.Decimal };

type ProductWithCosts<T extends PriceFields> = T & {
  category: CategoryCosts;
};

function toNumber(value: Prisma.Decimal | number | null | undefined): number {
  return value === null || value === undefined ? 0 : Number(value);
}

/**
 * Precio $ = Precio de compra + Logística + Envío + Seguridad (de la subcategoría, en vivo) + Utilidad.
 * No se persiste: se recalcula siempre a partir de la categoría actual, así nunca queda desactualizado.
 * La usan tanto Product como ProductVariant (cada variante tiene su propia purchasePrice/utility,
 * pero comparte los costos de la categoría del producto al que pertenece).
 */
export function computeCatalogPrice(
  purchasePrice: Prisma.Decimal | number,
  utility: Prisma.Decimal | number,
  category: Pick<CategoryCosts, "logisticsCost" | "shippingCost" | "securityCost">,
): number {
  return (
    toNumber(purchasePrice) +
    toNumber(category.logisticsCost) +
    toNumber(category.shippingCost) +
    toNumber(category.securityCost) +
    toNumber(utility)
  );
}

/**
 * Precio $ mayorista = Precio de compra + Logística May + Envío May + Seguridad May + Utilidad.
 * Misma estructura que el precio $ normal pero con la segunda fila de costos de la categoría; un costo
 * May vacío usa el costo normal de esa categoría.
 */
export function computeWholesaleUsd(
  purchasePrice: Prisma.Decimal | number,
  utility: Prisma.Decimal | number,
  category: CategoryCosts,
): number {
  return (
    toNumber(purchasePrice) +
    toNumber(category.logisticsCostMay ?? category.logisticsCost) +
    toNumber(category.shippingCostMay ?? category.shippingCost) +
    toNumber(category.securityCostMay ?? category.securityCost) +
    toNumber(utility)
  );
}

/**
 * Costo unitario en $ con el que se arma el precio de una línea de venta: precio de compra + logística + envío + seguridad de la lista
 * (los May en MAYORISTA; un May vacío usa el normal). Es el precio $ sin la utilidad.
 */
export function computeCostUsd(purchasePrice: Prisma.Decimal | number, category: CategoryCosts, mayorista: boolean): number {
  return (
    toNumber(purchasePrice) +
    toNumber((mayorista ? category.logisticsCostMay : null) ?? category.logisticsCost) +
    toNumber((mayorista ? category.shippingCostMay : null) ?? category.shippingCost) +
    toNumber((mayorista ? category.securityCostMay : null) ?? category.securityCost)
  );
}

/** Precio Final Bs siempre se redondea hacia arriba al múltiplo de 5 más cercano (ej. 147 → 150, 143 → 145). */
function roundUpToFive(value: number): number {
  return Math.ceil(value / 5) * 5;
}

/**
 * Precios en bolívares:
 * - Precio May Bs = precio $ mayorista * tipo de cambio del sistema, sin redondear ni descuento (precio real).
 * - Precio Final Bs = (precio $ * tipo de cambio) - Descuento, redondeado hacia arriba a un múltiplo de 5
 *   (intencional: es el precio de venta que se le muestra al cliente). El descuento solo aplica al final.
 * Descuento es un monto fijo en Bs, sin convertir.
 */
export function computeBsPrices(priceUsd: number, wholesaleUsd: number, bs: BsPriceFields, exchangeRate: number) {
  const wholesalePriceBs = wholesaleUsd * exchangeRate;
  const finalPriceBs = computeFinalBs(priceUsd, bs.discountBs, exchangeRate);
  return { wholesalePriceBs, finalPriceBs };
}

/** Solo el Precio Final Bs (para quien no necesita el mayorista): redondear↑5 (precio $ × TC − Descuento). */
export function computeFinalBs(priceUsd: number, discountBs: Prisma.Decimal | number | null | undefined, exchangeRate: number) {
  return roundUpToFive(priceUsd * exchangeRate - toNumber(discountBs));
}

/** Adjunta el precio $ y los precios Bs calculados a cada variante con precio propio del producto. */
export function withVariantPrices<
  T extends {
    variants: (PriceFields & BsPriceFields)[];
    category: CategoryCosts;
  },
>(product: T, exchangeRate: number) {
  return {
    ...product,
    variants: product.variants.map((variant) => {
      const price = computeCatalogPrice(variant.purchasePrice, variant.utility, product.category);
      const wholesaleUsd = computeWholesaleUsd(variant.purchasePrice, variant.utility, product.category);
      return { ...variant, price, ...computeBsPrices(price, wholesaleUsd, variant, exchangeRate) };
    }),
  };
}

/** Adjunta el precio $ y los precios Bs del producto y, si tiene, los de cada una de sus variantes. */
export function withPrice<T extends PriceFields & BsPriceFields & { variants: (PriceFields & BsPriceFields)[] }>(
  product: ProductWithCosts<T>,
  exchangeRate: number,
) {
  const withVariants = withVariantPrices(product, exchangeRate);
  const price = computeCatalogPrice(product.purchasePrice, product.utility, product.category);
  const wholesaleUsd = computeWholesaleUsd(product.purchasePrice, product.utility, product.category);
  return { ...withVariants, price, ...computeBsPrices(price, wholesaleUsd, product, exchangeRate) };
}
