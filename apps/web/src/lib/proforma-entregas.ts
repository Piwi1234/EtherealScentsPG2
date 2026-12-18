import type { EntregaVenta, Proforma, ProformaDetalle } from "./types";

/** Lo reservado en stock físico de una línea: lo único que se puede entregar (lo que está en tránsito o falta no se toca). */
export function listoPara(d: ProformaDetalle): number {
  return d.asignaciones.filter((a) => a.origen === "STOCK").reduce((n, a) => n + a.cantidad, 0);
}

/** Lo reservado en tránsito o sin stock: todavía no se puede entregar. */
export function faltaLlegar(d: ProformaDetalle): number {
  return d.asignaciones.filter((a) => a.origen === "PROCURA" || a.origen === "EN_TRANSITO").reduce((n, a) => n + a.cantidad, 0);
}

/** Unidades entregadas de una línea; una nota completada cuenta todo como entregado. */
export function entregadoDe(d: ProformaDetalle, completada: boolean): number {
  return completada ? d.cantidad : (d.entregas ?? []).reduce((n, e) => n + e.cantidad, 0);
}

export type FilaEntrega = { d: ProformaDetalle; entregado: number; listo: number; falta: number };

/** Una fila por línea de la nota con lo entregado, lo listo para entregar y lo que falta llegar. */
export function filasDeEntrega(proforma: Proforma): FilaEntrega[] {
  const aprobada = proforma.estado === "APROBADA";
  const completada = proforma.estado === "COMPLETADA";
  return proforma.detalles.map((d) => ({
    d,
    entregado: entregadoDe(d, completada),
    listo: aprobada ? listoPara(d) : 0,
    falta: aprobada ? faltaLlegar(d) : 0,
  }));
}

export type EntregaConLinea = EntregaVenta & { detalle: ProformaDetalle };
export type GrupoEntrega = { clave: string; fecha: string; creadoPor: { id: string; nombre: string }; nota: string | null; entregas: EntregaConLinea[]; unidades: number };

/**
 * Junta las entregas hechas en una misma operación (misma persona y nota, con segundos de diferencia) para
 * mostrarlas como una sola entrega. De la más reciente a la más antigua.
 */
export function agruparEntregas(proforma: Proforma): GrupoEntrega[] {
  const todas: EntregaConLinea[] = proforma.detalles
    .flatMap((d) => (d.entregas ?? []).map((e) => ({ ...e, detalle: d })))
    .sort((a, b) => b.fecha.localeCompare(a.fecha));
  const grupos: GrupoEntrega[] = [];
  for (const e of todas) {
    const g = grupos[grupos.length - 1];
    const mismo = g && g.creadoPor.id === e.creadoPor.id && (g.nota ?? "") === (e.nota ?? "") && Math.abs(new Date(g.fecha).getTime() - new Date(e.fecha).getTime()) <= 15_000;
    if (mismo) {
      g.entregas.push(e);
      g.unidades += e.cantidad;
    } else {
      grupos.push({ clave: e.id, fecha: e.fecha, creadoPor: e.creadoPor, nota: e.nota, entregas: [e], unidades: e.cantidad });
    }
  }
  return grupos;
}
