"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError, deshacerEntregaVenta, entregarVenta, getPagosProforma } from "../../lib/api";
import type { Cartera, CuentaPorCobrar, PagosVenta, Proforma, ProformaDetalle } from "../../lib/types";
import { agruparEntregas, filasDeEntrega, listoPara } from "../../lib/proforma-entregas";
import { Modal } from "../Modal";
import { CobroSaldoModal } from "./CobroSaldoModal";
import { LoteAsignacionTable } from "./LoteAsignacionTable";
import { OrigenAsignacion } from "./AsignacionAlmacenTable";

function nombreDe(d: ProformaDetalle): string {
  return `${d.variante.product.name} (${d.variante.variantCode})`;
}

function formatFecha(value: string): string {
  return new Date(value).toLocaleString("es-VE", { timeZone: "America/La_Paz", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

type Filtro = "todas" | "listo" | "faltantes" | "entregadas";

/**
 * Reparto y entregas de una nota de venta aprobada, en una sola tabla por línea: marcar productos como entregados saca
 * del almacén lo reservado en stock físico (consume lotes y baja el stock). Con todo entregado la nota se completa sola;
 * una nota completada cuenta todo como entregado. Las entregas se pueden deshacer mientras la nota siga aprobada.
 * Con notas de muchas líneas se filtra y busca, y cada fila se abre para ver su reparto por almacén y sus entregas.
 */
export function EntregasVenta({ proforma, carterasBs }: { proforma: Proforma; carterasBs: Cartera[] }) {
  const router = useRouter();
  const aprobada = proforma.estado === "APROBADA";
  const completada = proforma.estado === "COMPLETADA";
  const [modal, setModal] = useState<{ inicial: Record<string, number> } | null>(null);
  const [error, setError] = useState("");
  const [deshaciendo, setDeshaciendo] = useState<string | null>(null);
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [q, setQ] = useState("");
  const [vista, setVista] = useState<"producto" | "entrega">("producto");
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set());
  const [gruposAbiertos, setGruposAbiertos] = useState<Set<string>>(new Set());

  const filas = useMemo(() => filasDeEntrega(proforma), [proforma]);
  const grupos = useMemo(() => agruparEntregas(proforma), [proforma]);
  const totalListo = filas.reduce((n, f) => n + f.listo, 0);
  const cuenta = {
    todas: filas.length,
    listo: filas.filter((f) => f.listo > 0).length,
    faltantes: filas.filter((f) => f.falta > 0).length,
    entregadas: filas.filter((f) => f.entregado >= f.d.cantidad).length,
  };
  const visibles = useMemo(() => {
    const t = q.trim().toLowerCase();
    return filas.filter((f) => {
      if (filtro === "listo" && f.listo <= 0) return false;
      if (filtro === "faltantes" && f.falta <= 0) return false;
      if (filtro === "entregadas" && f.entregado < f.d.cantidad) return false;
      if (!t) return true;
      return `${f.d.variante.product.brand?.name ?? ""} ${f.d.variante.product.name} ${f.d.variante.variantCode}`.toLowerCase().includes(t);
    });
  }, [filas, filtro, q]);

  function alternar(set: Set<string>, id: string): Set<string> {
    const n = new Set(set);
    if (n.has(id)) n.delete(id);
    else n.add(id);
    return n;
  }

  async function deshacer(entregaIds: string[], mensaje: string, clave: string) {
    if (!confirm(mensaje)) return;
    setDeshaciendo(clave);
    setError("");
    try {
      for (const id of entregaIds) await deshacerEntregaVenta(proforma.id, id);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setDeshaciendo(null);
      router.refresh();
    }
  }
  const deshacerUna = (entregaId: string) => deshacer([entregaId], "¿Deshacer esta entrega? Las unidades vuelven al stock reservado de esta nota.", entregaId);

  function abrirTodo() {
    setModal({ inicial: Object.fromEntries(filas.filter((f) => f.listo > 0).map((f) => [f.d.id, f.listo])) });
  }

  const FILTROS: { id: Filtro; etiqueta: string; solo?: "aprobada" }[] = [
    { id: "todas", etiqueta: "Todas" },
    { id: "listo", etiqueta: "Listo para entregar", solo: "aprobada" },
    { id: "faltantes", etiqueta: "Con faltantes", solo: "aprobada" },
    { id: "entregadas", etiqueta: "Entregadas" },
  ];

  return (
    <>
      <div className="pf-toolbar">
        <input className="field pf-buscar" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por producto o marca…" aria-label="Buscar en la nota" />
        {vista === "producto" &&
          FILTROS.filter((f) => !f.solo || aprobada).map((f) => (
            <button key={f.id} type="button" className={`pf-pill${filtro === f.id ? " on" : ""}`} onClick={() => setFiltro(f.id)}>
              {f.etiqueta} <span>{cuenta[f.id]}</span>
            </button>
          ))}
        <div className="pf-seg" role="group" aria-label="Vista">
          <button type="button" className={vista === "producto" ? "on" : undefined} onClick={() => setVista("producto")}>
            Por producto
          </button>
          <button type="button" className={vista === "entrega" ? "on" : undefined} onClick={() => setVista("entrega")}>
            Por entrega <span>{grupos.length}</span>
          </button>
        </div>
        {aprobada && totalListo > 0 && (
          <button type="button" className="button pf-todo" onClick={abrirTodo}>
            Entregar todo lo reservado ({totalListo} u.)
          </button>
        )}
      </div>
      {error && <p className="error-text">{error}</p>}

      {vista === "producto" ? (
        <>
          <div className="pf-scroll">
            <table className="table table-minimal table-compact">
              <thead>
                <tr>
                  <th>Marca</th>
                  <th style={{ minWidth: 220 }}>Producto</th>
                  <th className="num">Pedido</th>
                  <th className="num">Entregado</th>
                  {aprobada && <th className="num" title="Reservado en stock físico: se puede entregar ahora">Listo</th>}
                  {aprobada && <th className="num" title="Faltante o reservado en tránsito: todavía no se puede entregar">Falta</th>}
                  <th>Origen</th>
                  {aprobada && <th></th>}
                </tr>
              </thead>
              <tbody>
                {visibles.length === 0 && (
                  <tr>
                    <td colSpan={8} className="cell-muted" style={{ textAlign: "center", padding: 18 }}>
                      Ninguna línea coincide con el filtro.
                    </td>
                  </tr>
                )}
                {visibles.map(({ d, entregado, listo, falta }) => {
                  const abierta = abiertas.has(d.id);
                  const asigs = d.asignaciones.filter((a) => a.cantidad > 0);
                  const entregasLinea = (d.entregas ?? []).slice().sort((a, b) => b.fecha.localeCompare(a.fecha));
                  const marca = d.variante.product.brand?.name;
                  const origenes = Array.from(new Set(asigs.map((a) => (a.origen === "STOCK" ? "Stock" : a.origen === "EN_TRANSITO" ? "En tránsito" : "Por comprar"))));
                  return (
                    <Fragment key={d.id}>
                      <tr className={`pf-fila${abierta ? " abierta" : ""}`} onClick={() => setAbiertas((s) => alternar(s, d.id))}>
                        <td>
                          <span className="pf-caret" aria-hidden="true">{abierta ? "▾" : "▸"}</span>
                          {marca ? <span className="envio-chip-marca">{marca}</span> : <span className="cell-muted">—</span>}
                        </td>
                        <td className="cell-primary">
                          {d.variante.product.name} <span className="cell-muted" style={{ fontWeight: 400 }}>({d.variante.variantCode})</span>
                        </td>
                        <td className="num">{d.cantidad}</td>
                        <td className="num">
                          {entregado >= d.cantidad ? (
                            <span className="badge badge-success">{entregado}</span>
                          ) : entregado > 0 ? (
                            <span className="badge badge-comprado">{entregado} / {d.cantidad}</span>
                          ) : (
                            <span className="cell-muted">—</span>
                          )}
                        </td>
                        {aprobada && <td className="num">{listo > 0 ? <strong>{listo}</strong> : <span className="cell-muted">—</span>}</td>}
                        {aprobada && <td className="num">{falta > 0 ? <span className="badge badge-warn">{falta}</span> : <span className="cell-muted">—</span>}</td>}
                        <td className="cell-muted" style={{ fontSize: 13 }}>{origenes.length > 0 ? origenes.join(" + ") : "—"}</td>
                        {aprobada && (
                          <td className="num" onClick={(e) => e.stopPropagation()}>
                            {listo > 0 && (
                              <button type="button" className="action-btn" onClick={() => setModal({ inicial: { [d.id]: listo } })}>
                                Entregar
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                      {abierta && (
                        <tr className="pf-fila-detalle">
                          <td colSpan={8}>
                            <div className="pf-detalle">
                              <div>
                                <span className="pf-detalle-etq">Reparto por almacén</span>
                                {asigs.length === 0 ? (
                                  <p className="cell-muted" style={{ margin: 0, fontSize: 13 }}>{completada ? "Nota completada: todo se considera entregado." : "Sin reparto."}</p>
                                ) : (
                                  asigs.map((a) => (
                                    <div key={a.id} className="pf-detalle-fila">
                                      <span><OrigenAsignacion asig={a} /></span>
                                      <b>{a.cantidad}</b>
                                    </div>
                                  ))
                                )}
                              </div>
                              <div>
                                <span className="pf-detalle-etq">Entregas de esta línea</span>
                                {entregasLinea.length === 0 ? (
                                  <p className="cell-muted" style={{ margin: 0, fontSize: 13 }}>Todavía no se entregó nada.</p>
                                ) : (
                                  entregasLinea.map((e) => (
                                    <div key={e.id} className="pf-detalle-fila">
                                      <span>
                                        <b>{e.cantidad}</b> · {formatFecha(e.fecha)} · {e.creadoPor.nombre}
                                        {e.nota ? <span className="cell-muted"> · {e.nota}</span> : null}
                                      </span>
                                      {aprobada && (
                                        <button type="button" className="action-btn danger" disabled={deshaciendo !== null} onClick={() => deshacerUna(e.id)}>
                                          {deshaciendo === e.id ? "Deshaciendo..." : "Deshacer"}
                                        </button>
                                      )}
                                    </div>
                                  ))
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="cell-muted pf-pie">
            Mostrando {visibles.length} de {filas.length} líneas · la tabla tiene su propio scroll. Tocá una fila para ver su reparto y sus entregas.
            {completada && " Nota completada: todo se considera entregado."}
          </p>
        </>
      ) : (
        <div className="pf-grupos">
          {grupos.length === 0 && <p className="cell-muted">{completada ? "Nota completada: todo se considera entregado." : "Todavía no hay entregas."}</p>}
          {grupos
            .map((g, i) => ({ g, i }))
            .filter(({ g }) => {
              const t = q.trim().toLowerCase();
              return !t || g.entregas.some((e) => `${e.detalle.variante.product.brand?.name ?? ""} ${e.detalle.variante.product.name}`.toLowerCase().includes(t));
            })
            .map(({ g, i }) => {
              const abierto = gruposAbiertos.has(g.clave) || (i === 0 && !gruposAbiertos.has(`cerrado-${g.clave}`));
              const numero = grupos.length - i;
              return (
                <div className="pf-grupo" key={g.clave}>
                  <div className="pf-grupo-cab">
                    <button
                      type="button"
                      className="pf-grupo-toggle"
                      onClick={() =>
                        setGruposAbiertos((s) => {
                          const n = new Set(s);
                          if (abierto) {
                            n.delete(g.clave);
                            n.add(`cerrado-${g.clave}`);
                          } else {
                            n.add(g.clave);
                            n.delete(`cerrado-${g.clave}`);
                          }
                          return n;
                        })
                      }
                    >
                      <span aria-hidden="true">{abierto ? "▾" : "▸"}</span> <b>Entrega #{numero}</b>
                      <span className="cell-muted"> · {formatFecha(g.fecha)} · {g.creadoPor.nombre}{g.nota ? ` · ${g.nota}` : ""}</span>
                    </button>
                    <span className="cell-muted pf-grupo-tot">{g.entregas.length} productos · {g.unidades} u.</span>
                    {aprobada && (
                      <button
                        type="button"
                        className="action-btn danger"
                        disabled={deshaciendo !== null}
                        onClick={() => deshacer(g.entregas.map((e) => e.id), `¿Deshacer la entrega #${numero}? Las ${g.unidades} unidades de sus ${g.entregas.length} productos vuelven al stock reservado de esta nota.`, g.clave)}
                      >
                        {deshaciendo === g.clave ? "Deshaciendo..." : "Deshacer entrega"}
                      </button>
                    )}
                  </div>
                  {abierto &&
                    g.entregas.map((e) => (
                      <div className="pf-grupo-fila" key={e.id}>
                        {e.detalle.variante.product.brand?.name ? <span className="envio-chip-marca">{e.detalle.variante.product.brand.name}</span> : <span />}
                        <b>{e.detalle.variante.product.name}</b>
                        <span><b>{e.cantidad}</b> u.</span>
                        {aprobada && g.entregas.length > 1 ? (
                          <button type="button" className="link-button" disabled={deshaciendo !== null} onClick={() => deshacerUna(e.id)}>
                            Deshacer esta línea
                          </button>
                        ) : (
                          <span />
                        )}
                      </div>
                    ))}
                </div>
              );
            })}
        </div>
      )}

      {modal && <EntregarModal proforma={proforma} inicial={modal.inicial} carterasBs={carterasBs} onClose={() => setModal(null)} />}
    </>
  );
}

function EntregarModal({ proforma, inicial, carterasBs, onClose }: { proforma: Proforma; inicial: Record<string, number>; carterasBs: Cartera[]; onClose: () => void }) {
  const router = useRouter();
  const lineas = useMemo(() => proforma.detalles.filter((d) => listoPara(d) > 0), [proforma.detalles]);
  const [cantidades, setCantidades] = useState<Record<string, number>>(inicial);
  const [entradas, setEntradas] = useState<Record<string, { loteCompraId: string; cantidad: number }[]>>({});
  const [nota, setNota] = useState("");
  const [pagos, setPagos] = useState<PagosVenta | null>(null);
  const [error, setError] = useState("");
  const [guardando, setGuardando] = useState(false);
  const [cuenta, setCuenta] = useState<CuentaPorCobrar | null>(null);

  useEffect(() => {
    getPagosProforma(proforma.id).then(setPagos).catch(() => {});
  }, [proforma.id]);

  const elegidas = lineas.filter((d) => (cantidades[d.id] ?? 0) > 0);
  const cuadra = elegidas.length > 0 && elegidas.every((d) => (entradas[d.id] ?? []).reduce((n, e) => n + e.cantidad, 0) === cantidades[d.id]);

  async function confirmar() {
    if (!cuadra) return;
    setGuardando(true);
    setError("");
    try {
      const r = await entregarVenta(proforma.id, {
        lineas: elegidas.map((d) => ({ proformaDetalleId: d.id, lotes: entradas[d.id] ?? [] })),
        nota: nota.trim() || undefined,
      });
      if (r.estado === "COMPLETADA" && r.cuentaPorCobrar?.estado === "PENDIENTE") {
        setCuenta(r.cuentaPorCobrar);
        setGuardando(false);
      } else {
        onClose();
        router.refresh();
      }
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
      setGuardando(false);
    }
  }

  if (cuenta) {
    return (
      <CobroSaldoModal
        cuenta={cuenta}
        carterasBs={carterasBs}
        onDone={() => {
          onClose();
          router.refresh();
        }}
      />
    );
  }

  return (
    <Modal title={`Entregar productos — ${proforma.codigo}`} onClose={onClose} maxWidth={820}>
      <p className="cell-muted" style={{ margin: "0 0 12px", fontSize: 13 }}>
        Solo se entrega lo reservado en stock físico de <strong>{proforma.almacen?.nombre}</strong>. Elegí cuántas unidades de cada producto salen
        y de qué lotes (viene en orden FIFO, podés ajustarlo). Con todo entregado la nota se completa sola.
      </p>
      {pagos && pagos.saldo > 0 && (
        <p className="badge badge-warn" style={{ display: "block", whiteSpace: "normal", marginBottom: 12 }}>
          Atención: la nota tiene un saldo pendiente de cobro de Bs {pagos.saldo.toFixed(2)}.
        </p>
      )}

      <table className="table table-minimal table-compact" style={{ marginBottom: 12 }}>
        <thead>
          <tr>
            <th>Producto</th>
            <th className="num">Reservado</th>
            <th className="num">Entregar</th>
          </tr>
        </thead>
        <tbody>
          {lineas.map((d) => {
            const max = listoPara(d);
            return (
              <tr key={d.id}>
                <td className="cell-primary">{nombreDe(d)}</td>
                <td className="num">{max}</td>
                <td className="num">
                  <span className="qty-stepper">
                    <input
                      type="number"
                      min={0}
                      max={max}
                      value={cantidades[d.id] ?? 0}
                      aria-label={`Unidades a entregar de ${d.variante.product.name}`}
                      onChange={(e) => setCantidades((p) => ({ ...p, [d.id]: Math.max(0, Math.min(max, parseInt(e.target.value, 10) || 0)) }))}
                    />
                  </span>
                  <button type="button" className="link-button" style={{ fontSize: 12, marginLeft: 6 }} onClick={() => setCantidades((p) => ({ ...p, [d.id]: max }))}>
                    Todo
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {proforma.almacenId &&
        elegidas.map((d) => (
          <LoteAsignacionTable
            key={`${d.id}-${cantidades[d.id]}`}
            varianteId={d.varianteId}
            almacenId={proforma.almacenId!}
            cantidadRequerida={cantidades[d.id]}
            nombreProducto={nombreDe(d)}
            onChange={(e) => setEntradas((p) => ({ ...p, [d.id]: e }))}
          />
        ))}

      <div className="filter-field" style={{ marginBottom: 12 }}>
        <label className="filter-label">Nota (opcional)</label>
        <input className="field" value={nota} maxLength={300} onChange={(e) => setNota(e.target.value)} placeholder="Ej. retira el cliente" />
      </div>
      {error && <p className="error-text">{error}</p>}
      <div className="form-actions">
        <button type="button" className="link-button" onClick={onClose}>
          Cancelar
        </button>
        <button type="button" className="button" onClick={confirmar} disabled={guardando || !cuadra}>
          {guardando ? "Guardando..." : "Marcar entregado"}
        </button>
      </div>
    </Modal>
  );
}
