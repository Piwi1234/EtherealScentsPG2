"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { TAMANOS_DECANT_ML } from "@app/shared";
import {
  ApiError,
  createEmpaqueDecant,
  darBajaMl,
  deshacerConversionDecant,
  getAlmacenes,
  getDecantCandidatos,
  getDecantCatalogo,
  getDecantDetalle,
  getDecantUsuarios,
  getEmpaquesDecant,
  getDecants,
  getMovimientosDecant,
  ingresarMlDecant,
  updateEmpaqueDecant,
} from "../../../../lib/api";
import { getAuthUser } from "../../../../lib/auth";
import type { Almacen, DecantDetalle, EmpaqueDecant, DecantPresentacionFila, DecantResumen, DecantResumenRespuesta, DecantCandidato, DecantCatalogoRespuesta, MovimientoDecant, MovimientosDecantRespuesta, ProbadorVariante } from "../../../../lib/types";
import { formatAtributosVisibles } from "../../../../components/proformas/AtributosVisibles";
import { Modal } from "../../../../components/Modal";
import { Selector } from "../../../../components/stock/ExistenciasLista";
import { ThOrden, type Orden } from "../../../../components/stock/ThOrden";

const PAGE_SIZE = 15;
const CATALOGO_PAGE_SIZE = 15;
const STOCK_PAGE_SIZE = 15;

type Pestana = "stock" | "catalogo" | "empaques" | "historial";
type Periodo = "" | "hoy" | "7" | "30" | "mes";

const PERIODOS: { valor: Periodo; texto: string }[] = [
  { valor: "", texto: "Todo" },
  { valor: "hoy", texto: "Hoy" },
  { valor: "7", texto: "Últimos 7 días" },
  { valor: "30", texto: "Últimos 30 días" },
  { valor: "mes", texto: "Este mes" },
];

const TIPOS: { valor: string; texto: string }[] = [
  { valor: "", texto: "Todos" },
  { valor: "CONVERSION", texto: "Convertidos" },
  { valor: "DESDE_PROBADOR", texto: "Desde probador" },
  { valor: "INGRESO", texto: "Regularizaciones" },
  { valor: "BAJA", texto: "Bajas de ml" },
];

const ESTADOS_CATALOGO: { valor: string; texto: string }[] = [
  { valor: "SE_VENDE", texto: "Se venden" },
  { valor: "SIN_ML", texto: "Sin ml" },
];

const ESTADO_CATALOGO: Record<string, { texto: string; clase: string }> = {
  SE_VENDE: { texto: "Se vende", clase: "badge badge-ok" },
  SIN_ML: { texto: "Sin ml", clase: "badge badge-warn" },
};

const ESTADOS: { valor: string; texto: string }[] = [
  { valor: "", texto: "Todos" },
  { valor: "RESERVADOS", texto: "Con reservados" },
  { valor: "SIN_PRESENTACIONES", texto: "Sin presentaciones" },
];

function dia(d: Date): string {
  const mes = String(d.getMonth() + 1).padStart(2, "0");
  return `${d.getFullYear()}-${mes}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Rango de fechas (AAAA-MM-DD, inclusive) de un período rápido. */
function rangoDe(periodo: Periodo): { desde?: string; hasta?: string } {
  const hoy = new Date();
  if (periodo === "hoy") return { desde: dia(hoy), hasta: dia(hoy) };
  if (periodo === "7" || periodo === "30") {
    const inicio = new Date(hoy);
    inicio.setDate(inicio.getDate() - (periodo === "7" ? 6 : 29));
    return { desde: dia(inicio), hasta: dia(hoy) };
  }
  if (periodo === "mes") return { desde: dia(new Date(hoy.getFullYear(), hoy.getMonth(), 1)), hasta: dia(hoy) };
  return {};
}

function formatDateTime(value: string): string {
  return new Date(value).toLocaleString("es-VE", { timeZone: "America/La_Paz", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("es-VE", { day: "numeric", month: "short", year: "numeric" });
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
      <span className="cell-muted" style={{ display: "block", fontSize: 11.5, fontWeight: 400 }}>{variante.product.brand?.name ?? ""}</span>
      {variante.product.name}
      {etiqueta && <div className="cell-muted" style={{ fontSize: 12, fontWeight: 400 }}>{etiqueta}</div>}
    </>
  );
}

const nf2 = (n: number) => n.toLocaleString("es-VE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const bs = (n: number | null) => (n === null ? "—" : `Bs ${nf2(n)}`);
const usd = (n: number | string) => `$ ${Number(n).toFixed(2)}`;

/** Precio de venta de una presentación con su descuento vigente ya restado (0 si no tiene o ya venció). */
function descuentoVigenteBs(p: DecantPresentacionFila): number {
  const d = Number(p.descuentoBs ?? 0);
  if (!(d > 0)) return 0;
  if (p.ofertaFlashHasta && new Date(p.ofertaFlashHasta).getTime() <= Date.now()) return 0;
  return d;
}
function precioVigenteBs(p: DecantPresentacionFila): number {
  return Math.max(0, Number(p.precioVentaBs) - descuentoVigenteBs(p));
}

/** Precio por ml de las presentaciones activas: un valor o el rango "mín – máx". */
function precioPorMl(presentaciones: DecantPresentacionFila[]): string {
  const valores = presentaciones.filter((p) => p.activo).map((p) => precioVigenteBs(p) / p.cantidadMl);
  if (valores.length === 0) return "—";
  const min = Math.min(...valores);
  const max = Math.max(...valores);
  return Math.abs(max - min) < 0.005 ? nf2(min) : `${nf2(min)} – ${nf2(max)}`;
}

const ETIQUETA_ORIGEN: Record<string, string> = { CONVERSION: "desde frascos", DESDE_PROBADOR: "desde probador", INGRESO: "regularización", BAJA: "baja" };
const ETIQUETA_TIPO: Record<MovimientoDecant["tipo"], { texto: string; clase: string }> = {
  CONVERSION: { texto: "Convertido", clase: "badge badge-ok" },
  DESDE_PROBADOR: { texto: "Desde probador", clase: "badge badge-info" },
  INGRESO: { texto: "Regularización", clase: "badge badge-accent" },
  BAJA: { texto: "Baja de ml", clase: "badge badge-warn" },
};

/**
 * Decants (gestión): dos pestañas. «Stock de ml» lista lo que hay con su costo y precio por ml y abre un panel lateral con
 * lotes, presentaciones y últimos movimientos; «Historial» trae los movimientos con filtros y totales. Los ml entran desde
 * Probadores o por un ingreso excepcional (regularización, solo Admin); las presentaciones se crean en la ficha del producto.
 */
export default function DecantsPage() {
  const [pestana, setPestana] = useState<Pestana>("stock");
  const [almacenes, setAlmacenes] = useState<Almacen[]>([]);
  const [almacenId, setAlmacenId] = useState("");
  const [error, setError] = useState("");
  const [accionError, setAccionError] = useState("");
  const [esAdmin, setEsAdmin] = useState(false);
  useEffect(() => setEsAdmin(getAuthUser()?.rol === "ADMIN"), []);

  // Ingreso excepcional (regularización) de ml, solo Admin.
  const [ingresoAbierto, setIngresoAbierto] = useState(false);
  const [ingBusqueda, setIngBusqueda] = useState("");
  const [ingCandidatos, setIngCandidatos] = useState<DecantCandidato[]>([]);
  const [ingVariante, setIngVariante] = useState<DecantCandidato | null>(null);
  const [ingAlmacenId, setIngAlmacenId] = useState("");
  const [ingMl, setIngMl] = useState("");
  const [ingCosto, setIngCosto] = useState("");
  const [ingNota, setIngNota] = useState("");
  const [ingError, setIngError] = useState("");
  const [ingGuardando, setIngGuardando] = useState(false);

  // Stock de ml
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [estado, setEstado] = useState("");
  const [marcaId, setMarcaId] = useState("");
  const [resumen, setResumen] = useState<DecantResumenRespuesta | null>(null);

  // Catálogo: todos los perfumes con su variante Decants
  const [catSearchInput, setCatSearchInput] = useState("");
  const [catSearch, setCatSearch] = useState("");
  const [catEstado, setCatEstado] = useState("SE_VENDE");
  const [catPagina, setCatPagina] = useState(1);
  const [catOrden, setCatOrden] = useState<Orden>({ col: "producto", dir: "asc" });
  const [stockOrden, setStockOrden] = useState<Orden>({ col: "producto", dir: "asc" });
  const [stockPagina, setStockPagina] = useState(1);
  const [catMarcaId, setCatMarcaId] = useState("");
  const [catalogo, setCatalogo] = useState<DecantCatalogoRespuesta | null>(null);

  // Empaques por tamaño (ml): el costo se escribe una sola vez y vale para todas las presentaciones de ese empaque.
  const [empaques, setEmpaques] = useState<EmpaqueDecant[]>([]);
  const [empaquesError, setEmpaquesError] = useState("");
  const [nuevoEmpaque, setNuevoEmpaque] = useState<{ nombre: string; cantidadMl: string; costoBs: string } | null>(null);
  const cargarEmpaques = useCallback(() => {
    getEmpaquesDecant()
      .then(setEmpaques)
      .catch((e) => setEmpaquesError(e instanceof ApiError ? e.message : String(e)));
  }, []);
  useEffect(() => cargarEmpaques(), [cargarEmpaques]);

  async function guardarEmpaque(id: string, cambios: { costoBs?: number; activo?: boolean }) {
    setEmpaquesError("");
    try {
      await updateEmpaqueDecant(id, cambios);
    } catch (e) {
      setEmpaquesError(e instanceof ApiError ? e.message : String(e));
    }
    cargarEmpaques();
    // Los márgenes del catálogo y del panel dependen del costo del empaque.
    if (cambios.costoBs !== undefined) cargarTodo();
  }

  async function agregarEmpaque(e: React.FormEvent) {
    e.preventDefault();
    if (!nuevoEmpaque) return;
    setEmpaquesError("");
    try {
      await createEmpaqueDecant({ nombre: nuevoEmpaque.nombre.trim(), cantidadMl: Number(nuevoEmpaque.cantidadMl), costoBs: Number(nuevoEmpaque.costoBs || 0) });
      setNuevoEmpaque(null);
      cargarEmpaques();
    } catch (err) {
      setEmpaquesError(err instanceof ApiError ? err.message : String(err));
    }
  }

  // Panel de detalle
  const [abiertoSel, setAbierto] = useState<DecantResumen | null>(null);
  // El panel muestra siempre la fila ACTUAL de la tabla (no la copia de cuando se abrió): al deshacer o hacer una baja los ml, el costo y el
  // valor se actualizan solos, y si el perfume se queda sin ml el panel se cierra.
  const abierto = abiertoSel
    ? (resumen ? (resumen.items.find((r) => r.varianteId === abiertoSel.varianteId && r.almacenId === abiertoSel.almacenId) ?? null) : abiertoSel)
    : null;
  const [detalle, setDetalle] = useState<DecantDetalle | null>(null);
  const [cargandoDetalle, setCargandoDetalle] = useState(false);

  // Historial
  const [histSearchInput, setHistSearchInput] = useState("");
  const [histSearch, setHistSearch] = useState("");
  const [tipo, setTipo] = useState("");
  const [periodo, setPeriodo] = useState<Periodo>("");
  const [usuarioId, setUsuarioId] = useState("");
  const [usuarios, setUsuarios] = useState<{ id: string; nombre: string }[]>([]);
  const [pagina, setPagina] = useState(1);
  const [movs, setMovs] = useState<MovimientosDecantRespuesta | null>(null);

  // Baja de ml
  const [baja, setBaja] = useState<DecantResumen | null>(null);
  const [bajaMl, setBajaMl] = useState("");
  const [bajaNota, setBajaNota] = useState("");
  const [bajaError, setBajaError] = useState("");
  const [bajando, setBajando] = useState(false);

  useEffect(() => {
    getAlmacenes({ pageSize: 200 })
      .then((p) => setAlmacenes(p.items))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
    getDecantUsuarios().then(setUsuarios).catch(() => {});
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const t = setTimeout(() => setCatSearch(catSearchInput.trim()), 300);
    return () => clearTimeout(t);
  }, [catSearchInput]);

  useEffect(() => {
    const t = setTimeout(() => {
      setHistSearch(histSearchInput.trim());
      setPagina(1);
    }, 300);
    return () => clearTimeout(t);
  }, [histSearchInput]);

  const cargarStock = useCallback(() => {
    getDecants({ almacenId: almacenId || undefined, search: search || undefined, brandId: marcaId || undefined, estado: estado || undefined })
      .then(setResumen)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [almacenId, search, marcaId, estado]);

  const cargarHistorial = useCallback(() => {
    const { desde, hasta } = rangoDe(periodo);
    getMovimientosDecant({ almacenId: almacenId || undefined, tipo: tipo || undefined, usuarioId: usuarioId || undefined, search: histSearch || undefined, desde, hasta, page: pagina, pageSize: PAGE_SIZE })
      .then(setMovs)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [almacenId, tipo, usuarioId, histSearch, periodo, pagina]);

  const cargarCatalogo = useCallback(() => {
    getDecantCatalogo({ search: catSearch || undefined, brandId: catMarcaId || undefined, estado: catEstado, orden: catOrden.col, dir: catOrden.dir, page: catPagina, pageSize: CATALOGO_PAGE_SIZE })
      .then(setCatalogo)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [catSearch, catMarcaId, catEstado, catOrden, catPagina]);

  useEffect(cargarStock, [cargarStock]);
  useEffect(cargarCatalogo, [cargarCatalogo]);
  useEffect(cargarHistorial, [cargarHistorial]);

  function cargarTodo() {
    cargarStock();
    cargarCatalogo();
    cargarHistorial();
    if (abierto) abrirPanel(abierto);
  }

  function abrirPanel(fila: DecantResumen) {
    setAbierto(fila);
    setCargandoDetalle(true);
    getDecantDetalle(fila.varianteId, fila.almacenId)
      .then(setDetalle)
      .catch((e) => setAccionError(e instanceof Error ? e.message : String(e)))
      .finally(() => setCargandoDetalle(false));
  }

  function cerrarPanel() {
    setAbierto(null);
    setDetalle(null);
  }

  function verHistorialDe(fila: DecantResumen) {
    setHistSearchInput(fila.variante.product.name);
    setHistSearch(fila.variante.product.name);
    setPagina(1);
    cerrarPanel();
    setPestana("historial");
  }

  function abrirBaja(fila: DecantResumen) {
    setBaja(fila);
    setBajaMl("");
    setBajaNota("");
    setBajaError("");
  }

  async function confirmarBaja() {
    if (!baja) return;
    const ml = parseInt(bajaMl, 10);
    if (!ml || ml < 1 || ml > baja.mlDisponibles) {
      setBajaError(`Los ml deben estar entre 1 y ${baja.mlDisponibles}.`);
      return;
    }
    setBajando(true);
    setBajaError("");
    try {
      await darBajaMl({ varianteId: baja.varianteId, almacenId: baja.almacenId, cantidadMl: ml, nota: bajaNota.trim() || undefined });
      setBaja(null);
      cerrarPanel();
      cargarStock();
      cargarHistorial();
    } catch (e) {
      setBajaError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setBajando(false);
    }
  }

  // Al elegir el perfume, el costo por ml arranca con el que sale del precio de compra actual de su frasco (se puede cambiar).
  function elegirPerfume(v: DecantCandidato | null) {
    setIngVariante(v);
    setIngCosto(v && v.sugerencias.length > 0 ? String(v.sugerencias[0].costoMlBs) : "");
  }

  function abrirIngreso(fila?: DecantResumen) {
    setIngBusqueda("");
    setIngCandidatos([]);
    setIngVariante(null);
    // Por defecto: el del panel o el filtro, si no «Santa Cruz», y si no el único que haya.
    const santaCruz = almacenes.find((a) => a.nombre.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().includes("santa cruz"));
    setIngAlmacenId(fila?.almacenId ?? (almacenId || santaCruz?.id || (almacenes.length === 1 ? almacenes[0].id : "")));
    if (fila) {
      // Desde el panel de un perfume: ya viene elegido, con su costo sugerido.
      getDecantCandidatos(fila.variante.product.name)
        .then((cs) => {
          const c = cs.find((x) => x.id === fila.varianteId);
          if (c) elegirPerfume(c);
        })
        .catch((e) => setIngError(e instanceof Error ? e.message : String(e)));
    }
    setIngMl("");
    setIngCosto("");
    setIngNota("");
    setIngError("");
    setIngresoAbierto(true);
  }

  useEffect(() => {
    if (!ingresoAbierto || ingVariante) return;
    const t = setTimeout(() => {
      getDecantCandidatos(ingBusqueda)
        .then(setIngCandidatos)
        .catch((e) => setIngError(e instanceof Error ? e.message : String(e)));
    }, 250);
    return () => clearTimeout(t);
  }, [ingresoAbierto, ingBusqueda, ingVariante]);

  async function confirmarIngreso() {
    setIngError("");
    const ml = Number(ingMl);
    if (!ingVariante) return setIngError("Elige el perfume.");
    if (!ingAlmacenId) return setIngError("Elige el almacén.");
    if (!Number.isInteger(ml) || ml < 1) return setIngError("Indica los ml (número entero).");
    if (!(Number(ingCosto) > 0)) return setIngError("Indica el costo por ml en Bs (debe ser mayor que 0).");
    if (ingNota.trim().length < 5) return setIngError("Escribe el motivo (mínimo 5 caracteres).");
    setIngGuardando(true);
    try {
      await ingresarMlDecant({ varianteId: ingVariante.id, almacenId: ingAlmacenId, cantidadMl: ml, costoPorMlBs: Number(ingCosto), nota: ingNota.trim() });
      setIngresoAbierto(false);
      cargarTodo();
    } catch (e) {
      setIngError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setIngGuardando(false);
    }
  }

  async function deshacer(m: MovimientoDecant) {
    const que = m.tipo === "INGRESO" ? `Se quitan ${m.cantidadMl} ml del stock.` : m.tipo === "DESDE_PROBADOR" ? `Los probadores vuelven al conteo y se quitan ${m.cantidadMl} ml.` : `Los frascos vuelven al stock y se quitan ${m.cantidadMl} ml.`;
    if (!confirm(`¿Deshacer este movimiento? ${que}`)) return;
    setAccionError("");
    try {
      await deshacerConversionDecant(m.id);
      cargarTodo();
    } catch (e) {
      setAccionError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    }
  }

  const hayFiltrosStock = Boolean(almacenId || searchInput || estado || marcaId);
  const hayFiltrosHist = Boolean(almacenId || histSearchInput || tipo || periodo || usuarioId);
  const totalPaginas = movs ? Math.max(1, Math.ceil(movs.total / movs.pageSize)) : 1;
  const items = resumen?.items ?? [];
  const sentidoStock = stockOrden.dir === "desc" ? -1 : 1;
  const itemsOrdenados = [...items].sort((a, b) =>
    stockOrden.col === "ml"
      ? (a.mlDisponibles - b.mlDisponibles) * sentidoStock || a.variante.product.name.localeCompare(b.variante.product.name, "es", { sensitivity: "base" })
      : a.variante.product.name.localeCompare(b.variante.product.name, "es", { sensitivity: "base" }) * sentidoStock || a.almacen.nombre.localeCompare(b.almacen.nombre),
  );
  const paginasStock = Math.max(1, Math.ceil(itemsOrdenados.length / STOCK_PAGE_SIZE));
  const paginaStock = Math.min(stockPagina, paginasStock);
  const itemsPagina = itemsOrdenados.slice((paginaStock - 1) * STOCK_PAGE_SIZE, paginaStock * STOCK_PAGE_SIZE);
  // Al cambiar los filtros se vuelve a la primera página.
  useEffect(() => setStockPagina(1), [search, estado, marcaId, almacenId]);
  const maxMlFisicos = Math.max(1, ...items.map((i) => i.mlFisicos));

  if (error) {
    return (
      <div className="card">
        <p className="error-text">{error}</p>
      </div>
    );
  }

  const selectorAlmacen = (
    <Selector etiqueta="Almacén" texto={almacenes.find((a) => a.id === almacenId)?.nombre ?? "Todos"} activo={Boolean(almacenId)} valor={almacenId} onChange={(v) => { setAlmacenId(v); setPagina(1); }}>
      <option value="">Todos</option>
      {almacenes.map((a) => (
        <option key={a.id} value={a.id}>
          {a.nombre}
        </option>
      ))}
    </Selector>
  );

  return (
    <div className="card">
      <div className="ex-head">
        <div>
          <h1 style={{ margin: "0 0 4px", fontSize: 20 }}>Decants</h1>
          <p className="cell-muted" style={{ margin: 0, fontSize: 13 }}>
            Stock de ml y el historial de lo que entró y salió. Los ml entran desde Probadores; lo que ya existía físicamente y nunca se registró lo ingresa un Admin como regularización.
          </p>
        </div>
        {esAdmin && (
          <button type="button" className="button" onClick={() => abrirIngreso()}>
            Ingresar ml (regularización)
          </button>
        )}
      </div>

      <div className="dg-tabs" role="tablist">
        <button type="button" role="tab" aria-selected={pestana === "stock"} className={`dg-tab${pestana === "stock" ? " dg-tab--on" : ""}`} onClick={() => setPestana("stock")}>
          <span>Stock de ml</span>
          <strong>{resumen ? items.length : "—"}</strong>
          <small>{resumen ? `perfume${items.length === 1 ? "" : "s"} · ${resumen.resumen.mlDisponibles} ml` : ""}</small>
        </button>
        <button type="button" role="tab" aria-selected={pestana === "catalogo"} className={`dg-tab${pestana === "catalogo" ? " dg-tab--on" : ""}`} onClick={() => setPestana("catalogo")}>
          <span>Catálogo</span>
          <strong>{catalogo ? catalogo.resumen.total : "—"}</strong>
          <small>perfumes con decants</small>
        </button>
        <button type="button" role="tab" aria-selected={pestana === "empaques"} className={`dg-tab${pestana === "empaques" ? " dg-tab--on" : ""}`} onClick={() => setPestana("empaques")}>
          <span>Empaques</span>
          <strong>{empaques.length || "—"}</strong>
          <small>costo por tamaño</small>
        </button>
        <button type="button" role="tab" aria-selected={pestana === "historial"} className={`dg-tab${pestana === "historial" ? " dg-tab--on" : ""}`} onClick={() => setPestana("historial")}>
          <span>Historial</span>
          <strong>{movs ? movs.total : "—"}</strong>
          <small>movimiento{movs?.total === 1 ? "" : "s"}</small>
        </button>
      </div>

      {accionError && <p className="error-text">{accionError}</p>}

      {pestana === "stock" && (
        <>
          <div className="ex-toolbar">
            <label className="ex-search">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input type="search" placeholder="Buscar perfume o marca…" aria-label="Buscar decants" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
            </label>
            <div className="seg" role="group" aria-label="Estado">
              {ESTADOS.map((e) => (
                <button key={e.valor} type="button" className={estado === e.valor ? "on" : undefined} onClick={() => setEstado(e.valor)}>
                  {e.texto}
                </button>
              ))}
            </div>
            {selectorAlmacen}
            <Selector etiqueta="Marca" texto={resumen?.marcas.find((m) => m.id === marcaId)?.name ?? "Todas"} activo={Boolean(marcaId)} valor={marcaId} onChange={setMarcaId}>
              <option value="">Todas</option>
              {(resumen?.marcas ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Selector>
            {hayFiltrosStock && (
              <button type="button" className="link-button" onClick={() => { setAlmacenId(""); setSearchInput(""); setEstado(""); setMarcaId(""); }}>
                Limpiar
              </button>
            )}
          </div>

          {resumen && (
            <div className="ex-kpis" style={{ marginTop: 14 }}>
              <div><span>ml disponibles</span><strong>{resumen.resumen.mlDisponibles}</strong></div>
              <div><span>Valor del stock (costo)</span><strong>{bs(resumen.resumen.valorBs)}</strong></div>
              <div><span>Costo promedio por ml</span><strong>{bs(resumen.resumen.costoMlBs)}</strong></div>
              <div>
                <span>Sin presentaciones</span>
                <strong style={resumen.resumen.sinPresentaciones > 0 ? { color: "#c9a96e" } : undefined}>{resumen.resumen.sinPresentaciones}</strong>
                {resumen.resumen.sinPresentaciones > 0 && <small>no se pueden vender en la web</small>}
              </div>
            </div>
          )}

          {!resumen ? (
            <p className="cell-muted">Cargando...</p>
          ) : items.length === 0 ? (
            <div className="ex-vacio">
              <p>{hayFiltrosStock ? "Ningún decant coincide con estos filtros." : "No hay ml en stock."}</p>
            </div>
          ) : (
            <div className="ex-tabla">
              <div className="table-scroll">
                <table className="table table-minimal table-compact table-cards">
                  <thead>
                    <tr>
                      <ThOrden etiqueta="Producto" col="producto" orden={stockOrden} onOrden={setStockOrden} minWidth={220} />
                      <th>Almacén</th>
                      <ThOrden etiqueta="ml disp." col="ml" orden={stockOrden} onOrden={setStockOrden} num />
                      <th className="num">Costo / ml</th>
                      <th className="num">Precio / ml</th>
                      <th>Presentaciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    {itemsPagina.map((r) => {
                      const activas = r.presentaciones.filter((p) => p.activo);
                      const sinPres = activas.length === 0;
                      return (
                        <tr
                          key={`${r.varianteId}-${r.almacenId}`}
                          className={`ex-fila${abierto?.varianteId === r.varianteId && abierto.almacenId === r.almacenId ? " ex-fila--abierta" : ""}`}
                          tabIndex={0}
                          aria-label={`Ver el detalle de ${r.variante.product.name}`}
                          onClick={() => abrirPanel(r)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" || e.key === " ") {
                              e.preventDefault();
                              abrirPanel(r);
                            }
                          }}
                        >
                          <td className="cell-primary">
                            <Producto variante={r.variante} />
                          </td>
                          <td className="cell-muted" data-label="Almacén">{r.almacen.nombre}</td>
                          <td className="num" data-label="ml disp.">
                            <strong>{r.mlDisponibles}</strong>
                            {r.mlReservados > 0 && <span className="ex-estado ex-estado--warn">{r.mlReservados} reservados</span>}
                            <div className="dg-nivel" aria-hidden="true">
                              <i style={{ width: `${Math.max(3, Math.min(100, (r.mlFisicos / maxMlFisicos) * 100))}%` }} />
                            </div>
                          </td>
                          <td className="num" data-label="Costo / ml">
                            {bs(r.costoMlBs)}
                            {r.costoProximoMlBs !== null && r.costoMlBs !== null && Math.abs(r.costoProximoMlBs - r.costoMlBs) >= 0.0001 && (
                              <small className="cell-muted" style={{ display: "block", fontSize: 11 }}>próx. {bs(r.costoProximoMlBs)}</small>
                            )}
                          </td>
                          <td className="num" data-label="Precio / ml">{precioPorMl(r.presentaciones)}</td>
                          <td data-label="Presentaciones">
                            {sinPres ? (
                              <span className="dg-sin">Sin presentaciones · no se vende</span>
                            ) : (
                              <span className="dg-chips">
                                {activas.map((p) => {
                                  // Punto: verde si la presentación deja margen sobre el costo (ml × costo por ml + empaque), rojo si da pérdida.
                                  const costoRef = r.costoProximoMlBs ?? r.costoMlBs;
                                  const margen = costoRef === null ? null : precioVigenteBs(p) - (costoRef * p.cantidadMl + Number(p.costoEmpaqueBs));
                                  return (
                                    <span className="dg-chip" key={p.id} title={margen === null ? undefined : `Margen: Bs ${nf2(margen)}`}>
                                      {margen !== null && <i className={`dg-dot ${margen < 0 ? "dg-dot--mal" : "dg-dot--bien"}`} />}
                                      {p.cantidadMl} ml · Bs {precioVigenteBs(p)}
                                      {descuentoVigenteBs(p) > 0 && <em style={{ marginLeft: 4, fontStyle: "normal", opacity: 0.7 }}>(−{descuentoVigenteBs(p)})</em>}
                                    </span>
                                  );
                                })}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {itemsOrdenados.length > STOCK_PAGE_SIZE && (
            <div className="pagination">
              <button type="button" className={`pagination-btn${paginaStock <= 1 ? " disabled" : ""}`} disabled={paginaStock <= 1} onClick={() => setStockPagina(paginaStock - 1)}>
                ← Anterior
              </button>
              <span className="pagination-info">
                Página {paginaStock} de {paginasStock}
              </span>
              <button type="button" className={`pagination-btn${paginaStock >= paginasStock ? " disabled" : ""}`} disabled={paginaStock >= paginasStock} onClick={() => setStockPagina(paginaStock + 1)}>
                Siguiente →
              </button>
            </div>
          )}
          <p className="cell-muted" style={{ fontSize: 12, margin: "10px 0 0" }}>
            Costo/ml: promedio de los lotes de ml (si el lote que sale primero cuesta distinto, se muestra como «próx.»), en Bs, con el tipo de cambio de cada compra. Precio/ml: precio de cada presentación activa ÷ sus ml. El punto de cada presentación es verde si deja margen sobre el costo del próximo lote y rojo si da pérdida.
          </p>
        </>
      )}

      {pestana === "catalogo" && (
        <>
          <div className="ex-toolbar">
            <label className="ex-search">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input type="search" placeholder="Buscar perfume o marca…" aria-label="Buscar en el catálogo de decants" value={catSearchInput} onChange={(e) => { setCatSearchInput(e.target.value); setCatPagina(1); }} />
            </label>
            <div className="seg" role="group" aria-label="Estado del decant">
              {ESTADOS_CATALOGO.map((e) => (
                <button key={e.valor} type="button" className={catEstado === e.valor ? "on" : undefined} onClick={() => { setCatEstado(e.valor); setCatPagina(1); }}>
                  {e.texto}
                </button>
              ))}
            </div>
            <Selector etiqueta="Marca" texto={catalogo?.marcas.find((m) => m.id === catMarcaId)?.name ?? "Todas"} activo={Boolean(catMarcaId)} valor={catMarcaId} onChange={(v) => { setCatMarcaId(v); setCatPagina(1); }}>
              <option value="">Todas</option>
              {(catalogo?.marcas ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </Selector>
            {Boolean(catSearchInput || catMarcaId) && (
              <button type="button" className="link-button" onClick={() => { setCatSearchInput(""); setCatSearch(""); setCatMarcaId(""); setCatPagina(1); }}>
                Limpiar
              </button>
            )}
          </div>

          {catalogo && (
            <div className="ex-kpis" style={{ marginTop: 14 }}>
              <div><span>En el catálogo</span><strong>{catalogo.resumen.total}</strong><small>perfumes con presentaciones activas</small></div>
              <div><span>Se venden</span><strong style={{ color: "#3fb68b" }}>{catalogo.resumen.seVenden}</strong><small>con presentaciones y ml</small></div>
              <div><span>Sin ml</span><strong style={catalogo.resumen.sinMl > 0 ? { color: "#c9a96e" } : undefined}>{catalogo.resumen.sinMl}</strong><small>no se pueden vender</small></div>
            </div>
          )}

          {!catalogo ? (
            <p className="cell-muted">Cargando...</p>
          ) : catalogo.items.length === 0 ? (
            <div className="ex-vacio">
              <p>Ningún perfume coincide con estos filtros.</p>
            </div>
          ) : (
            <div className="ex-tabla">
              <div className="table-scroll">
                <table className="table table-minimal table-compact table-cards">
                  <thead>
                    <tr>
                      <ThOrden etiqueta="Perfume" col="producto" orden={catOrden} onOrden={(o) => { setCatOrden(o); setCatPagina(1); }} minWidth={220} />
                      <th>Estado</th>
                      <th>Presentaciones</th>
                      <ThOrden etiqueta="ml disp." col="ml" orden={catOrden} onOrden={(o) => { setCatOrden(o); setCatPagina(1); }} num />
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {catalogo.items.map((it) => {
                      const activas = it.presentaciones.filter((p) => p.activo);
                      const estadoCat = ESTADO_CATALOGO[it.estado];
                      return (
                        <tr key={it.id}>
                          <td className="cell-primary">
                            <Producto variante={it} />
                          </td>
                          <td data-label="Estado">
                            <span className={estadoCat.clase}>{estadoCat.texto}</span>
                          </td>
                          <td data-label="Presentaciones">
                            {activas.length === 0 ? (
                              <span className="cell-muted">—</span>
                            ) : (
                              <span className="dg-chips">
                                {activas.map((p) => (
                                  <span className="dg-chip" key={p.id}>
                                    {p.cantidadMl} ml · Bs {precioVigenteBs(p)}
                                    {descuentoVigenteBs(p) > 0 && <em style={{ marginLeft: 4, fontStyle: "normal", opacity: 0.7 }}>(−{descuentoVigenteBs(p)})</em>}
                                  </span>
                                ))}
                              </span>
                            )}
                          </td>
                          <td className="num" data-label="ml disp.">
                            <strong>{it.mlDisponibles}</strong>
                          </td>
                          <td className="num">
                            <Link href={`/dashboard/products/${it.product.id}/edit`} className="link-button">
                              Gestionar
                            </Link>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {catalogo && catalogo.total > catalogo.pageSize && (
            <div className="pagination">
              <button type="button" className={`pagination-btn${catPagina <= 1 ? " disabled" : ""}`} disabled={catPagina <= 1} onClick={() => setCatPagina((p) => p - 1)}>
                ← Anterior
              </button>
              <span className="pagination-info">
                Página {catPagina} de {Math.ceil(catalogo.total / catalogo.pageSize)}
              </span>
              <button type="button" className={`pagination-btn${catPagina >= Math.ceil(catalogo.total / catalogo.pageSize) ? " disabled" : ""}`} disabled={catPagina >= Math.ceil(catalogo.total / catalogo.pageSize)} onClick={() => setCatPagina((p) => p + 1)}>
                Siguiente →
              </button>
            </div>
          )}
          <p className="cell-muted" style={{ fontSize: 12, margin: "10px 0 0" }}>
            El catálogo muestra los perfumes con alguna presentación activa. Sin ml no se pueden vender; los perfumes sin presentaciones se arman desde «Gestionar» en el producto.
          </p>
        </>
      )}

      {pestana === "empaques" && (
        <>
          <p className="cell-muted" style={{ margin: "0 0 12px", fontSize: 13 }}>
            El costo del empaque (frasquito, caja, etiqueta) de UNA presentación se configura aquí una sola vez y vale para todas las presentaciones que lo usan.
            Cambiarlo afecta el margen de lo que se venda desde ahora; las ventas ya hechas conservan su costo. Cada presentación elige su empaque en el producto (por defecto, el Estándar de su tamaño).
          </p>
          {empaquesError && <p className="error-text">{empaquesError}</p>}
          <div className="table-scroll">
            <table className="table table-minimal">
              <thead>
                <tr>
                  <th>Tamaño</th>
                  <th>Empaque</th>
                  <th className="num">Costo Bs</th>
                  <th className="num">Presentaciones</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {empaques.map((em) => (
                  <tr key={`${em.id}-${em.costoBs}`} style={em.activo ? undefined : { opacity: 0.5 }}>
                    <td className="cell-primary">{em.cantidadMl} ML</td>
                    <td>
                      {em.nombre}
                      {em.esEstandar && <span className="badge badge-muted" style={{ marginLeft: 8 }}>Por defecto</span>}
                      {!em.activo && <span className="badge badge-muted" style={{ marginLeft: 8 }}>Inactivo</span>}
                    </td>
                    <td className="num">
                      {esAdmin ? (
                        <input
                          className="field variant-field-sm"
                          type="number"
                          min={0}
                          step="0.01"
                          defaultValue={em.costoBs}
                          aria-label={`Costo del empaque ${em.nombre} de ${em.cantidadMl} ML`}
                          onBlur={(e) => {
                            const v = e.target.value.trim();
                            if (v !== "" && Number(v) !== Number(em.costoBs)) guardarEmpaque(em.id, { costoBs: Number(v) });
                          }}
                        />
                      ) : (
                        Number(em.costoBs).toFixed(2)
                      )}
                    </td>
                    <td className="num">{em.presentaciones}</td>
                    <td>
                      {esAdmin && !em.esEstandar && (
                        <button type="button" className="link-button" onClick={() => guardarEmpaque(em.id, { activo: !em.activo })}>
                          {em.activo ? "Desactivar" : "Activar"}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {esAdmin &&
            (nuevoEmpaque ? (
              <form className="form-grid" onSubmit={agregarEmpaque} style={{ marginTop: 16 }}>
                <div className="grid-3" style={{ alignItems: "end" }}>
                  <div>
                    <label>Tamaño</label>
                    <select className="field" value={nuevoEmpaque.cantidadMl} onChange={(e) => setNuevoEmpaque({ ...nuevoEmpaque, cantidadMl: e.target.value })} required>
                      <option value="">Elegir…</option>
                      {TAMANOS_DECANT_ML.map((ml) => (
                        <option key={ml} value={ml}>
                          {ml} ML
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label>Nombre</label>
                    <input className="field" value={nuevoEmpaque.nombre} maxLength={60} required placeholder="Ej. Frasco + caja de regalo" onChange={(e) => setNuevoEmpaque({ ...nuevoEmpaque, nombre: e.target.value })} />
                  </div>
                  <div>
                    <label>Costo Bs</label>
                    <input className="field" type="number" min={0} step="0.01" value={nuevoEmpaque.costoBs} required onChange={(e) => setNuevoEmpaque({ ...nuevoEmpaque, costoBs: e.target.value })} />
                  </div>
                </div>
                <div className="form-actions">
                  <button type="button" className="link-button" onClick={() => setNuevoEmpaque(null)}>
                    Cancelar
                  </button>
                  <button type="submit" className="button">
                    Agregar empaque
                  </button>
                </div>
              </form>
            ) : (
              <div style={{ marginTop: 16 }}>
                <button type="button" className="action-btn" onClick={() => setNuevoEmpaque({ nombre: "", cantidadMl: "", costoBs: "" })}>
                  Agregar otro empaque
                </button>
              </div>
            ))}
        </>
      )}

      {pestana === "historial" && (
        <>
          <div className="ex-toolbar">
            <label className="ex-search">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" />
              </svg>
              <input type="search" placeholder="Buscar perfume o marca…" aria-label="Buscar en el historial" value={histSearchInput} onChange={(e) => setHistSearchInput(e.target.value)} />
            </label>
            <div className="seg" role="group" aria-label="Tipo de movimiento">
              {TIPOS.map((t) => (
                <button key={t.valor} type="button" className={tipo === t.valor ? "on" : undefined} onClick={() => { setTipo(t.valor); setPagina(1); }}>
                  {t.texto}
                </button>
              ))}
            </div>
            <Selector etiqueta="Período" texto={PERIODOS.find((p) => p.valor === periodo)?.texto ?? "Todo"} activo={Boolean(periodo)} valor={periodo} onChange={(v) => { setPeriodo(v as Periodo); setPagina(1); }}>
              {PERIODOS.map((p) => (
                <option key={p.valor} value={p.valor}>
                  {p.texto}
                </option>
              ))}
            </Selector>
            <Selector etiqueta="Usuario" texto={usuarios.find((u) => u.id === usuarioId)?.nombre ?? "Todos"} activo={Boolean(usuarioId)} valor={usuarioId} onChange={(v) => { setUsuarioId(v); setPagina(1); }}>
              <option value="">Todos</option>
              {usuarios.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.nombre}
                </option>
              ))}
            </Selector>
            {selectorAlmacen}
            {hayFiltrosHist && (
              <button type="button" className="link-button" onClick={() => { setAlmacenId(""); setHistSearchInput(""); setHistSearch(""); setTipo(""); setPeriodo(""); setUsuarioId(""); setPagina(1); }}>
                Limpiar
              </button>
            )}
          </div>

          {movs && (
            <div className="ex-kpis" style={{ marginTop: 14 }}>
              <div><span>ml que entraron</span><strong style={{ color: "#3fb68b" }}>+{movs.totales.mlEntraron}</strong></div>
              <div>
                <span>De regularizaciones</span>
                <strong>{movs.totales.mlRegularizados} ml</strong>
                <small>sin compra registrada</small>
              </div>
              <div><span>ml perdidos (bajas)</span><strong style={movs.totales.mlPerdidos > 0 ? { color: "#e5675b" } : undefined}>−{movs.totales.mlPerdidos}</strong></div>
              <div><span>Costo de lo perdido</span><strong>{usd(movs.totales.costoPerdido)}</strong></div>
            </div>
          )}

          {!movs ? (
            <p className="cell-muted">Cargando...</p>
          ) : movs.items.length === 0 ? (
            <div className="ex-vacio">
              <p>{hayFiltrosHist ? "Ningún movimiento coincide con estos filtros." : "Todavía no hay movimientos."}</p>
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
                        <th>Origen</th>
                        <th className="num">ml</th>
                        <th className="num">Costo $</th>
                        <th className="num">Valor / ml $</th>
                        <th>Usuario</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {movs.items.map((m, idx) => {
                        const etiqueta = ETIQUETA_TIPO[m.tipo];
                        const costo = Number(m.costoTotal);
                        const diaClave = new Date(m.fecha).toDateString();
                        const nuevoDia = idx === 0 || new Date(movs.items[idx - 1].fecha).toDateString() !== diaClave;
                        return (
                          <Fragment key={m.id}>
                            {nuevoDia && (
                              <tr className="dg-dia">
                                <td colSpan={9}>{new Date(m.fecha).toLocaleDateString("es-VE", { weekday: "long", year: "numeric", month: "long", day: "numeric" })}</td>
                              </tr>
                            )}
                          <tr style={m.revertidoAt ? { opacity: 0.55 } : undefined}>
                            <td className="cell-muted" data-label="Fecha">{formatDateTime(m.fecha)}</td>
                            <td data-label="Movimiento">
                              <span className={etiqueta.clase}>{etiqueta.texto}</span>
                              {m.revertidoAt && <span className="badge badge-muted" style={{ marginLeft: 6 }}>Deshecho</span>}
                            </td>
                            <td className="cell-primary">
                              <Producto variante={m.varianteOrigen ?? m.variante} />
                              {m.nota && <div className="cell-muted" style={{ fontSize: 12, fontWeight: 400 }}>{m.nota}</div>}
                            </td>
                            <td className="cell-muted" data-label="Origen">
                              {m.tipo === "CONVERSION" ? `${m.cantidadFrascos} × ${m.mlPorFrasco} ml` : m.tipo === "DESDE_PROBADOR" ? `${m.cantidadFrascos} probador${m.cantidadFrascos === 1 ? "" : "es"}` : m.tipo === "INGRESO" ? "Sin compra" : "—"}
                            </td>
                            <td className="num" data-label="ml" style={{ fontWeight: 600, color: m.tipo === "BAJA" ? "#e5675b" : "#3fb68b" }}>
                              {m.tipo === "BAJA" ? "−" : "+"}
                              {m.cantidadMl}
                            </td>
                            <td className="num" data-label="Costo $">{costo > 0 ? nf2(costo) : "—"}</td>
                            <td className="num" data-label="Valor / ml $">{costo > 0 ? (costo / m.cantidadMl).toFixed(3) : "—"}</td>
                            <td className="cell-muted" data-label="Usuario">{m.creadoPor.nombre}</td>
                            <td>
                              {m.tipo !== "BAJA" && !m.revertidoAt && (
                                <button type="button" className="action-btn" onClick={() => deshacer(m)}>
                                  Deshacer
                                </button>
                              )}
                            </td>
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

      {abierto && (
        <>
          <div className="stock-overlay" onClick={cerrarPanel} />
          <aside className="exp-panel" role="dialog" aria-label={`Detalle de ${abierto.variante.product.name}`}>
            <header className="exp-head">
              <div className="exp-thumb">{abierto.variante.product.name.split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase()}</div>
              <div className="exp-head-txt">
                <span>{[abierto.variante.product.brand?.name, abierto.almacen.nombre].filter(Boolean).join(" · ")}</span>
                <h2>{abierto.variante.product.name}</h2>
                {atributosLabel(abierto.variante) && <p>{atributosLabel(abierto.variante)}</p>}
              </div>
              <button type="button" className="exp-cerrar" aria-label="Cerrar" onClick={cerrarPanel}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </header>

            <div className="exp-body">
              <div className="exp-acciones" style={{ gridTemplateColumns: `repeat(${esAdmin ? 3 : 2}, minmax(0, 1fr))` }}>
                {esAdmin && (
                  <button type="button" className="exp-accion" onClick={() => abrirIngreso(abierto)}>
                    Ingresar ml
                  </button>
                )}
                <button type="button" className="exp-accion exp-accion--principal" disabled={abierto.mlDisponibles <= 0} onClick={() => abrirBaja(abierto)}>
                  Dar de baja ml
                </button>
                <button type="button" className="exp-accion" onClick={() => verHistorialDe(abierto)}>
                  Ver historial
                </button>
              </div>

              <div className="exp-kpis" style={{ marginTop: -10 }}>
                <div>
                  <span>Disponibles</span>
                  <strong>{abierto.mlDisponibles} ml</strong>
                  {abierto.mlReservados > 0 && <small style={{ display: "block" }}>{abierto.mlReservados} ml reservados</small>}
                </div>
                <div><span>Costo promedio por ml</span><strong>{bs(abierto.costoMlBs)}</strong></div>
                <div>
                  <span>Costo del próximo lote</span>
                  <strong>{bs(abierto.costoProximoMlBs ?? abierto.costoMlBs)}</strong>
                  <small style={{ display: "block" }}>es el que sale primero</small>
                </div>
                <div><span>Valor a costo</span><strong>{bs(abierto.valorBs)}</strong></div>
              </div>

              {cargandoDetalle || !detalle ? (
                <p className="cell-muted">Cargando...</p>
              ) : (
                <>
                  <section className="exp-sec">
                    <div className="exp-sec-head">
                      <h3>Presentaciones</h3>
                      <Link href={`/dashboard/products/${abierto.variante.product.id}/edit`} className="link-button" style={{ fontSize: 12.5 }}>
                        Gestionar
                      </Link>
                    </div>
                    {detalle.presentaciones.length === 0 ? (
                      <p className="exp-vacio">Sin presentaciones: estos ml no se pueden vender. Créalas desde «Gestionar».</p>
                    ) : (
                      <table className="table table-minimal table-compact dg-pres">
                        <thead>
                          <tr>
                            <th>Tamaño</th>
                            <th className="num">Precio</th>
                            <th className="num">Por ml</th>
                            <th className="num">Costo</th>
                            <th className="num">Margen</th>
                          </tr>
                        </thead>
                        <tbody>
                          {detalle.presentaciones.map((p) => {
                            const costoRef = abierto.costoProximoMlBs ?? abierto.costoMlBs;
                            const costo = costoRef === null ? null : costoRef * p.cantidadMl + Number(p.costoEmpaqueBs);
                            const margen = costo === null ? null : precioVigenteBs(p) - costo;
                            return (
                              <tr key={p.id} style={p.activo ? undefined : { opacity: 0.5 }}>
                                <td>
                                  <strong>{p.cantidadMl} ml</strong>
                                  {!p.activo && <span className="badge badge-muted" style={{ marginLeft: 6 }}>Inactiva</span>}
                                </td>
                                <td className="num">
                                  Bs {precioVigenteBs(p)}
                                  {descuentoVigenteBs(p) > 0 && <span className="cell-muted" style={{ marginLeft: 6, fontSize: 11 }}>(−{descuentoVigenteBs(p)} de {Number(p.precioVentaBs)})</span>}
                                </td>
                                <td className="num">{nf2(precioVigenteBs(p) / p.cantidadMl)}</td>
                                <td className="num">{costo === null ? "—" : nf2(costo)}</td>
                                <td className="num" style={margen === null ? undefined : { fontWeight: 600, color: margen < 0 ? "#e5675b" : "#3fb68b" }}>
                                  {margen === null ? "—" : `${margen > 0 ? "+" : ""}${nf2(margen)}`}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
                    {(() => {
                      const libres = TAMANOS_DECANT_ML.filter((ml) => !detalle.presentaciones.some((p) => p.cantidadMl === ml));
                      return libres.length > 0 ? <p className="exp-sec-nota" style={{ marginTop: 8 }}>Tamaños sin crear: {libres.map((ml) => `${ml} ml`).join(", ")}.</p> : null;
                    })()}
                    <p className="exp-sec-nota" style={{ marginTop: 4 }}>Costo = ml × costo del próximo lote + empaque. Margen = precio − costo.</p>
                  </section>

                  <section className="exp-sec">
                    <div className="exp-sec-head">
                      <h3>Lotes de ml</h3>
                    </div>
                    {detalle.lotes.length === 0 ? (
                      <p className="exp-vacio">Sin lotes con ml disponibles.</p>
                    ) : (
                      <div className="exp-lista">
                        {detalle.lotes.map((l) => (
                          <div className="dg-fila" key={l.id}>
                            <span>
                              {formatDate(l.fecha)}
                              <small>{l.origen ? ETIQUETA_ORIGEN[l.origen] : "—"}</small>
                              {l.salidas.map((s, i) => (
                                <small key={i}>
                                  −{s.cantidad} ml en{" "}
                                  <Link href={`/dashboard/proformas/${s.proformaId}`} className="link-button" style={{ fontSize: "inherit" }}>
                                    {s.tipo === "VENTA" ? "venta" : "nota"} {s.codigo}
                                  </Link>{" "}
                                  ({s.estado.toLowerCase()})
                                </small>
                              ))}
                            </span>
                            <span className="dg-fila-num">
                              <b>{l.cantidadDisponible}</b> de {l.cantidadInicial} ml
                              <small>{bs(l.costoMlBs)} / ml</small>
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  <section className="exp-sec">
                    <div className="exp-sec-head">
                      <h3>Últimos movimientos</h3>
                    </div>
                    {detalle.movimientos.length === 0 ? (
                      <p className="exp-vacio">Sin movimientos.</p>
                    ) : (
                      <div className="exp-lista">
                        {detalle.movimientos.map((m) => (
                          <div className="dg-fila" key={m.id} style={m.revertidoAt ? { opacity: 0.55 } : undefined}>
                            <span>
                              {ETIQUETA_TIPO[m.tipo].texto}
                              {m.revertidoAt ? " (deshecho)" : ""}
                              <small>
                                {formatDateTime(m.fecha)} · {m.creadoPor.nombre}
                              </small>
                            </span>
                            <span className="dg-fila-num" style={{ color: m.tipo === "BAJA" ? "#e5675b" : "#3fb68b" }}>
                              <b>
                                {m.tipo === "BAJA" ? "−" : "+"}
                                {m.cantidadMl}
                              </b>{" "}
                              ml
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>
                </>
              )}
            </div>
          </aside>
        </>
      )}

      {ingresoAbierto && (
        <Modal title="Ingresar ml (regularización)" onClose={() => setIngresoAbierto(false)} maxWidth={520}>
          <div className="form-grid">
            <p className="cell-muted" style={{ margin: 0, fontSize: 13 }}>
              Solo para perfumes que ya teníamos físicamente y nunca se registraron: se crea un lote de ml sin compra detrás, con el costo por ml que indiques.
              Queda en el historial con tu nombre y el motivo.
            </p>
            <div>
              <label>Perfume</label>
              {ingVariante ? (
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <div style={{ flex: 1 }}>
                    <Producto variante={ingVariante} />
                    <small className="cell-muted">{ingVariante.mlTotales} ml registrados hoy</small>
                  </div>
                  <button type="button" className="link-button" onClick={() => elegirPerfume(null)}>
                    Cambiar
                  </button>
                </div>
              ) : (
                <>
                  <input className="field" type="search" value={ingBusqueda} onChange={(e) => setIngBusqueda(e.target.value)} placeholder="Buscar perfume o marca…" />
                  <div className="ing-lista" role="listbox" aria-label="Perfumes">
                    {ingCandidatos.length === 0 ? (
                      <p className="cell-muted" style={{ margin: 12, fontSize: 13 }}>{ingBusqueda.trim() ? "Sin resultados." : "Escribe para buscar un perfume."}</p>
                    ) : (
                      ingCandidatos.map((v) => {
                        const etiqueta = atributosLabel(v);
                        return (
                          <button key={v.id} type="button" role="option" aria-selected={false} className="ing-item" onClick={() => elegirPerfume(v)}>
                            <span className="ing-item-texto">
                              <span className="ing-item-marca">{v.product.brand?.name ?? "Sin marca"}</span>
                              <span className="ing-item-nombre">{v.product.name}</span>
                              {etiqueta && <span className="ing-item-attr">{etiqueta}</span>}
                            </span>
                            <span className={`ing-item-ml${v.mlTotales > 0 ? " con-ml" : ""}`}>{v.mlTotales} ml</span>
                          </button>
                        );
                      })
                    )}
                  </div>
                </>
              )}
            </div>
            <div>
              <label>Almacén</label>
              <select className="field" value={ingAlmacenId} onChange={(e) => setIngAlmacenId(e.target.value)}>
                <option value="">— Elegir —</option>
                {almacenes.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nombre}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label>ml que ingresan</label>
              <input className="field" type="number" min={1} step={1} value={ingMl} onChange={(e) => setIngMl(e.target.value)} />
            </div>
            <div>
              <label>Costo por ml (Bs)</label>
              <input className="field" type="number" min={0.0001} step="0.0001" value={ingCosto} onChange={(e) => setIngCosto(e.target.value)} />
              {ingVariante && (
                ingVariante.sugerencias.length > 0 ? (
                  <div className="cell-muted" style={{ fontSize: 12, marginTop: 6 }}>
                    Sugerido con el costo de compra actual: precio de compra + logística, envío y seguridad de la categoría, × tipo de cambio ÷ ml del frasco. Puedes cambiarlo:
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 4 }}>
                      {ingVariante.sugerencias.map((sg) => (
                        <button key={sg.etiqueta} type="button" className={`action-btn${Number(ingCosto) === sg.costoMlBs ? " on" : ""}`} onClick={() => setIngCosto(String(sg.costoMlBs))}>
                          {sg.etiqueta}: ${sg.costoUsd} → Bs {sg.costoMlBs}/ml
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="cell-muted" style={{ fontSize: 12, margin: "6px 0 0" }}>Este perfume no tiene costo de compra de un frasco con ml: ingresa el costo a mano.</p>
                )
              )}
            </div>
            <div>
              <label>Motivo</label>
              <input className="field" value={ingNota} maxLength={300} onChange={(e) => setIngNota(e.target.value)} placeholder="Ej. stock físico previo al sistema" />
            </div>
            {ingError && <p className="error-text">{ingError}</p>}
            <div className="form-actions">
              <button type="button" className="link-button" onClick={() => setIngresoAbierto(false)}>
                Cancelar
              </button>
              <button type="button" className="button" disabled={ingGuardando} onClick={confirmarIngreso}>
                {ingGuardando ? "Guardando..." : "Ingresar ml"}
              </button>
            </div>
          </div>
        </Modal>
      )}

      {baja && (
        <Modal title={`Dar de baja ml: ${baja.variante.product.name}`} onClose={() => setBaja(null)} maxWidth={440}>
          <div className="form-grid">
            <p className="cell-muted" style={{ margin: 0, fontSize: 13 }}>
              Para ml que se derramaron o se perdieron. Se descuentan del stock, de los lotes más antiguos primero.
            </p>
            <div>
              <label>ml a dar de baja (hay {baja.mlDisponibles} disponibles)</label>
              <input className="field" type="number" min={1} max={baja.mlDisponibles} value={bajaMl} onChange={(e) => setBajaMl(e.target.value)} />
            </div>
            <div>
              <label>Motivo (opcional)</label>
              <input className="field" value={bajaNota} maxLength={300} onChange={(e) => setBajaNota(e.target.value)} placeholder="Ej. derrame al decantar" />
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
