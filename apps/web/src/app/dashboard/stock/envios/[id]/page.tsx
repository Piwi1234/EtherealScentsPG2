"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import {
  ApiError,
  actualizarTiposCambioEnvio,
  agregarItemEnvio,
  anularEnvio,
  cerrarEnvio,
  corregirCostosEnvio,
  downloadEnvioPdf,
  getEnvio,
  getEnviosDisponibles,
  getProducts,
  marcarEnvioEnTransito,
  quitarItemEnvio,
  recibirEnvio,
  updateItemEnvio,
  updateNotaPieEnvio,
} from "../../../../../lib/api";
import type { Envio, EnvioDisponible, EnvioItem, EnvioVariante, Product } from "../../../../../lib/types";
import { ESTADO_ENVIO_CLASE, ESTADO_ENVIO_LABEL } from "../../../../../lib/envio-estados";
import { Modal } from "../../../../../components/Modal";
import { getAuthUser } from "../../../../../lib/auth";
import { ORDEN_INICIAL, ordenarPorColumna, ordenarPorMarcaProducto, type OrdenColumna } from "../../../../../lib/orden-variante";
import { ThOrdenEnvio } from "../../../../../components/stock/ThOrdenEnvio";

function formatDate(value: string | null): string {
  return value ? new Date(value).toLocaleString("es-VE", { timeZone: "America/La_Paz", dateStyle: "medium", timeStyle: "short" }) : "—";
}

function varianteLabel(v: EnvioVariante): string {
  const opciones = v.options.map((o) => o.optionValue.value).join(", ");
  const marca = v.product.brand?.name ? `${v.product.brand.name} · ` : "";
  return `${marca}${v.product.name}${opciones ? ` — ${opciones}` : ""}`;
}

/** Nombre del producto con sus opciones, sin la marca (que va en su propia columna). */
function productoLabel(v: EnvioVariante): string {
  const opciones = v.options.map((o) => o.optionValue.value).join(", ");
  return `${v.product.name}${opciones ? ` — ${opciones}` : ""}`;
}

function MarcaChip({ v }: { v: EnvioVariante }) {
  return v.product.brand?.name ? <span className="envio-chip-marca">{v.product.brand.name}</span> : <span className="cell-muted">—</span>;
}

/** Buscador mínimo de variantes para el caso "llegó otro producto distinto al esperado". */
function VarianteBuscador({ onPick, onCancel }: { onPick: (variante: { id: string; label: string }) => void; onCancel: () => void }) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults([]);
      return;
    }
    const timeout = setTimeout(() => {
      setLoading(true);
      getProducts({ search: query.trim(), pageSize: 10 })
        .then((page) => setResults(page.items))
        .catch(() => setResults([]))
        .finally(() => setLoading(false));
    }, 300);
    return () => clearTimeout(timeout);
  }, [query]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, minWidth: 260 }}>
      <div style={{ display: "flex", gap: 6 }}>
        <input className="field" autoFocus placeholder="Buscar producto recibido…" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button type="button" className="link-button" onClick={onCancel}>
          Cancelar
        </button>
      </div>
      {loading && <span className="cell-muted">Buscando...</span>}
      {results.flatMap((p) =>
        p.variants.map((v) => {
          const opciones = v.options.map((o) => o.optionValue.value).join(", ");
          const label = `${p.brand?.name ? `${p.brand.name} · ` : ""}${p.name}${opciones ? ` — ${opciones}` : ""}`;
          return (
            <button key={v.id} type="button" className="autocomplete-option" onClick={() => onPick({ id: v.id, label })}>
              {label}
            </button>
          );
        }),
      )}
    </div>
  );
}

function CantidadEditable({ item, disabled, onCommit }: { item: EnvioItem; disabled: boolean; onCommit: (cantidad: number) => void }) {
  const [valor, setValor] = useState(String(item.cantidad));
  return (
    <input
      className="field"
      type="number"
      min={1}
      value={valor}
      disabled={disabled}
      aria-label={`Cantidad de ${item.compraDetalle.variante.product.name}`}
      onChange={(e) => setValor(e.target.value)}
      onBlur={() => {
        const n = parseInt(valor, 10);
        if (!n || n < 1) setValor(String(item.cantidad));
        else if (n !== item.cantidad) onCommit(n);
      }}
      style={{ width: 80, textAlign: "center" }}
    />
  );
}

type LineaRecepcion = {
  cantidad: number;
  variante?: { id: string; label: string };
  buscando?: boolean;
  /** Costos reales por unidad (texto del input); sin valor, el estimado de la compra. */
  envio?: string;
  seguridad?: string;
  logistica?: string;
};

function num(valor: string | null | undefined): number {
  const n = Number(valor);
  return Number.isFinite(n) ? n : 0;
}

/** Costo real por unidad: el precio de compra (fijo) más los costos que se corrigen al recibir. */
function costoUnitario(item: EnvioItem, l: LineaRecepcion): number {
  const d = item.compraDetalle;
  return num(d.precioCompra) + (l.envio !== undefined ? num(l.envio) : num(d.costoEnvio)) + (l.seguridad !== undefined ? num(l.seguridad) : num(d.costoSeguridad)) + (l.logistica !== undefined ? num(l.logistica) : num(d.costoLogistica));
}

type CostosCategoria = { envio: string; seguridad: string; logistica: string };
const CAMPOS_COSTO = [
  { campo: "envio", label: "Envío $" },
  { campo: "seguridad", label: "Seguridad $" },
  { campo: "logistica", label: "Logística $" },
] as const;

/**
 * Costos reales por categoría: se escribe el costo por unidad una sola vez y «Aplicar» lo copia a todas las líneas
 * de esa categoría (los campos vacíos no tocan nada). Después se puede afinar línea por línea en la tabla.
 */
function CostosPorCategoria({ items, onAplicar }: { items: { id: string; categoria: { id: string; name: string } | null | undefined }[]; onAplicar: (itemIds: string[], costos: CostosCategoria) => void }) {
  const [valores, setValores] = useState<Record<string, CostosCategoria>>({});
  const grupos = new Map<string, { nombre: string; ids: string[] }>();
  for (const i of items) {
    const cat = i.categoria;
    const clave = cat?.id ?? "sin-categoria";
    const g = grupos.get(clave) ?? { nombre: cat?.name ?? "Sin categoría", ids: [] };
    g.ids.push(i.id);
    grupos.set(clave, g);
  }
  const lista = Array.from(grupos.entries()).sort((a, b) => a[1].nombre.localeCompare(b[1].nombre, "es"));
  return (
    <div style={{ border: "1px solid var(--color-divider)", borderRadius: 10, padding: 12, display: "grid", gap: 8 }}>
      <strong style={{ fontSize: 13 }}>Costos por categoría (USD por unidad)</strong>
      {lista.map(([clave, g]) => {
        const v = valores[clave] ?? { envio: "", seguridad: "", logistica: "" };
        const vacio = !v.envio.trim() && !v.seguridad.trim() && !v.logistica.trim();
        return (
          <div key={clave} style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
            <div style={{ minWidth: 170, flex: "1 1 170px" }}>
              <span style={{ fontSize: 13 }}>{g.nombre}</span>
              <span className="cell-muted" style={{ fontSize: 12 }}> · {g.ids.length} {g.ids.length === 1 ? "línea" : "líneas"}</span>
            </div>
            {CAMPOS_COSTO.map(({ campo, label }) => (
              <input
                key={campo}
                className="field"
                type="number"
                min={0}
                step="0.01"
                placeholder={label}
                aria-label={`${label} para ${g.nombre}`}
                value={v[campo]}
                onChange={(e) => setValores((prev) => ({ ...prev, [clave]: { ...v, [campo]: e.target.value } }))}
                style={{ width: 100, textAlign: "center" }}
              />
            ))}
            <button type="button" className="action-btn" disabled={vacio} onClick={() => onAplicar(g.ids, v)}>
              Aplicar
            </button>
          </div>
        );
      })}
    </div>
  );
}

type CompraTc = { id: string; codigo: string; proveedor: string | null; actual: string | null };

/** Compras distintas del envío con su tipo de cambio actual. */
function comprasDelEnvio(envio: Envio): CompraTc[] {
  const porId = new Map<string, CompraTc>();
  for (const i of envio.items) {
    const p = i.compraDetalle.proforma;
    if (!porId.has(p.id)) porId.set(p.id, { id: p.id, codigo: p.codigo, proveedor: i.compraDetalle.proveedor?.nombre ?? null, actual: p.tipoCambioProf });
  }
  return Array.from(porId.values()).sort((a, b) => a.codigo.localeCompare(b.codigo));
}

/** Lo que cambió respecto al tipo de cambio actual de cada compra; `error` si algún valor no es válido. */
function cambiosTc(compras: CompraTc[], valores: Record<string, string>): { cambios: { compraId: string; tipoCambio: number }[]; error: string | null } {
  const cambios: { compraId: string; tipoCambio: number }[] = [];
  for (const c of compras) {
    const texto = (valores[c.id] ?? "").trim();
    if (texto === "") continue;
    const n = Number(texto);
    if (!Number.isFinite(n) || n <= 0) return { cambios: [], error: `El tipo de cambio de ${c.codigo} no es válido.` };
    if (c.actual === null || Number(c.actual) !== n) cambios.push({ compraId: c.id, tipoCambio: n });
  }
  return { cambios, error: null };
}

/** Un tipo de cambio por compra (Bs por $), con «Aplicar a todas» para copiar un valor a todas las filas. */
function TiposCambioEditor({ compras, valores, onChange }: { compras: CompraTc[]; valores: Record<string, string>; onChange: (valores: Record<string, string>) => void }) {
  const [paraTodas, setParaTodas] = useState("");
  return (
    <div style={{ border: "1px solid var(--color-divider)", borderRadius: 10, padding: 12, display: "grid", gap: 8 }}>
      {compras.map((c) => (
        <div key={c.id} style={{ display: "grid", gridTemplateColumns: "minmax(160px, 1fr) 110px 120px", gap: 10, alignItems: "center" }}>
          <div>
            <strong style={{ fontSize: 13 }}>{c.codigo}</strong>
            {c.proveedor && <span className="cell-muted" style={{ fontSize: 12 }}> · {c.proveedor}</span>}
          </div>
          <span className="cell-muted" style={{ fontSize: 12.5 }}>Actual: {c.actual ? `Bs ${Number(c.actual)}` : "—"}</span>
          <input
            className="field"
            type="number"
            min="0"
            step="0.0001"
            value={valores[c.id] ?? ""}
            aria-label={`Tipo de cambio de ${c.codigo}`}
            onChange={(e) => onChange({ ...valores, [c.id]: e.target.value })}
          />
        </div>
      ))}
      {compras.length > 1 && (
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
          <input
            className="field"
            type="number"
            min="0"
            step="0.0001"
            value={paraTodas}
            placeholder="Mismo valor para todas"
            aria-label="Tipo de cambio para todas las compras"
            onChange={(e) => setParaTodas(e.target.value)}
            style={{ width: 190 }}
          />
          <button type="button" className="action-btn" disabled={paraTodas.trim() === ""} onClick={() => onChange(Object.fromEntries(compras.map((c) => [c.id, paraTodas])))}>
            Aplicar a todas
          </button>
        </div>
      )}
      <p className="cell-muted" style={{ margin: 0, fontSize: 12 }}>
        Al guardar se recalcula en Bs el costo de lo recibido de estas compras (Existencias, dashboard y Registros) y el margen de las ventas ya hechas con esos lotes.
        Cada cambio queda anotado en el historial de la compra.
      </p>
    </div>
  );
}

export default function EnvioDetallePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [envio, setEnvio] = useState<Envio | null>(null);
  const [disponibles, setDisponibles] = useState<EnvioDisponible[]>([]);
  const [ordenItems, setOrdenItems] = useState<OrdenColumna>(ORDEN_INICIAL);
  const [ordenSumar, setOrdenSumar] = useState<OrdenColumna>(ORDEN_INICIAL);
  const [aSumar, setASumar] = useState<Record<string, number>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [notaPie, setNotaPie] = useState("");
  const [notaPieOriginal, setNotaPieOriginal] = useState("");
  const [guardandoNota, setGuardandoNota] = useState(false);
  const [descargando, setDescargando] = useState(false);

  const [recibiendo, setRecibiendo] = useState(false);
  const [lineas, setLineas] = useState<Record<string, LineaRecepcion>>({});
  const [notaRecepcion, setNotaRecepcion] = useState("");
  const [recError, setRecError] = useState("");

  // Corrección del tipo de cambio de las compras del envío (solo ADMIN): dentro de la recepción o aparte.
  const [esAdmin, setEsAdmin] = useState(false);
  const [tcValores, setTcValores] = useState<Record<string, string>>({});
  const [corrigiendoTc, setCorrigiendoTc] = useState(false);
  const [tcMotivo, setTcMotivo] = useState("");
  const [tcError, setTcError] = useState("");
  useEffect(() => setEsAdmin(getAuthUser()?.rol === "ADMIN"), []);

  // Corrección de los costos reales de lo ya recibido (solo ADMIN), por ítem de recepción o por categoría.
  const [corrigiendoCostos, setCorrigiendoCostos] = useState(false);
  const [cLineas, setCLineas] = useState<Record<string, { envio?: string; seguridad?: string; logistica?: string }>>({});
  const [cMotivo, setCMotivo] = useState("");
  const [cError, setCError] = useState("");
  const [cAviso, setCAviso] = useState<string[]>([]);

  const load = useCallback(() => {
    getEnvio(id)
      .then((e) => {
        setEnvio(e);
        setNotaPie(e.notaPie ?? "");
        setNotaPieOriginal(e.notaPie ?? "");
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [id]);

  useEffect(load, [load]);

  const armando = envio?.estado === "ARMANDO";
  useEffect(() => {
    if (armando) getEnviosDisponibles().then(setDisponibles).catch(() => {});
  }, [armando, envio?.items.length]);

  async function run(action: () => Promise<Envio>, confirmMsg?: string) {
    if (confirmMsg && !confirm(confirmMsg)) return;
    setBusy(true);
    setError("");
    try {
      setEnvio(await action());
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  if (!envio) {
    return <div className="card">{error ? <p className="error-text">{error}</p> : <p>Cargando...</p>}</div>;
  }

  const enCamino = envio.estado === "EN_TRANSITO";
  const total = envio.items.reduce((n, i) => n + i.cantidad, 0);
  const recibidas = envio.items.reduce((n, i) => n + i.cantidadRecibida, 0);
  const faltan = total - recibidas;
  const pendientes = ordenarPorMarcaProducto(envio.items.filter((i) => i.cantidad > i.cantidadRecibida), (i) => i.compraDetalle.variante);
  const hayRecepciones = envio.recepciones.length > 0;

  async function guardarNotaPie() {
    if (notaPie.trim() === notaPieOriginal.trim()) return;
    setGuardandoNota(true);
    setError("");
    try {
      const actualizado = await updateNotaPieEnvio(id, notaPie.trim());
      setNotaPieOriginal(actualizado.notaPie ?? "");
      setNotaPie(actualizado.notaPie ?? "");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setGuardandoNota(false);
    }
  }

  async function descargarPdf() {
    setDescargando(true);
    setError("");
    try {
      await guardarNotaPie();
      await downloadEnvioPdf(id, envio!.codigo);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setDescargando(false);
    }
  }

  const comprasTc = comprasDelEnvio(envio);
  const valoresActuales = () => Object.fromEntries(comprasTc.map((c) => [c.id, c.actual ? String(Number(c.actual)) : ""]));

  function abrirCorreccionTc() {
    setTcValores(valoresActuales());
    setTcMotivo("");
    setTcError("");
    setCorrigiendoTc(true);
  }

  async function handleCorregirTc(e: React.FormEvent) {
    e.preventDefault();
    const { cambios, error: invalido } = cambiosTc(comprasTc, tcValores);
    if (invalido) return setTcError(invalido);
    if (cambios.length === 0) return setTcError("No cambiaste ningún valor.");
    setBusy(true);
    setTcError("");
    try {
      setEnvio(await actualizarTiposCambioEnvio(id, { compras: cambios, motivo: tcMotivo.trim() || undefined }));
      setCorrigiendoTc(false);
      router.refresh();
    } catch (err) {
      setTcError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const recibidos = ordenarPorMarcaProducto(envio.recepciones.flatMap((r) => r.items.map((it) => ({ ...it, fecha: r.fecha }))), (it) => it.varianteRecibida);

  function abrirCorreccionCostos() {
    setCLineas({});
    setCMotivo("");
    setCError("");
    setCAviso([]);
    setCorrigiendoCostos(true);
  }

  async function handleCorregirCostos(e: React.FormEvent) {
    e.preventDefault();
    const items = recibidos
      .map((it) => {
        const l = cLineas[it.id] ?? {};
        const nuevo = (campo: "envio" | "seguridad" | "logistica", actual: string | null) => {
          const texto = l[campo];
          if (texto === undefined || texto.trim() === "") return undefined;
          const n = num(texto);
          return n === num(actual) ? undefined : n;
        };
        return {
          recepcionItemId: it.id,
          costoEnvio: nuevo("envio", it.costoEnvio),
          costoSeguridad: nuevo("seguridad", it.costoSeguridad),
          costoLogistica: nuevo("logistica", it.costoLogistica),
        };
      })
      .filter((c) => c.costoEnvio !== undefined || c.costoSeguridad !== undefined || c.costoLogistica !== undefined);
    if (items.length === 0) return setCError("No cambiaste ningún costo.");
    setBusy(true);
    setCError("");
    try {
      const res = await corregirCostosEnvio(id, { items, motivo: cMotivo.trim() || undefined });
      setEnvio(res);
      router.refresh();
      if (res.omitidas.length > 0) {
        setCAviso(res.omitidas);
        setCLineas({});
      } else {
        setCorrigiendoCostos(false);
      }
    } catch (err) {
      setCError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  function abrirRecepcion() {
    setTcValores(valoresActuales());
    setLineas({});
    setNotaRecepcion("");
    setRecError("");
    setRecibiendo(true);
  }

  async function handleRecibir(e: React.FormEvent) {
    e.preventDefault();
    const items = Object.entries(lineas)
      .filter(([, l]) => l.cantidad > 0)
      .map(([envioItemId, l]) => ({
        envioItemId,
        cantidad: l.cantidad,
        varianteRecibidaId: l.variante?.id,
        costoEnvio: l.envio !== undefined && l.envio !== "" ? num(l.envio) : undefined,
        costoSeguridad: l.seguridad !== undefined && l.seguridad !== "" ? num(l.seguridad) : undefined,
        costoLogistica: l.logistica !== undefined && l.logistica !== "" ? num(l.logistica) : undefined,
      }));
    if (items.length === 0) {
      setRecError("Ingresá cuántas unidades llegaron de al menos un producto.");
      return;
    }
    const { cambios, error: invalido } = esAdmin ? cambiosTc(comprasTc, tcValores) : { cambios: [], error: null };
    if (invalido) {
      setRecError(invalido);
      return;
    }
    setBusy(true);
    setRecError("");
    try {
      setEnvio(await recibirEnvio(id, { nota: notaRecepcion.trim() || undefined, items, tiposCambio: cambios.length > 0 ? cambios : undefined }));
      setRecibiendo(false);
      router.refresh();
    } catch (err) {
      setRecError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, gap: 12, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <h1 style={{ margin: 0, fontSize: 20 }}>Envío — {envio.codigo}</h1>
          <span className={`badge ${ESTADO_ENVIO_CLASE[envio.estado]}`}>{ESTADO_ENVIO_LABEL[envio.estado]}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <button type="button" className="action-btn" onClick={descargarPdf} disabled={descargando}>
            {descargando ? "Generando..." : "Descargar PDF"}
          </button>
          <Link href="/dashboard/stock/envios" className="link-button">
            Volver
          </Link>
        </div>
      </div>

      <div className="grid-2" style={{ marginBottom: 20, rowGap: 14 }}>
        <div>
          <span className="filter-label">Almacén destino</span>
          <p style={{ margin: "4px 0 0" }}>{envio.almacenDestino.nombre}</p>
        </div>
        <div>
          <span className="filter-label">Creado por</span>
          <p style={{ margin: "4px 0 0" }}>{envio.creadoPor.nombre}</p>
        </div>
        <div>
          <span className="filter-label">Salió</span>
          <p style={{ margin: "4px 0 0" }}>{formatDate(envio.fechaEnvio)}</p>
        </div>
        <div>
          <span className="filter-label">Total de unidades</span>
          <p style={{ margin: "4px 0 0" }}>{total}</p>
        </div>
        <div>
          <span className="filter-label">{envio.estado === "RECIBIDO" ? "Recibido" : "Avance"}</span>
          <p style={{ margin: "4px 0 0" }}>
            {envio.estado === "RECIBIDO" ? formatDate(envio.fechaRecepcion) : `${recibidas} de ${total} unidades llegaron`}
          </p>
        </div>
        {comprasTc.length > 0 && (
          <div style={{ gridColumn: "1 / -1" }}>
            <span className="filter-label">Tipo de cambio de las compras</span>
            <p style={{ margin: "4px 0 0" }}>
              {comprasTc.map((c) => `${c.codigo}: ${c.actual ? `Bs ${Number(c.actual)}` : "—"}`).join(" · ")}
            </p>
          </div>
        )}
        {envio.nota && (
          <div style={{ gridColumn: "1 / -1" }}>
            <span className="filter-label">Nota</span>
            <p style={{ margin: "4px 0 0" }}>{envio.nota}</p>
          </div>
        )}
      </div>

      {error && <p className="error-text">{error}</p>}

      <h2 style={{ fontSize: 16, margin: "0 0 12px" }}>Productos del envío</h2>
      {envio.items.length === 0 ? (
        <p className="cell-muted">Todavía no hay productos en este envío.</p>
      ) : (
        <div className="table-scroll">
          <table className="table table-minimal table-compact">
            <thead>
              <tr>
                <ThOrdenEnvio etiqueta="Compra" col="compra" orden={ordenItems} onOrden={setOrdenItems} />
                <ThOrdenEnvio etiqueta="Proveedor" col="proveedor" orden={ordenItems} onOrden={setOrdenItems} />
                <ThOrdenEnvio etiqueta="Marca" col="marca" orden={ordenItems} onOrden={setOrdenItems} />
                <ThOrdenEnvio etiqueta="Producto" col="producto" orden={ordenItems} onOrden={setOrdenItems} minWidth={220} />
                <ThOrdenEnvio etiqueta="Cant." col="cantidad" orden={ordenItems} onOrden={setOrdenItems} num />
                {!armando && <ThOrdenEnvio etiqueta="Llegaron" col="llegaron" orden={ordenItems} onOrden={setOrdenItems} num />}
                {!armando && <ThOrdenEnvio etiqueta="Faltan" col="faltan" orden={ordenItems} onOrden={setOrdenItems} num />}
                {armando && <th></th>}
              </tr>
            </thead>
            <tbody>
              {ordenarPorColumna(envio.items, ordenItems, {
                compra: (i) => i.compraDetalle.proforma.codigo,
                proveedor: (i) => i.compraDetalle.proveedor?.nombre ?? "",
                variante: (i) => i.compraDetalle.variante,
                cantidad: (i) => i.cantidad,
                llegaron: (i) => i.cantidadRecibida,
                faltan: (i) => i.cantidad - i.cantidadRecibida,
              }).map((i) => (
                <tr key={i.id}>
                  <td>
                    <Link href={`/dashboard/proformas/${i.compraDetalle.proforma.id}`} className="envio-chip-compra">
                      {i.compraDetalle.proforma.codigo}
                    </Link>
                  </td>
                  <td className="cell-muted">{i.compraDetalle.proveedor?.nombre ?? "—"}</td>
                  <td>
                    <MarcaChip v={i.compraDetalle.variante} />
                  </td>
                  <td className="cell-primary">{productoLabel(i.compraDetalle.variante)}</td>
                  <td className="num">
                    {armando ? (
                      <CantidadEditable key={`${i.id}-${i.cantidad}`} item={i} disabled={busy} onCommit={(c) => run(() => updateItemEnvio(id, i.id, { cantidad: c }))} />
                    ) : (
                      i.cantidad
                    )}
                  </td>
                  {!armando && <td className="num">{i.cantidadRecibida}</td>}
                  {!armando && (
                    <td className="num">{i.cantidad - i.cantidadRecibida > 0 ? <span className="badge badge-warn">{i.cantidad - i.cantidadRecibida}</span> : <span className="cell-muted">—</span>}</td>
                  )}
                  {armando && (
                    <td className="num">
                      <button type="button" className="action-btn danger" disabled={busy} onClick={() => run(() => quitarItemEnvio(id, i.id))}>
                        Quitar
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={4} className="cell-muted" style={{ textAlign: "right", fontWeight: 600 }}>
                  Total de unidades
                </td>
                <td className="num cell-primary">{total}</td>
                {!armando && <td className="num cell-primary">{recibidas}</td>}
                {!armando && <td className="num cell-primary">{faltan > 0 ? faltan : "—"}</td>}
                {armando && <td></td>}
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      <div style={{ marginTop: 18 }}>
        <label className="filter-label" htmlFor="envio-nota-pie">
          Nota al pie (se imprime en el pie del PDF)
        </label>
        <textarea
          id="envio-nota-pie"
          className="field"
          rows={2}
          maxLength={600}
          value={notaPie}
          placeholder="Ej. Mercadería frágil: revisar al recibir."
          onChange={(e) => setNotaPie(e.target.value)}
          onBlur={guardarNotaPie}
          style={{ width: "100%", marginTop: 6, resize: "vertical" }}
        />
        <p className="cell-muted" style={{ fontSize: 11.5, margin: "4px 0 0" }}>
          {guardandoNota ? "Guardando..." : "Se guarda al salir del campo. Se puede editar en cualquier estado del envío."}
        </p>
      </div>

      {armando && disponibles.length > 0 && (
        <div style={{ marginTop: 18 }}>
          <span className="filter-label">Sumar productos recogidos</span>
          <div className="table-scroll" style={{ marginTop: 6 }}>
            <table className="table table-minimal table-compact">
              <thead>
                <tr>
                  <ThOrdenEnvio etiqueta="Compra" col="compra" orden={ordenSumar} onOrden={setOrdenSumar} />
                  <ThOrdenEnvio etiqueta="Marca" col="marca" orden={ordenSumar} onOrden={setOrdenSumar} />
                  <ThOrdenEnvio etiqueta="Producto" col="producto" orden={ordenSumar} onOrden={setOrdenSumar} minWidth={220} />
                  <ThOrdenEnvio etiqueta="Recogidas sin enviar" col="cantidad" orden={ordenSumar} onOrden={setOrdenSumar} num />
                  <th className="num">Sumar</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {ordenarPorColumna(disponibles, ordenSumar, {
                  compra: (l) => l.proforma.codigo,
                  proveedor: (l) => l.proveedor?.nombre ?? l.proforma.proveedor?.nombre ?? "",
                  variante: (l) => l.variante,
                  cantidad: (l) => l.disponible,
                }).map((l) => {
                  const c = aSumar[l.id] ?? l.disponible;
                  return (
                    <tr key={l.id}>
                      <td>
                        <span className="envio-chip-compra">{l.proforma.codigo}</span>
                      </td>
                      <td>
                        <MarcaChip v={l.variante} />
                      </td>
                      <td className="cell-primary">{productoLabel(l.variante)}</td>
                      <td className="num">{l.disponible}</td>
                      <td className="num">
                        <input
                          className="field"
                          type="number"
                          min={1}
                          max={l.disponible}
                          value={c}
                          aria-label={`Unidades de ${l.variante.product.name} a sumar`}
                          onChange={(e) => setASumar((prev) => ({ ...prev, [l.id]: Math.max(1, Math.min(l.disponible, parseInt(e.target.value, 10) || 1)) }))}
                          style={{ width: 80, textAlign: "center" }}
                        />
                      </td>
                      <td className="num">
                        <button type="button" className="action-btn" disabled={busy} onClick={() => run(() => agregarItemEnvio(id, { compraDetalleId: l.id, cantidad: c }))}>
                          + Sumar
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {hayRecepciones && (
        <>
          <h2 style={{ fontSize: 16, margin: "28px 0 10px" }}>Recepciones</h2>
          <div style={{ display: "grid", gap: 8 }}>
            {envio.recepciones.map((r) => (
              <div key={r.id} style={{ padding: "8px 14px", border: "1px solid var(--color-divider)", borderRadius: 10 }}>
                <strong style={{ fontSize: 13 }}>{formatDate(r.fecha)}</strong>
                <span className="cell-muted" style={{ fontSize: 12.5 }}>
                  {" "}
                  · {r.creadoPor.nombre}
                  {r.nota ? ` · ${r.nota}` : ""}
                </span>
                <div className="cell-muted" style={{ fontSize: 12.5 }}>
                  {r.items
                    .map((it) => {
                      const esperado = envio.items.find((x) => x.id === it.envioItem.id)?.compraDetalle.variante;
                      const otro = esperado && esperado.id !== it.varianteRecibidaId;
                      const costos = it.costoEnvio !== null ? ` · costos $ ${(num(it.costoEnvio) + num(it.costoSeguridad) + num(it.costoLogistica)).toFixed(2)}/u` : "";
                      return `${varianteLabel(it.varianteRecibida)} × ${it.cantidad}${otro ? ` (esperado: ${esperado.product.name})` : ""}${costos}`;
                    })
                    .join(" · ")}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <div style={{ marginTop: 24, paddingTop: 20, borderTop: "1px solid var(--line)", display: "flex", gap: 10, flexWrap: "wrap" }}>
        {armando && (
          <button type="button" className="button" disabled={busy || envio.items.length === 0} onClick={() => run(() => marcarEnvioEnTransito(id))}>
            Marcar como enviado
          </button>
        )}
        {enCamino && faltan > 0 && (
          <button type="button" className="button" disabled={busy} onClick={abrirRecepcion}>
            Registrar recepción
          </button>
        )}
        {enCamino && hayRecepciones && faltan > 0 && (
          <button
            type="button"
            className="action-btn"
            disabled={busy}
            onClick={() =>
              run(() => cerrarEnvio(id), `¿Cerrar el envío dando por no llegadas ${faltan} unidades? Vuelven a quedar recogidas sin enviar, para armar otro envío.`)
            }
          >
            Cerrar con lo recibido
          </button>
        )}
        {esAdmin && envio.estado !== "ANULADO" && comprasTc.length > 0 && (
          <button type="button" className="action-btn" disabled={busy} onClick={abrirCorreccionTc}>
            Corregir tipo de cambio
          </button>
        )}
        {esAdmin && hayRecepciones && (
          <button type="button" className="action-btn" disabled={busy} onClick={abrirCorreccionCostos}>
            Corregir costos
          </button>
        )}
        {(armando || (enCamino && !hayRecepciones)) && (
          <button
            type="button"
            className="action-btn danger"
            disabled={busy}
            onClick={() => run(() => anularEnvio(id), "¿Anular el envío? Sus productos vuelven a quedar recogidos sin enviar.")}
          >
            Anular envío
          </button>
        )}
      </div>

      {recibiendo && (
        <Modal title="Registrar recepción" onClose={() => setRecibiendo(false)} maxWidth={1080}>
          <form className="form-grid" onSubmit={handleRecibir}>
            <p className="cell-muted" style={{ margin: 0, fontSize: 13 }}>
              Indicá cuántas unidades llegaron de cada producto. Lo que no llegue sigue en camino. Si llegó un producto distinto al esperado, usá
              «Llegó otro».
            </p>
            <CostosPorCategoria
              items={pendientes.map((i) => ({ id: i.id, categoria: i.compraDetalle.variante.product.category }))}
              onAplicar={(ids, costos) =>
                setLineas((prev) => {
                  const siguiente = { ...prev };
                  for (const itemId of ids) {
                    const actual = siguiente[itemId] ?? { cantidad: 0 };
                    siguiente[itemId] = {
                      ...actual,
                      ...(costos.envio.trim() !== "" ? { envio: costos.envio } : {}),
                      ...(costos.seguridad.trim() !== "" ? { seguridad: costos.seguridad } : {}),
                      ...(costos.logistica.trim() !== "" ? { logistica: costos.logistica } : {}),
                    };
                  }
                  return siguiente;
                })
              }
            />
            <div className="table-scroll">
              <table className="table table-minimal table-compact">
                <thead>
                  <tr>
                    <th>Marca</th>
                    <th style={{ minWidth: 200 }}>Esperado</th>
                    <th className="num">Faltan</th>
                    <th className="num">Llegaron</th>
                    <th>Llegó</th>
                    <th className="num">Envío $</th>
                    <th className="num">Seguridad $</th>
                    <th className="num">Logística $</th>
                    <th className="num">Costo real $</th>
                  </tr>
                </thead>
                <tbody>
                  {pendientes.map((i) => {
                    const falta = i.cantidad - i.cantidadRecibida;
                    const l = lineas[i.id] ?? { cantidad: 0 };
                    return (
                      <tr key={i.id}>
                        <td>
                          <MarcaChip v={i.compraDetalle.variante} />
                        </td>
                        <td className="cell-primary">
                          {productoLabel(i.compraDetalle.variante)}
                          <div style={{ marginTop: 3 }}>
                            <span className="envio-chip-compra envio-chip-compra--sm">{i.compraDetalle.proforma.codigo}</span>
                          </div>
                        </td>
                        <td className="num">{falta}</td>
                        <td className="num">
                          <input
                            className="field"
                            type="number"
                            min={0}
                            max={falta}
                            value={l.cantidad}
                            aria-label={`Unidades que llegaron de ${i.compraDetalle.variante.product.name}`}
                            onChange={(e) => setLineas((prev) => ({ ...prev, [i.id]: { ...l, cantidad: Math.max(0, Math.min(falta, parseInt(e.target.value, 10) || 0)) } }))}
                            style={{ width: 80, textAlign: "center" }}
                          />
                        </td>
                        <td style={{ minWidth: 220 }}>
                          {l.buscando ? (
                            <VarianteBuscador
                              onCancel={() => setLineas((prev) => ({ ...prev, [i.id]: { ...l, buscando: false } }))}
                              onPick={(v) => setLineas((prev) => ({ ...prev, [i.id]: { ...l, variante: v, buscando: false } }))}
                            />
                          ) : (
                            <div>
                              <span>{l.variante ? l.variante.label : "Lo esperado"}</span>
                              <button type="button" className="link-button" style={{ marginLeft: 8, fontSize: 12 }} onClick={() => setLineas((prev) => ({ ...prev, [i.id]: { ...l, buscando: true } }))}>
                                Llegó otro
                              </button>
                              {l.variante && (
                                <button type="button" className="link-button" style={{ marginLeft: 8, fontSize: 12 }} onClick={() => setLineas((prev) => ({ ...prev, [i.id]: { ...l, variante: undefined } }))}>
                                  Restaurar
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                        {(["envio", "seguridad", "logistica"] as const).map((campo) => {
                          const estimado = campo === "envio" ? i.compraDetalle.costoEnvio : campo === "seguridad" ? i.compraDetalle.costoSeguridad : i.compraDetalle.costoLogistica;
                          return (
                            <td className="num" key={campo}>
                              <input
                                className="field"
                                type="number"
                                min={0}
                                step="0.01"
                                value={l[campo] ?? String(num(estimado))}
                                aria-label={`Costo de ${campo} por unidad de ${i.compraDetalle.variante.product.name}`}
                                onChange={(e) => setLineas((prev) => ({ ...prev, [i.id]: { ...l, [campo]: e.target.value } }))}
                                style={{ width: 76, textAlign: "center" }}
                              />
                            </td>
                          );
                        })}
                        <td className="num cell-primary">
                          {costoUnitario(i, l).toFixed(2)}
                          <div className="cell-muted" style={{ fontSize: 11, fontWeight: 400 }}>compra {num(i.compraDetalle.precioCompra).toFixed(2)}</div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="cell-muted" style={{ margin: 0, fontSize: 12.5 }}>
              Los costos de envío, seguridad y logística vienen con lo estimado en la compra: corrígelos con lo que realmente costó, por unidad: por categoría arriba (se copia a todas sus líneas) o línea por línea en la tabla. El precio de compra no se modifica. El costo real queda en el lote y es el que usa el margen de las ventas.
            </p>
            <div>
              <button
                type="button"
                className="link-button"
                onClick={() => setLineas(Object.fromEntries(pendientes.map((i) => [i.id, { ...(lineas[i.id] ?? {}), cantidad: i.cantidad - i.cantidadRecibida }])))}
              >
                Llegó todo lo que falta
              </button>
            </div>
            {esAdmin && comprasTc.length > 0 && (
              <details>
                <summary style={{ cursor: "pointer", fontSize: 13 }}>Corregir el tipo de cambio de las compras (solo si se registró mal)</summary>
                <div style={{ marginTop: 8 }}>
                  <TiposCambioEditor compras={comprasTc} valores={tcValores} onChange={setTcValores} />
                </div>
              </details>
            )}
            <div>
              <label>Nota (opcional)</label>
              <input className="field" value={notaRecepcion} maxLength={300} onChange={(e) => setNotaRecepcion(e.target.value)} placeholder="Ej. llegó la primera caja" />
            </div>
            {recError && <p className="error-text">{recError}</p>}
            <div className="form-actions">
              <button type="button" className="link-button" onClick={() => setRecibiendo(false)}>
                Cancelar
              </button>
              <button type="submit" className="button" disabled={busy}>
                {busy ? "Guardando..." : "Registrar recepción"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {corrigiendoCostos && (
        <Modal title="Corregir costos de lo recibido" onClose={() => setCorrigiendoCostos(false)} maxWidth={1000}>
          <form className="form-grid" onSubmit={handleCorregirCostos}>
            <p className="cell-muted" style={{ margin: 0, fontSize: 13 }}>
              Corrige lo que realmente costó el envío, la seguridad y la logística por unidad de lo ya recibido. Por categoría arriba (se copia a
              todas sus líneas) o línea por línea en la tabla.
            </p>
            <CostosPorCategoria
              items={recibidos.map((it) => ({ id: it.id, categoria: it.varianteRecibida.product.category }))}
              onAplicar={(ids, costos) =>
                setCLineas((prev) => {
                  const siguiente = { ...prev };
                  for (const itemId of ids) {
                    siguiente[itemId] = {
                      ...(siguiente[itemId] ?? {}),
                      ...(costos.envio.trim() !== "" ? { envio: costos.envio } : {}),
                      ...(costos.seguridad.trim() !== "" ? { seguridad: costos.seguridad } : {}),
                      ...(costos.logistica.trim() !== "" ? { logistica: costos.logistica } : {}),
                    };
                  }
                  return siguiente;
                })
              }
            />
            <div className="table-scroll">
              <table className="table table-minimal table-compact">
                <thead>
                  <tr>
                    <th>Marca</th>
                    <th style={{ minWidth: 220 }}>Recibido</th>
                    <th className="num">Cant.</th>
                    <th className="num">Envío $</th>
                    <th className="num">Seguridad $</th>
                    <th className="num">Logística $</th>
                    <th className="num">Costos $/u</th>
                  </tr>
                </thead>
                <tbody>
                  {recibidos.map((it) => {
                    const l = cLineas[it.id] ?? {};
                    const valor = (campo: "envio" | "seguridad" | "logistica", actual: string | null) => (l[campo] !== undefined ? num(l[campo]) : num(actual));
                    const total = valor("envio", it.costoEnvio) + valor("seguridad", it.costoSeguridad) + valor("logistica", it.costoLogistica);
                    return (
                      <tr key={it.id}>
                        <td>
                          <MarcaChip v={it.varianteRecibida} />
                        </td>
                        <td className="cell-primary">
                          {productoLabel(it.varianteRecibida)}
                          <div className="cell-muted" style={{ fontSize: 12, fontWeight: 400 }}>{formatDate(it.fecha)}</div>
                        </td>
                        <td className="num">{it.cantidad}</td>
                        {(["envio", "seguridad", "logistica"] as const).map((campo) => {
                          const actual = campo === "envio" ? it.costoEnvio : campo === "seguridad" ? it.costoSeguridad : it.costoLogistica;
                          return (
                            <td className="num" key={campo}>
                              <input
                                className="field"
                                type="number"
                                min={0}
                                step="0.01"
                                value={l[campo] ?? String(num(actual))}
                                aria-label={`Costo de ${campo} por unidad de ${it.varianteRecibida.product.name}`}
                                onChange={(e) => setCLineas((prev) => ({ ...prev, [it.id]: { ...l, [campo]: e.target.value } }))}
                                style={{ width: 76, textAlign: "center" }}
                              />
                            </td>
                          );
                        })}
                        <td className="num cell-primary">{total.toFixed(2)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="cell-muted" style={{ margin: 0, fontSize: 12 }}>
              Al guardar se actualiza el costo de los lotes (también de los que se traspasaron a otro almacén) y se recalcula el margen de las ventas ya hechas
              con ellos. Los lotes que ya se convirtieron en probadores o decants no se tocan. Cada cambio queda anotado en el historial de la compra.
            </p>
            {cAviso.length > 0 && (
              <div className="error-text" style={{ fontSize: 13 }}>
                Se guardó lo demás, pero estos no se pudieron corregir:
                <ul style={{ margin: "4px 0 0 18px" }}>
                  {cAviso.map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
              </div>
            )}
            <div>
              <label>Motivo (opcional)</label>
              <input className="field" value={cMotivo} maxLength={300} onChange={(e) => setCMotivo(e.target.value)} placeholder="Ej. el flete real fue mayor" />
            </div>
            {cError && <p className="error-text">{cError}</p>}
            <div className="form-actions">
              <button type="button" className="link-button" onClick={() => setCorrigiendoCostos(false)}>
                {cAviso.length > 0 ? "Cerrar" : "Cancelar"}
              </button>
              <button type="submit" className="button" disabled={busy}>
                {busy ? "Guardando..." : "Guardar costos"}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {corrigiendoTc && (
        <Modal title="Corregir tipo de cambio" onClose={() => setCorrigiendoTc(false)} maxWidth={620}>
          <form className="form-grid" onSubmit={handleCorregirTc}>
            <p className="cell-muted" style={{ margin: 0, fontSize: 13 }}>
              Si el tipo de cambio de alguna compra de este envío se registró mal, corrígelo aquí. Es un tipo de cambio por compra (Bs por dólar).
            </p>
            <TiposCambioEditor compras={comprasTc} valores={tcValores} onChange={setTcValores} />
            <div>
              <label>Motivo (opcional)</label>
              <input className="field" value={tcMotivo} maxLength={300} onChange={(e) => setTcMotivo(e.target.value)} placeholder="Ej. se cargó 6.86 en vez de 6.96" />
            </div>
            {tcError && <p className="error-text">{tcError}</p>}
            <div className="form-actions">
              <button type="button" className="link-button" onClick={() => setCorrigiendoTc(false)}>
                Cancelar
              </button>
              <button type="submit" className="button" disabled={busy}>
                {busy ? "Guardando..." : "Guardar tipo de cambio"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
