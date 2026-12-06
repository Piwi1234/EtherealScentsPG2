import { Prisma } from "@app/database";

/** Lo mínimo de un lote para saber con qué tipo de cambio pasar su costo a Bs. */
export type LoteConTipoCambio = {
  proformaDetalle?: { proforma: { tipoCambioProf: Prisma.Decimal | number | null } } | null;
  tipoCambioRegularizacion?: Prisma.Decimal | number | null;
};

/** Select que trae lo necesario para `tipoCambioDeLote` (usar dentro de un `select` de LoteCompra). */
export const selectTipoCambioLote = {
  proformaDetalle: { select: { proforma: { select: { tipoCambioProf: true } } } },
  tipoCambioRegularizacion: true,
} as const;

/**
 * Tipo de cambio del lote: el de su compra o, si es un lote de regularización (sin compra), el que se fijó al ingresarlo.
 * null = sin tipo de cambio conocido (el costo en Bs queda sin calcular).
 */
export function tipoCambioDeLote(lote: LoteConTipoCambio): number | null {
  const tc = lote.proformaDetalle ? lote.proformaDetalle.proforma.tipoCambioProf : lote.tipoCambioRegularizacion;
  return tc ? Number(tc) : null;
}
