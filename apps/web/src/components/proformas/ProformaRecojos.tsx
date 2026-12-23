"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError, anularRecojo, crearRecojo, getRecojos } from "../../lib/api";
import type { Proforma, RecojosCompra } from "../../lib/types";
import { Modal } from "../Modal";

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString("es-VE", { timeZone: "America/La_Paz", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function hoyISO(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * Recojos de una compra: cada retiro de mercadería del proveedor, con lo que se recogió de cada línea. Se
 * puede recoger por partes (si el proveedor no entrega todo): lo que falta queda "por recoger" y se completa
 * en otro recojo. Lo recogido hace avanzar a "Recogido" lo que cubre (ventas y solicitudes de stock).
 */
export function ProformaRecojos({ proforma }: { proforma: Proforma }) {
  const router = useRouter();
  const [datos, setDatos] = useState<RecojosCompra | null>(null);
  const [error, setError] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [fecha, setFecha] = useState(hoyISO());
  const [nota, setNota] = useState("");
  const [cantidades, setCantidades] = useState<Record<string, number>>({});
  const [formError, setFormError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [deshaciendo, setDeshaciendo] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<"todas" | "pendientes" | "recogidas" | null>(null);
  const [q, setQ] = useState("");
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set());

  const cargar = useCallback(() => {
    return getRecojos(proforma.id)
      .then(setDatos)
      .catch((e) => setError(e instanceof ApiError ? e.message : String(e)));
  }, [proforma.id]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const nombreDe = (detalleId: string) => proforma.detalles.find((d) => d.id === detalleId)?.variante.product.name ?? "Producto";
  const marcaDe = (detalleId: string) => proforma.detalles.find((d) => d.id === detalleId)?.variante.product.brand?.name ?? null;

  function abrirModal(inicial: Record<string, number> = {}) {
    setFecha(hoyISO());
    setNota("");
    setCantidades(inicial);
    setFormError("");
    setModalOpen(true);
  }

  async function handleGuardar(e: React.FormEvent) {
    e.preventDefault();
    const lineas = Object.entries(cantidades)
      .filter(([, c]) => c > 0)
      .map(([compraDetalleId, cantidad]) => ({ compraDetalleId, cantidad }));
    if (lineas.length === 0) {
      setFormError("Ingresá cuántas unidades recogiste de al menos una línea.");
      return;
    }
    setGuardando(true);
    setFormError("");
    try {
      setDatos(await crearRecojo(proforma.id, { fecha: new Date(`${fecha}T12:00:00`).toISOString(), nota: nota.trim() || undefined, lineas }));
      setModalOpen(false);
      router.refresh();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setGuardando(false);
    }
  }

  async function handleDeshacer(recojoId: string) {
    if (!confirm("¿Deshacer este recojo? Las unidades vuelven a quedar por recoger.")) return;
    setDeshaciendo(recojoId);
    setError("");
    try {
      setDatos(await anularRecojo(recojoId));
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setDeshaciendo(null);
    }
  }

  if (!datos) return error ? <p className="error-text">{error}</p> : null;

  const totalComprado = datos.resumen.reduce((n, r) => n + r.cantidad, 0);
  const totalRecogido = datos.resumen.reduce((n, r) => n + r.recogido, 0);
  const pendiente = totalComprado - totalRecogido;
  const puedeRecoger = proforma.estado === "APROBADA" && pendiente > 0;
  const lineaDe = (detalleId: string) => proforma.detalles.find((d) => d.id === detalleId);
  const cuenta = {
    todas: datos.resumen.length,
    pendientes: datos.resumen.filter((r) => r.porRecoger > 0).length,
    recogidas: datos.resumen.filter((r) => r.porRecoger <= 0).length,
  };
  // Sin elección, arranca en lo que falta recoger; si ya se recogió todo, en todas las líneas.
  const filtroActivo = filtro ?? (cuenta.pendientes > 0 ? "pendientes" : "todas");
  const t = q.trim().toLowerCase();
  const visibles = datos.resumen.filter((r) => {
    if (filtroActivo === "pendientes" && r.porRecoger <= 0) return false;
    if (filtroActivo === "recogidas" && r.porRecoger > 0) return false;
    if (!t) return true;
    const d = lineaDe(r.compraDetalleId);
    return `${d?.variante.product.brand?.name ?? ""} ${d?.variante.product.name ?? ""} ${d?.proveedor?.nombre ?? ""}`.toLowerCase().includes(t);
  });

  return (
    <div>
      <div className="pf-toolbar">
        <input className="field pf-buscar" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por producto, marca o proveedor…" aria-label="Buscar en la compra" />
        {(["todas", "pendientes", "recogidas"] as const).map((f) => (
          <button key={f} type="button" className={`pf-pill${filtroActivo === f ? " on" : ""}`} onClick={() => setFiltro(f)}>
            {f === "todas" ? "Todas" : f === "pendientes" ? "Por recoger" : "Recogidas"} <span>{cuenta[f]}</span>
          </button>
        ))}
        {puedeRecoger && (
          <button type="button" className="button pf-todo" onClick={() => abrirModal()}>
            + Registrar recojo
          </button>
        )}
      </div>

      {error && <p className="error-text">{error}</p>}

      <div className="pf-dos">
        <div style={{ minWidth: 0, flex: 1 }}>
          <div className="pf-scroll">
            <table className="table table-minimal table-compact">
              <thead>
                <tr>
                  <th>Marca</th>
                  <th style={{ minWidth: 200 }}>Producto</th>
                  <th>Proveedor</th>
                  <th className="num">Comprado</th>
                  <th className="num">Recogido</th>
                  <th className="num">Por recoger</th>
                  {puedeRecoger && <th></th>}
                </tr>
              </thead>
              <tbody>
                {visibles.length === 0 && (
                  <tr>
                    <td colSpan={7} className="cell-muted" style={{ textAlign: "center", padding: 18 }}>
                      Ninguna línea coincide con el filtro.
                    </td>
                  </tr>
                )}
                {visibles.map((r) => {
                  const d = lineaDe(r.compraDetalleId);
                  const marca = d?.variante.product.brand?.name;
                  return (
                    <tr key={r.compraDetalleId}>
                      <td>{marca ? <span className="envio-chip-marca">{marca}</span> : <span className="cell-muted">—</span>}</td>
                      <td className="cell-primary">{nombreDe(r.compraDetalleId)}</td>
                      <td className="cell-muted" style={{ fontSize: 13 }}>{d?.proveedor?.nombre ?? "—"}</td>
                      <td className="num">{r.cantidad}</td>
                      <td className="num">
                        {r.recogido >= r.cantidad ? <span className="badge badge-success">{r.recogido}</span> : r.recogido > 0 ? <span className="badge badge-comprado">{r.recogido} / {r.cantidad}</span> : <span className="cell-muted">—</span>}
                      </td>
                      <td className="num">{r.porRecoger > 0 ? <span className="badge badge-warn">{r.porRecoger}</span> : <span className="cell-muted">—</span>}</td>
                      {puedeRecoger && (
                        <td className="num">
                          {r.porRecoger > 0 && (
                            <button type="button" className="action-btn" onClick={() => abrirModal({ [r.compraDetalleId]: r.porRecoger })}>
                              Recoger
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="cell-muted pf-pie">
            Mostrando {visibles.length} de {datos.resumen.length} líneas · {totalRecogido} de {totalComprado} unidades recogidas{pendiente > 0 ? ` · faltan ${pendiente}` : " · todo recogido"}
          </p>
        </div>

        <aside className="pf-lateral">
          <div className="pf-lateral-tit">
            Recojos hechos <span className="cell-muted">· {datos.recojos.length}</span>
          </div>
          {datos.recojos.length === 0 && <p className="cell-muted" style={{ fontSize: 13 }}>Todavía no se registró ningún recojo.</p>}
          {datos.recojos.map((rj, i) => {
            const abierto = abiertos.has(rj.id) || (i === 0 && !abiertos.has(`cerrado-${rj.id}`));
            const unidades = rj.lineas.reduce((n, l) => n + l.cantidad, 0);
            return (
              <div className="pf-grupo" key={rj.id}>
                <button
                  type="button"
                  className="pf-grupo-toggle pf-grupo-toggle--bloque"
                  onClick={() =>
                    setAbiertos((s) => {
                      const n = new Set(s);
                      if (abierto) {
                        n.delete(rj.id);
                        n.add(`cerrado-${rj.id}`);
                      } else {
                        n.add(rj.id);
                        n.delete(`cerrado-${rj.id}`);
                      }
                      return n;
                    })
                  }
                >
                  <span aria-hidden="true">{abierto ? "▾" : "▸"}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <b>Recojo #{datos.recojos.length - i}</b>
                    <span className="cell-muted" style={{ display: "block", fontSize: 12.5 }}>
                      {formatDateTime(rj.fecha)} · {rj.creadoPor.nombre}
                      {rj.nota ? ` · ${rj.nota}` : ""}
                    </span>
                  </span>
                  <span className="cell-muted" style={{ fontSize: 12.5 }}>{rj.lineas.length} prod. · {unidades} u.</span>
                </button>
                {abierto && (
                  <>
                    {rj.lineas.map((l) => (
                      <div className="pf-lateral-fila" key={l.compraDetalle.id ?? l.compraDetalle.variante.product.name}>
                        <span>{l.compraDetalle.variante.product.name}</span>
                        <b>× {l.cantidad}</b>
                      </div>
                    ))}
                    {proforma.estado === "APROBADA" && (
                      <div style={{ padding: "8px 12px" }}>
                        <button type="button" className="action-btn danger" disabled={deshaciendo !== null} onClick={() => handleDeshacer(rj.id)}>
                          {deshaciendo === rj.id ? "Deshaciendo..." : "Deshacer recojo"}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </aside>
      </div>

      {modalOpen && (
        <Modal title="Registrar recojo" onClose={() => setModalOpen(false)} maxWidth={620}>
          <form className="form-grid" onSubmit={handleGuardar}>
            <p className="cell-muted" style={{ margin: 0, fontSize: 13 }}>
              Indicá cuántas unidades recogiste de cada línea. Lo que no recojas hoy queda por recoger para otro recojo.
            </p>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              <div>
                <label>Fecha</label>
                <input className="field" type="date" value={fecha} max={hoyISO()} onChange={(e) => setFecha(e.target.value)} required />
              </div>
              <div style={{ flex: 1, minWidth: 200 }}>
                <label>Nota (opcional)</label>
                <input className="field" value={nota} maxLength={300} onChange={(e) => setNota(e.target.value)} placeholder="Ej. el proveedor dejó el resto para la próxima semana" />
              </div>
            </div>
            <div className="table-scroll">
              <table className="table table-minimal table-compact">
                <thead>
                  <tr>
                    <th>Producto</th>
                    <th className="num">Por recoger</th>
                    <th className="num">Recogí hoy</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.resumen
                    .filter((r) => r.porRecoger > 0)
                    .map((r) => (
                      <tr key={r.compraDetalleId}>
                        <td className="cell-primary">{nombreDe(r.compraDetalleId)}</td>
                        <td className="num">{r.porRecoger}</td>
                        <td className="num">
                          <input
                            className="field"
                            type="number"
                            min={0}
                            max={r.porRecoger}
                            value={cantidades[r.compraDetalleId] ?? 0}
                            aria-label={`Unidades recogidas de ${nombreDe(r.compraDetalleId)}`}
                            onChange={(e) =>
                              setCantidades((prev) => ({ ...prev, [r.compraDetalleId]: Math.max(0, Math.min(r.porRecoger, parseInt(e.target.value, 10) || 0)) }))
                            }
                            style={{ width: 80, textAlign: "center" }}
                          />
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            <div>
              <button
                type="button"
                className="link-button"
                onClick={() => setCantidades(Object.fromEntries(datos.resumen.filter((r) => r.porRecoger > 0).map((r) => [r.compraDetalleId, r.porRecoger])))}
              >
                Recogí todo lo que falta
              </button>
            </div>
            {formError && <p className="error-text">{formError}</p>}
            <div className="form-actions">
              <button type="button" className="link-button" onClick={() => setModalOpen(false)}>
                Cancelar
              </button>
              <button type="submit" className="button" disabled={guardando}>
                {guardando ? "Guardando..." : "Registrar recojo"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
