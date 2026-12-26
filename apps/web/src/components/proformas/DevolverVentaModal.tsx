"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError, devolverVenta, getPagosProforma } from "../../lib/api";
import type { Cartera, PagosVenta, Proforma } from "../../lib/types";
import { Modal } from "../Modal";
import { CarteraSelector } from "./selectors";

function bs(n: number): string {
  return `Bs ${n.toFixed(2)}`;
}

/**
 * Devolución de productos de una nota completada: se elige cuántas unidades de cada línea devuelve el cliente. Vuelven al stock del
 * almacén de la nota y, si ya se había cobrado más que el nuevo total, el modal pide la cartera de la que sale ese dinero.
 */
export function DevolverVentaModal({
  proforma,
  carterasBs,
  onClose,
}: {
  proforma: Pick<Proforma, "id" | "codigo" | "detalles" | "descuentoGeneral" | "almacen">;
  carterasBs: Cartera[];
  onClose: () => void;
}) {
  const router = useRouter();
  const lineas = proforma.detalles.filter((d) => d.cantidad > 0);
  const [devolver, setDevolver] = useState<Record<string, number>>({});
  const [pagos, setPagos] = useState<PagosVenta | null>(null);
  const [carteraId, setCarteraId] = useState("");
  const [motivo, setMotivo] = useState("");
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    getPagosProforma(proforma.id)
      .then(setPagos)
      .catch((e) => setError(e instanceof ApiError ? e.message : String(e)));
  }, [proforma.id]);

  /** ml por presentación: un decant se devuelve por presentación (internamente la línea está en ml). */
  const pasoDe = (d: Proforma["detalles"][number]) => d.presentacionVenta?.cantidadMl ?? 1;
  const neto = (d: Proforma["detalles"][number]) => Number(d.precioUnitario ?? 0) - Number(d.descuentoUnitario || 0);

  const elegidas = lineas.filter((d) => (devolver[d.id] ?? 0) > 0);
  const valor = Math.round(elegidas.reduce((n, d) => n + (devolver[d.id] ?? 0) * neto(d), 0) * 100) / 100;
  const totalActual = pagos?.total ?? 0;
  const totalNuevo = Math.round((totalActual - valor) * 100) / 100;
  const cobrado = pagos?.pagado ?? 0;
  const exceso = Math.max(0, Math.round((cobrado - totalNuevo) * 100) / 100);

  async function confirmar() {
    if (elegidas.length === 0) return;
    if (exceso > 0 && !carteraId) {
      setError(`Elegí la cartera de la que sale la devolución de ${bs(exceso)}.`);
      return;
    }
    setGuardando(true);
    setError("");
    try {
      await devolverVenta(proforma.id, {
        lineas: elegidas.map((d) => ({ detalleId: d.id, cantidad: devolver[d.id] })),
        carteraId: exceso > 0 ? carteraId : undefined,
        motivo: motivo.trim() || undefined,
      });
      onClose();
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <Modal title={`Devolver productos de la nota ${proforma.codigo}`} onClose={onClose} maxWidth={860}>
      <p className="cell-muted" style={{ margin: "0 0 12px", fontSize: 13 }}>
        Elegí qué productos devuelve el cliente y cuántas unidades. Vuelven al stock{proforma.almacen?.nombre ? ` de ${proforma.almacen.nombre}` : " del almacén de la nota"},
        baja el total de la nota y lo que ya se cobró por ellos sale de una cartera como devolución.
      </p>

      <div className="table-scroll">
        <table className="table table-minimal table-compact">
          <thead>
            <tr>
              <th>Producto</th>
              <th className="num">Entregadas</th>
              <th className="num">Devuelve</th>
              <th className="num">Precio Bs (con desc.)</th>
              <th className="num">Valor Bs</th>
            </tr>
          </thead>
          <tbody>
            {lineas.map((d) => {
              const cant = devolver[d.id] ?? 0;
              const paso = pasoDe(d);
              const maxVista = d.cantidad / paso;
              const vista = cant / paso;
              return (
                <tr key={d.id} style={cant > 0 ? { background: "rgba(201, 169, 110, 0.1)" } : undefined}>
                  <td className="cell-primary">
                    {d.variante.product.name}
                    {d.variante.product.brand?.name && <span className="cell-muted" style={{ fontWeight: 400 }}> · {d.variante.product.brand.name}</span>}
                    {d.presentacionVenta && <span className="cell-muted" style={{ fontWeight: 400 }}> · {d.presentacionVenta.cantidadMl} ML</span>}
                    {d.comboNombre && <span className="cell-muted" style={{ fontWeight: 400 }}> · Combo {d.comboNombre}</span>}
                  </td>
                  <td className="num">{maxVista}</td>
                  <td className="num">
                    <span className="qty-stepper">
                      <button type="button" aria-label="Menos" disabled={cant <= 0} onClick={() => setDevolver((p) => ({ ...p, [d.id]: Math.max(0, cant - paso) }))}>
                        −
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={maxVista}
                        step={1}
                        value={vista}
                        aria-label={`Unidades devueltas de ${d.variante.product.name}`}
                        onChange={(e) => setDevolver((p) => ({ ...p, [d.id]: Math.max(0, Math.min(maxVista, parseInt(e.target.value, 10) || 0)) * paso }))}
                      />
                      <button type="button" aria-label="Más" disabled={cant >= d.cantidad} onClick={() => setDevolver((p) => ({ ...p, [d.id]: Math.min(d.cantidad, cant + paso) }))}>
                        +
                      </button>
                    </span>
                    <div>
                      <button type="button" className="link-button" style={{ fontSize: 12 }} onClick={() => setDevolver((p) => ({ ...p, [d.id]: d.cantidad }))}>
                        Devolver todo
                      </button>
                    </div>
                  </td>
                  <td className="num cell-muted">{(neto(d) * paso).toFixed(2)}</td>
                  <td className="num">{(cant * neto(d)).toFixed(2)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div style={{ display: "grid", gap: 4, justifyContent: "end", margin: "14px 0", textAlign: "right" }}>
        <span className="cell-muted">Total actual: {pagos ? bs(totalActual) : "…"}</span>
        <strong style={{ fontSize: 16 }}>Valor devuelto: {bs(valor)}</strong>
        <span className="cell-muted">Nuevo total de la nota: {pagos ? bs(totalNuevo) : "…"}</span>
        <span className="cell-muted">Cobrado hasta ahora: {pagos ? bs(cobrado) : "…"}</span>
        {pagos && valor > 0 && (
          <span style={{ color: exceso > 0 ? "var(--es-gold, #c9a96e)" : undefined, fontWeight: exceso > 0 ? 700 : 400 }}>
            {exceso > 0 ? `A devolver al cliente: ${bs(exceso)}` : "No hay nada cobrado de más: no sale dinero de ninguna cartera."}
          </span>
        )}
      </div>

      {exceso > 0 && (
        <div className="filter-field" style={{ marginBottom: 12 }}>
          <label className="filter-label">Devolver desde la cartera (Bs)</label>
          <CarteraSelector options={carterasBs} value={carteraId} onChange={setCarteraId} placeholder="— Elegir cartera —" />
          <p className="cell-muted" style={{ fontSize: 12, margin: "4px 0 0" }}>
            Se registra un egreso en esa cartera por la devolución, ligado a esta nota.
          </p>
        </div>
      )}

      <div className="filter-field" style={{ marginBottom: 12 }}>
        <label className="filter-label">Motivo (opcional)</label>
        <input className="field" value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} placeholder="Ej. el frasco llegó dañado" />
      </div>

      {error && <p className="error-text">{error}</p>}
      <div className="form-actions">
        <button type="button" className="link-button" onClick={onClose}>
          Cancelar
        </button>
        <button type="button" className="button" disabled={guardando || elegidas.length === 0 || !pagos} onClick={confirmar}>
          {guardando ? "Registrando..." : "Registrar devolución"}
        </button>
      </div>
    </Modal>
  );
}
