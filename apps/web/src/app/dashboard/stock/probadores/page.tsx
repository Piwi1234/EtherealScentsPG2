"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { ApiError, darBajaProbador, getAlmacenes, getDecantDestinos, getMovimientosProbador, getProbadores, probadorADecant } from "../../../../lib/api";
import type { Almacen, MovimientoProbador, Page, ProbadorResumen, ProbadoresRespuesta, ProbadorVariante } from "../../../../lib/types";
import { formatAtributosVisibles } from "../../../../components/proformas/AtributosVisibles";
import { Modal } from "../../../../components/Modal";
import { Selector } from "../../../../components/stock/ExistenciasLista";
import { ThOrden, type Orden } from "../../../../components/stock/ThOrden";

const PAGE_SIZE = 15;

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString("es-VE", { timeZone: "America/La_Paz", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function atributosLabel(variante: ProbadorVariante): string | null {
  const opciones = variante.options.map((o) => `${o.optionValue.attribute.name}: ${o.optionValue.value}`);
  const heredados = formatAtributosVisibles(variante.product.attributeValues, variante.product.variantOptionValues);
  const partes = [...opciones, ...(heredados ? [heredados] : [])];
  return partes.length > 0 ? partes.join(", ") : null;
}

function Producto({ variante }: { variante: ProbadorVariante }) {
  const etiqueta = atributosLabel(variante);
  return (
    <>
      {variante.product.name}
      {etiqueta && <div className="cell-muted" style={{ fontSize: 12, fontWeight: 400 }}>{etiqueta}</div>}
    </>
  );
}

function usd(n: number | string): string {
  return `$ ${Number(n).toFixed(2)}`;
}

/** Sugiere los ml de fábrica de un frasco a partir de sus atributos (ej. "Tamaño: 100 ML" → 100); vacío si no hay ninguno. */
function mlDelFrasco(variante: ProbadorVariante): string {
  for (const o of variante.options) {
    const m = o.optionValue.value.match(/(\d+(?:[.,]\d+)?)\s*ml/i);
    if (m) return String(Math.round(Number(m[1].replace(",", "."))));
  }
  return "";
}

type Pestana = "stock" | "historial";
type FiltroSaldo = "CON_SALDO" | "AGOTADOS" | "TODOS";

const FILTROS_SALDO: { valor: FiltroSaldo; texto: string }[] = [
  { valor: "CON_SALDO", texto: "Con saldo" },
  { valor: "AGOTADOS", texto: "Agotados" },
  { valor: "TODOS", texto: "Todos" },
];

const TIPOS: { valor: string; texto: string }[] = [
  { valor: "", texto: "Todos" },
  { valor: "CONVERSION", texto: "Convertidos" },
  { valor: "A_DECANT", texto: "A decant" },
  { valor: "BAJA", texto: "Bajas" },
];

/** Una fila de puntos por pieza: llenos los que quedan, vacíos los que ya salieron. */
function Puntos({ quedan, total }: { quedan: number; total: number }) {
  const n = Math.min(total, 12);
  return (
    <span className="pr-puntos" aria-hidden="true">
      {Array.from({ length: n }, (_, i) => (
        <i key={i} className={i < quedan ? "on" : undefined} />
      ))}
      {total > n && <small>+{total - n}</small>}
    </span>
  );
}

/**
 * Control interno de probadores: lo que hay ahora (convertidos del stock menos dados de baja) y el historial de
 * conversiones y bajas. Las conversiones se hacen desde Existencias (botón "Probador").
 */
export default function ProbadoresPage() {
  const [almacenes, setAlmacenes] = useState<Almacen[]>([]);
  const [almacenId, setAlmacenId] = useState("");
  const [search, setSearch] = useState("");
  const [buscar, setBuscar] = useState("");
  const [pestana, setPestana] = useState<Pestana>("stock");
  const [filtroSaldo, setFiltroSaldo] = useState<FiltroSaldo>("CON_SALDO");
  const [resumen, setResumen] = useState<ProbadoresRespuesta | null>(null);
  const [movs, setMovs] = useState<Page<MovimientoProbador> | null>(null);
  const [tipo, setTipo] = useState("");
  const [pagina, setPagina] = useState(1);
  const [error, setError] = useState("");

  const [baja, setBaja] = useState<ProbadorResumen | null>(null);
  const [bajaCantidad, setBajaCantidad] = useState("1");
  const [bajaNota, setBajaNota] = useState("");
  const [bajaError, setBajaError] = useState("");
  const [bajando, setBajando] = useState(false);

  const [marcaId, setMarcaId] = useState("");
  const [orden, setOrden] = useState<Orden>({ col: "producto", dir: "asc" });
  const [paginaStock, setPaginaStock] = useState(1);

  // Pasar probadores a decant (ml).
  const [decant, setDecant] = useState<ProbadorResumen | null>(null);
  const [decantDestinos, setDecantDestinos] = useState<ProbadorVariante[] | null>(null);
  const [decantDestinoId, setDecantDestinoId] = useState("");
  const [decantCantidad, setDecantCantidad] = useState("1");
  const [decantMlFrasco, setDecantMlFrasco] = useState("");
  const [decantMl, setDecantMl] = useState("");
  const [decantNota, setDecantNota] = useState("");
  const [decantError, setDecantError] = useState("");
  const [vertiendo, setVertiendo] = useState(false);

  useEffect(() => {
    getAlmacenes({ pageSize: 200 })
      .then((p) => setAlmacenes(p.items))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setBuscar(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  const cargar = useCallback(() => {
    getProbadores({ almacenId: almacenId || undefined, brandId: marcaId || undefined, search: buscar || undefined, incluirAgotados: filtroSaldo !== "CON_SALDO" })
      .then(setResumen)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    getMovimientosProbador({ almacenId: almacenId || undefined, tipo: tipo || undefined, page: pagina, pageSize: PAGE_SIZE })
      .then(setMovs)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [almacenId, marcaId, buscar, filtroSaldo, tipo, pagina]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  // Al cambiar los filtros se vuelve a la primera página.
  useEffect(() => setPaginaStock(1), [almacenId, marcaId, buscar, filtroSaldo]);

  function abrirBaja(fila: ProbadorResumen) {
    setBaja(fila);
    setBajaCantidad("1");
    setBajaNota("");
    setBajaError("");
  }

  async function confirmarBaja() {
    if (!baja) return;
    const cantidad = parseInt(bajaCantidad, 10);
    if (!cantidad || cantidad < 1 || cantidad > baja.saldo) {
      setBajaError(`La cantidad debe estar entre 1 y ${baja.saldo}.`);
      return;
    }
    setBajando(true);
    setBajaError("");
    try {
      await darBajaProbador({ varianteId: baja.varianteId, almacenId: baja.almacenId, cantidad, nota: bajaNota.trim() || undefined });
      setBaja(null);
      cargar();
    } catch (e) {
      setBajaError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setBajando(false);
    }
  }

  function abrirDecant(fila: ProbadorResumen) {
    setDecant(fila);
    setDecantDestinos(null);
    setDecantDestinoId("");
    setDecantCantidad("1");
    setDecantMlFrasco(mlDelFrasco(fila.variante));
    setDecantMl("");
    setDecantNota("");
    setDecantError("");
    getDecantDestinos(fila.varianteId)
      .then((d) => {
        setDecantDestinos(d);
        if (d.length === 1) setDecantDestinoId(d[0].id);
      })
      .catch((e) => setDecantError(e instanceof Error ? e.message : String(e)));
  }

  async function confirmarDecant() {
    if (!decant) return;
    const cantidad = parseInt(decantCantidad, 10);
    const mlFrasco = parseInt(decantMlFrasco, 10);
    const ml = parseInt(decantMl, 10);
    if (!decantDestinoId) return setDecantError("Elige la variante Decants que recibe los ml.");
    if (!cantidad || cantidad < 1 || cantidad > decant.saldo) return setDecantError(`La cantidad de probadores debe estar entre 1 y ${decant.saldo}.`);
    if (!mlFrasco || mlFrasco < 1) return setDecantError("Indica los ml de fábrica del frasco.");
    if (!ml || ml < 1) return setDecantError("Indica cuántos ml rescatas.");
    if (ml > cantidad * mlFrasco) return setDecantError(`No pueden ser más de ${cantidad * mlFrasco} ml (${cantidad} × ${mlFrasco} ml).`);
    setVertiendo(true);
    setDecantError("");
    try {
      await probadorADecant({
        varianteOrigenId: decant.varianteId,
        varianteId: decantDestinoId,
        almacenId: decant.almacenId,
        cantidadProbadores: cantidad,
        mlPorFrasco: mlFrasco,
        mlRescatados: ml,
        nota: decantNota.trim() || undefined,
      });
      setDecant(null);
      cargar();
    } catch (e) {
      setDecantError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setVertiendo(false);
    }
  }

  const sentido = orden.dir === "desc" ? -1 : 1;
  const porNombre = (a: ProbadorResumen, b: ProbadorResumen) => a.variante.product.name.localeCompare(b.variante.product.name, "es", { sensitivity: "base" });
  const filas = (resumen?.items ?? [])
    .filter((r) => filtroSaldo !== "AGOTADOS" || r.saldo <= 0)
    // Por producto (A-Z por defecto) o por los que quedan (saldo).
    .sort((a, b) => (orden.col === "ml" ? (a.saldo - b.saldo) * sentido || porNombre(a, b) : porNombre(a, b) * sentido || a.almacen.nombre.localeCompare(b.almacen.nombre)));
  const paginasStock = Math.max(1, Math.ceil(filas.length / PAGE_SIZE));
  const paginaStockActual = Math.min(paginaStock, paginasStock);
  const filasPagina = filas.slice((paginaStockActual - 1) * PAGE_SIZE, paginaStockActual * PAGE_SIZE);
  const totalPaginas = movs ? Math.max(1, Math.ceil(movs.total / movs.pageSize)) : 1;

  if (error) {
    return (
      <div className="card">
        <p className="error-text">{error}</p>
      </div>
    );
  }

  return (
    <div className="card">
      <div className="ex-head">
        <div>
          <h1 style={{ margin: "0 0 4px", fontSize: 20 }}>Probadores</h1>
          <p className="cell-muted" style={{ margin: 0, fontSize: 13 }}>
            Piezas sacadas del stock para probar: no se venden ni generan ganancia. Para convertir stock en probador, ve a Existencias, abre el producto y usa
            “Probador”.
          </p>
        </div>
      </div>

      <div className="dg-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={pestana === "stock"} className={`dg-tab${pestana === "stock" ? " dg-tab--on" : ""}`} onClick={() => setPestana("stock")}>
          <span>Probadores</span>
          <strong>{resumen ? filas.length : "—"}</strong>
          <small>{resumen ? `perfume${filas.length === 1 ? "" : "s"} · ${resumen.totalPiezas} pieza${resumen.totalPiezas === 1 ? "" : "s"}` : ""}</small>
        </button>
        <button type="button" role="tab" aria-selected={pestana === "historial"} className={`dg-tab${pestana === "historial" ? " dg-tab--on" : ""}`} onClick={() => setPestana("historial")}>
          <span>Historial</span>
          <strong>{movs ? movs.total : "—"}</strong>
          <small>movimiento{movs?.total === 1 ? "" : "s"}</small>
        </button>
      </div>

      {pestana === "stock" && (
        <>
          <div className="ex-toolbar">
            <label className="ex-search">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input type="search" placeholder="Buscar perfume o marca…" aria-label="Buscar probadores" value={search} onChange={(e) => setSearch(e.target.value)} />
            </label>
            <div className="seg" role="group" aria-label="Saldo">
              {FILTROS_SALDO.map((f) => (
                <button key={f.valor} type="button" className={filtroSaldo === f.valor ? "on" : undefined} onClick={() => setFiltroSaldo(f.valor)}>
                  {f.texto}
                </button>
              ))}
            </div>
            <Selector etiqueta="Almacén" texto={almacenes.find((a) => a.id === almacenId)?.nombre ?? "Todos"} activo={Boolean(almacenId)} valor={almacenId} onChange={(v) => { setAlmacenId(v); setPagina(1); }}>
              <option value="">Todos</option>
              {almacenes.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nombre}
                </option>
              ))}
            </Selector>
            <Selector etiqueta="Marca" texto={resumen?.marcas.find((m) => m.id === marcaId)?.name ?? "Todas"} activo={Boolean(marcaId)} valor={marcaId} onChange={setMarcaId}>
              <option value="">Todas</option>
              {(resumen?.marcas ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Selector>
            {Boolean(almacenId || marcaId || search || filtroSaldo !== "CON_SALDO") && (
              <button type="button" className="link-button" onClick={() => { setAlmacenId(""); setMarcaId(""); setSearch(""); setBuscar(""); setFiltroSaldo("CON_SALDO"); setPagina(1); }}>
                Limpiar
              </button>
            )}
          </div>

          {resumen && (
            <div className="ex-kpis" style={{ marginTop: 14 }}>
              <div><span>Piezas en probador</span><strong>{resumen.totalPiezas}</strong></div>
              <div><span>Costo de lo que queda</span><strong>{usd(resumen.totales.costoSaldo)}</strong></div>
              <div><span>Pasados a decant</span><strong>{resumen.totales.aDecant} pieza{resumen.totales.aDecant === 1 ? "" : "s"}</strong><small>{resumen.totales.mlRescatados} ml rescatados</small></div>
              <div>
                <span>Dados de baja</span>
                <strong>{resumen.totales.bajas} pieza{resumen.totales.bajas === 1 ? "" : "s"}</strong>
                {resumen.totales.costoBajas > 0 && <small style={{ color: "#e5675b" }}>{usd(resumen.totales.costoBajas)} de costo</small>}
              </div>
            </div>
          )}

          {!resumen ? (
            <p className="cell-muted">Cargando...</p>
          ) : filas.length === 0 ? (
            <div className="ex-vacio">
              <p>{almacenId || marcaId || buscar || filtroSaldo !== "CON_SALDO" ? "Ningún probador coincide con estos filtros." : "No hay probadores registrados."}</p>
            </div>
          ) : (
            <div className="ex-tabla">
              <div className="table-scroll">
                <table className="table table-minimal table-compact table-cards">
                  <thead>
                    <tr>
                      <ThOrden etiqueta="Producto" col="producto" orden={orden} onOrden={setOrden} minWidth={220} />
                      <th>Almacén</th>
                      <th className="num">Convertidos</th>
                      <th className="num">Bajas</th>
                      <th className="num">A decant</th>
                      <ThOrden etiqueta="Quedan" col="ml" orden={orden} onOrden={setOrden} />
                      <th className="num">Costo conv.</th>
                      <th>Último mov.</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {filasPagina.map((r) => (
                      <tr key={`${r.varianteId}-${r.almacenId}`}>
                        <td className="cell-primary">
                          {r.variante.product.brand && <div className="cell-muted" style={{ fontSize: 11.5, fontWeight: 400 }}>{r.variante.product.brand.name}</div>}
                          <Producto variante={r.variante} />
                        </td>
                        <td className="cell-muted" data-label="Almacén">{r.almacen.nombre}</td>
                        <td className="num" data-label="Convertidos">{r.convertidos}</td>
                        <td className="num" data-label="Bajas">{r.bajas}</td>
                        <td className="num" data-label="A decant">{r.aDecant}</td>
                        <td data-label="Quedan">
                          {r.saldo > 0 ? (
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                              <strong>{r.saldo}</strong>
                              <Puntos quedan={r.saldo} total={r.convertidos} />
                            </span>
                          ) : (
                            <span className="cell-muted">0 · agotado</span>
                          )}
                        </td>
                        <td className="num" data-label="Costo conv.">{usd(r.costoConvertido)}</td>
                        <td className="cell-muted" data-label="Último mov.">{r.ultimoMovimiento ? formatDateTime(r.ultimoMovimiento) : "—"}</td>
                        <td>
                          {r.saldo > 0 && (
                            <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                              <button type="button" className="action-btn" onClick={() => abrirDecant(r)}>
                                Pasar a decant
                              </button>
                              <button type="button" className="action-btn" onClick={() => abrirBaja(r)}>
                                Dar de baja
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {filas.length > PAGE_SIZE && (
            <div className="pagination">
              <button type="button" className={`pagination-btn${paginaStockActual <= 1 ? " disabled" : ""}`} disabled={paginaStockActual <= 1} onClick={() => setPaginaStock(paginaStockActual - 1)}>
                ← Anterior
              </button>
              <span className="pagination-info">
                Página {paginaStockActual} de {paginasStock}
              </span>
              <button type="button" className={`pagination-btn${paginaStockActual >= paginasStock ? " disabled" : ""}`} disabled={paginaStockActual >= paginasStock} onClick={() => setPaginaStock(paginaStockActual + 1)}>
                Siguiente →
              </button>
            </div>
          )}
          <p className="cell-muted" style={{ fontSize: 12, margin: "10px 0 0" }}>
            Costo convertido: lo que costaron las piezas al sacarlas del stock, en dólares. «A decant» son las piezas vertidas para vender por ml; los ml rescatados heredan ese costo.
          </p>
        </>
      )}

      {pestana === "historial" && (
        <>
          <div className="ex-toolbar">
            <div className="seg" role="group" aria-label="Tipo de movimiento">
              {TIPOS.map((t) => (
                <button key={t.valor} type="button" className={tipo === t.valor ? "on" : undefined} onClick={() => { setTipo(t.valor); setPagina(1); }}>
                  {t.texto}
                </button>
              ))}
            </div>
            <Selector etiqueta="Almacén" texto={almacenes.find((a) => a.id === almacenId)?.nombre ?? "Todos"} activo={Boolean(almacenId)} valor={almacenId} onChange={(v) => { setAlmacenId(v); setPagina(1); }}>
              <option value="">Todos</option>
              {almacenes.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nombre}
                </option>
              ))}
            </Selector>
          </div>

          {!movs ? (
            <p className="cell-muted">Cargando...</p>
          ) : movs.items.length === 0 ? (
            <div className="ex-vacio">
              <p>Todavía no hay movimientos.</p>
            </div>
          ) : (
            <>
              <div className="ex-tabla">
                <div className="table-scroll">
                  <table className="table table-minimal table-compact table-cards">
                    <thead>
                      <tr>
                        <th>Fecha</th>
                        <th>Movimiento</th>
                        <th style={{ minWidth: 220 }}>Producto</th>
                        <th>Almacén</th>
                        <th className="num">Cantidad</th>
                        <th className="num">Costo</th>
                        <th>Nota</th>
                        <th>Usuario</th>
                      </tr>
                    </thead>
                    <tbody>
                      {movs.items.map((m, idx) => {
                        const nuevoDia = idx === 0 || new Date(movs.items[idx - 1].fecha).toDateString() !== new Date(m.fecha).toDateString();
                        return (
                          <Fragment key={m.id}>
                            {nuevoDia && (
                              <tr className="dg-dia">
                                <td colSpan={8}>{new Date(m.fecha).toLocaleDateString("es-VE", { weekday: "long", year: "numeric", month: "long", day: "numeric" })}</td>
                              </tr>
                            )}
                            <tr style={m.revertidoAt ? { opacity: 0.55 } : undefined}>
                              <td className="cell-muted" data-label="Fecha">{formatDateTime(m.fecha)}</td>
                              <td data-label="Movimiento">
                                <span className={m.tipo === "BAJA" ? "badge badge-warn" : m.tipo === "A_DECANT" ? "badge badge-accent" : "badge badge-info"}>
                                  {m.tipo === "CONVERSION" ? "Convertido" : m.tipo === "A_DECANT" ? "A decant" : "Baja"}
                                </span>
                                {m.revertidoAt && <span className="badge badge-muted" style={{ marginLeft: 6 }}>Deshecho</span>}
                              </td>
                              <td className="cell-primary">
                                {m.variante.product.brand && <div className="cell-muted" style={{ fontSize: 11.5, fontWeight: 400 }}>{m.variante.product.brand.name}</div>}
                                <Producto variante={m.variante} />
                              </td>
                              <td className="cell-muted" data-label="Almacén">{m.almacen.nombre}</td>
                              <td className="num" data-label="Cantidad">{m.cantidad}</td>
                              <td className="num" data-label="Costo">{m.tipo === "BAJA" ? "—" : usd(m.costoTotal)}</td>
                              <td className="cell-muted" data-label="Nota">{m.nota ?? "—"}</td>
                              <td className="cell-muted" data-label="Usuario">{m.creadoPor.nombre}</td>
                            </tr>
                          </Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
              {totalPaginas > 1 && (
                <div className="pagination">
                  <button type="button" className={`pagination-btn${pagina <= 1 ? " disabled" : ""}`} disabled={pagina <= 1} onClick={() => setPagina((p) => p - 1)}>
                    ← Anterior
                  </button>
                  <span className="pagination-info">
                    Página {pagina} de {totalPaginas}
                  </span>
                  <button type="button" className={`pagination-btn${pagina >= totalPaginas ? " disabled" : ""}`} disabled={pagina >= totalPaginas} onClick={() => setPagina((p) => p + 1)}>
                    Siguiente →
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {decant && (
        <Modal title={`Pasar a decant: ${decant.variante.product.name}`} onClose={() => setDecant(null)} maxWidth={480}>
          <div className="form-grid">
            <p className="cell-muted" style={{ margin: 0, fontSize: 13 }}>
              Vierte lo que queda de los probadores en los decants (ml) del mismo producto. Los ml entran al stock de decants con el costo por ml del frasco; los
              probadores salen del conteo.
            </p>
            <div>
              <label>Variante Decants que recibe los ml</label>
              {decantDestinos === null ? (
                <p className="cell-muted" style={{ margin: 0 }}>Cargando...</p>
              ) : decantDestinos.length === 0 ? (
                <p className="error-text" style={{ margin: 0 }}>Este producto no tiene una variante en ml (Decants). Créala en la ficha del producto.</p>
              ) : (
                <select className="field" value={decantDestinoId} onChange={(e) => setDecantDestinoId(e.target.value)}>
                  <option value="">Elige...</option>
                  {decantDestinos.map((d) => (
                    <option key={d.id} value={d.id}>
                      {atributosLabel(d) ?? d.variantCode}
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div>
              <label>Probadores que se vierten (hay {decant.saldo})</label>
              <input className="field" type="number" min={1} max={decant.saldo} value={decantCantidad} onChange={(e) => setDecantCantidad(e.target.value)} />
            </div>
            <div>
              <label>ml de fábrica de cada frasco</label>
              <input className="field" type="number" min={1} value={decantMlFrasco} onChange={(e) => setDecantMlFrasco(e.target.value)} placeholder="Ej. 100" />
            </div>
            <div>
              <label>ml que rescatas en total{decantMlFrasco && decantCantidad ? ` (hasta ${(parseInt(decantCantidad, 10) || 0) * (parseInt(decantMlFrasco, 10) || 0)})` : ""}</label>
              <input className="field" type="number" min={1} value={decantMl} onChange={(e) => setDecantMl(e.target.value)} placeholder="Ej. 35" />
            </div>
            <div>
              <label>Nota (opcional)</label>
              <input className="field" value={decantNota} maxLength={300} onChange={(e) => setDecantNota(e.target.value)} />
            </div>
            {(() => {
              // Resumen de lo que va a pasar: ml que entran, costo heredado por ml ($) y lo que se pierde por merma.
              const cant = parseInt(decantCantidad, 10) || 0;
              const mlFab = parseInt(decantMlFrasco, 10) || 0;
              const ml = parseInt(decantMl, 10) || 0;
              if (!decant || ml < 1) return null;
              const costoPieza = decant.convertidos > 0 ? decant.costoConvertido / decant.convertidos : 0;
              const merma = cant * mlFab - ml;
              return (
                <div className="pr-resumen">
                  <div><span>Entran a Decants</span><strong>+{ml} ml</strong></div>
                  <div><span>Costo heredado</span><strong>{mlFab > 0 && costoPieza > 0 ? `${usd(costoPieza / mlFab)} / ml` : "—"}</strong></div>
                  <div><span>Merma</span><strong style={merma > 0 ? { color: "#c9a96e" } : undefined}>{merma > 0 ? `${merma} ml` : "0 ml"}</strong></div>
                </div>
              );
            })()}
            {decantError && <p className="error-text">{decantError}</p>}
            <div className="form-actions">
              <button type="button" className="link-button" onClick={() => setDecant(null)}>
                Cancelar
              </button>
              <button type="button" className="button" disabled={vertiendo || decantDestinos?.length === 0} onClick={confirmarDecant}>
                {vertiendo ? "Guardando..." : "Pasar a decant"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {baja && (
        <Modal title={`Dar de baja: ${baja.variante.product.name}`} onClose={() => setBaja(null)} maxWidth={440}>
          <div className="form-grid">
            <p className="cell-muted" style={{ margin: 0, fontSize: 13 }}>
              Para probadores que se agotaron, se perdieron o se dañaron. Baja el conteo de probadores; el stock no se modifica.
            </p>
            <div>
              <label>Cantidad (hay {baja.saldo})</label>
              <input className="field" type="number" min={1} max={baja.saldo} value={bajaCantidad} onChange={(e) => setBajaCantidad(e.target.value)} />
            </div>
            <div>
              <label>Motivo (opcional)</label>
              <input className="field" value={bajaNota} maxLength={300} onChange={(e) => setBajaNota(e.target.value)} placeholder="Ej. se agotó el perfume" />
            </div>
            {bajaError && <p className="error-text">{bajaError}</p>}
            <div className="form-actions">
              <button type="button" className="link-button" onClick={() => setBaja(null)}>
                Cancelar
              </button>
              <button type="button" className="button" disabled={bajando} onClick={confirmarBaja}>
                {bajando ? "Guardando..." : "Dar de baja"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
