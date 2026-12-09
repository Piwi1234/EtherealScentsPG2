type ConDescuento = { precioVentaBs: unknown; descuentoBs?: unknown; ofertaFlashHasta?: Date | null };

/** Descuento (Bs) que vale AHORA en una presentación: 0 si no tiene o si su temporizador ya venció (aunque el sweep todavía no lo haya limpiado). */
export function descuentoVigenteBs(p: Pick<ConDescuento, "descuentoBs" | "ofertaFlashHasta">, ahora: Date = new Date()): number {
  const descuento = Number(p.descuentoBs ?? 0);
  if (!(descuento > 0)) return 0;
  if (p.ofertaFlashHasta && p.ofertaFlashHasta.getTime() <= ahora.getTime()) return 0;
  return descuento;
}

/** Precio de venta de la presentación con el descuento vigente ya restado (nunca negativo). */
export function precioFinalPresentacionBs(p: ConDescuento, ahora: Date = new Date()): number {
  return Math.max(0, Number(p.precioVentaBs) - descuentoVigenteBs(p, ahora));
}
