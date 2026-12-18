"use client";

import { Fragment, Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ApiError, createEnvio, downloadEnvioPdf, getAlmacenes, getBrands, getCategories, getEnvios, getEnviosDisponibles, getEnviosResumen, getProveedores } from "../../../../lib/api";
import type { Almacen, Brand, Category, EnvioDisponible, EnviosResumenTarjetas, EnvioResumen, EstadoEnvio, Page, Proveedor } from "../../../../lib/types";
import { ORDEN_INICIAL, ordenarPorColumna, ordenarPorMarcaProducto, type OrdenColumna } from "../../../../lib/orden-variante";
import { ThOrdenEnvio } from "../../../../components/stock/ThOrdenEnvio";
import { Modal } from "../../../../components/Modal";
import { AlmacenSelector, ProveedorSelector } from "../../../../components/proformas/selectors";
import { ESTADO_ENVIO_CLASE, ESTADO_ENVIO_LABEL } from "../../../../lib/envio-estados";

// 10 envíos por página: cada uno se puede desplegar y muestra todo su contenido.
const PAGE_SIZE = 10;

function formatDate(value: string | null): string {
  return value ? new Date(value).toLocaleDateString("es-VE", { year: "numeric", month: "short", day: "numeric" }) : "—";
}

// Qué ve la lista: todos, un estado, o los que ya recibieron algo pero todavía tienen faltantes.
type Vista = "" | EstadoEnvio | "FALTANTES";
type Orden = "recientes" | "antiguos" | "codigo" | "faltantes" | "salida" | "recepcion";
const ORDENES: [Orden, string][] = [
  ["recientes", "Más recientes"],
  ["antiguos", "Más antiguos"],
  ["codigo", "Código de envío"],
  ["faltantes", "Más faltantes"],
  ["salida", "Fecha de salida"],
  ["recepcion", "Fecha de recepción"],
];

function avanceEnvio(envio: EnvioResumen) {
  const total = envio.items.reduce((n, i) => n + i.cantidad, 0);
  const recibidas = envio.items.reduce((n, i) => n + i.cantidadRecibida, 0);
  const faltan = total - recibidas;
  const anulado = envio.estado === "ANULADO";
  let tono = "neutro";
  let texto = "sin salir";
  if (envio.estado === "EN_TRANSITO") {
    if (recibidas === 0) { tono = "azul"; texto = "en camino"; }
    else if (faltan > 0) { tono = "ambar"; texto = `faltan ${faltan}`; }
  }
  if (envio.estado === "RECIBIDO") { tono = faltan > 0 ? "ambar" : "verde"; texto = faltan > 0 ? `faltaron ${faltan}` : "completo"; }
  if (anulado) { tono = "neutro"; texto = "anulado"; }
  return { total, recibidas, faltan, tono, texto, porcentaje: total > 0 ? Math.round((recibidas / total) * 100) : 0 };
}

function nombreVariante(v: EnvioDisponible["variante"]): string {
  const opciones = v.options.map((o) => o.optionValue.value).join(", ");
  return `${v.product.name}${opciones ? ` — ${opciones}` : ""}`;
}

function EnviosContenido() {
  const router = useRouter();
  const params = useSearchParams();
  const [vista, setVista] = useState<Vista>("");
  const [orden, setOrden] = useState<Orden>("recientes");
  const [marcaId, setMarcaId] = useState("");
  const [marcas, setMarcas] = useState<Brand[]>([]);
  const [resumen, setResumen] = useState<EnviosResumenTarjetas | null>(null);
  const [agrupar, setAgrupar] = useState<"envio" | "marca">("envio");
  const [categoryId, setCategoryId] = useState("");
  const [proveedorId, setProveedorId] = useState("");
  const [almacenFiltroId, setAlmacenFiltroId] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [categorias, setCategorias] = useState<Category[]>([]);
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [abiertos, setAbiertos] = useState<Set<string>>(new Set());
  const [descargandoId, setDescargandoId] = useState<string | null>(null);
  const [pageNum, setPageNum] = useState(1);
  const [data, setData] = useState<Page<EnvioResumen> | null>(null);
  const [error, setError] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [almacenes, setAlmacenes] = useState<Almacen[]>([]);
  const [disponibles, setDisponibles] = useState<EnvioDisponible[] | null>(null);
  const [ordenModal, setOrdenModal] = useState<OrdenColumna>(ORDEN_INICIAL);
  const [almacenId, setAlmacenId] = useState("");
  const [nota, setNota] = useState("");
  const [cantidades, setCantidades] = useState<Record<string, number>>({});
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    getEnvios({
      estado: vista && vista !== "FALTANTES" ? vista : undefined,
      conFaltantes: vista === "FALTANTES" || undefined,
      marcaId: marcaId || undefined,
      orden,
      categoryId: categoryId || undefined,
      proveedorId: proveedorId || undefined,
      almacenId: almacenFiltroId || undefined,
      search: search || undefined,
      page: pageNum,
      limit: PAGE_SIZE,
    })
      .then(setData)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [vista, orden, marcaId, categoryId, proveedorId, almacenFiltroId, search, pageNum]);

  useEffect(() => {
    getCategories().then((c) => setCategorias(c.filter((x) => x.parentId === null))).catch(() => {});
    getProveedores({ activo: "true", pageSize: 500 }).then((p) => setProveedores(p.items)).catch(() => {});
    getAlmacenes({ pageSize: 200 }).then((p) => setAlmacenes(p.items.filter((a) => a.activo))).catch(() => {});
    getBrands().then(setMarcas).catch(() => {});
    getEnviosResumen().then(setResumen).catch(() => {});
  }, []);

  // Búsqueda por producto o marca con debounce.
  useEffect(() => {
    if (searchInput.trim() === search) return;
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPageNum(1);
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  function alternar(id: string) {
    setAbiertos((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function descargar(envio: EnvioResumen) {
    setDescargandoId(envio.id);
    try {
      await downloadEnvioPdf(envio.id, envio.codigo);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setDescargandoId(null);
    }
  }

  function limpiar() {
    setVista("");
    setMarcaId("");
    setCategoryId("");
    setProveedorId("");
    setAlmacenFiltroId("");
    setSearchInput("");
    setSearch("");
    setPageNum(1);
  }

  const hayFiltros = Boolean(vista || marcaId || categoryId || proveedorId || almacenFiltroId || search);

  function openModal() {
    setFormError("");
    setNota("");
    setCantidades({});
    setDisponibles(null);
    setModalOpen(true);
    getAlmacenes({ pageSize: 200 })
      .then((page) => {
        const activos = page.items.filter((a) => a.activo);
        setAlmacenes(activos);
        setAlmacenId((prev) => prev || (activos.find((a) => a.predeterminado) ?? activos[0])?.id || "");
      })
      .catch(() => {});
    getEnviosDisponibles()
      .then(setDisponibles)
      .catch((e) => setFormError(e instanceof Error ? e.message : String(e)));
  }

  // Llegar con ?nuevo=1 (desde una compra o el panel) abre directo el armado de envío.
  useEffect(() => {
    if (params.get("nuevo") === "1") {
      openModal();
      router.replace("/dashboard/stock/envios");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setFormError("");
    if (!almacenId) {
      setFormError("Elegí el almacén al que llega el envío.");
      return;
    }
    const items = Object.entries(cantidades)
      .filter(([, c]) => c > 0)
      .map(([compraDetalleId, cantidad]) => ({ compraDetalleId, cantidad }));
    setSubmitting(true);
    try {
      const envio = await createEnvio({ almacenDestinoId: almacenId, nota: nota.trim() || undefined, items });
      router.push(`/dashboard/stock/envios/${envio.id}`);
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : String(err));
      setSubmitting(false);
    }
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const elegidas = Object.values(cantidades).reduce((n, c) => n + c, 0);
  // Un envío lleva a un solo almacén: las compras que van a otro almacén no se pueden mezclar en el mismo envío.
  const compatible = (l: { proforma: { almacenId: string | null } }, destino: string) => !l.proforma.almacenId || l.proforma.almacenId === destino;
  const hayVariosAlmacenes = new Set((disponibles ?? []).map((l) => l.proforma.almacenId).filter(Boolean)).size > 1;
  const nombreAlmacen = (id: string | null) => almacenes.find((a) => a.id === id)?.nombre ?? "—";
  /** Cambia el almacén del envío y descarta lo elegido de compras que van a otro almacén. */
  function cambiarAlmacen(id: string) {
    setAlmacenId(id);
    setCantidades((prev) => Object.fromEntries(Object.entries(prev).filter(([lid]) => { const l = disponibles?.find((d) => d.id === lid); return !l || compatible(l, id); })));
  }

  function elegirVista(v: Vista) {
    setVista(v);
    setPageNum(1);
  }

  // Encabezados que ordenan con un clic: cada uno alterna entre su orden y el de siempre.
  function ordenarPor(o: Orden) {
    setOrden((prev) => (prev === o ? "recientes" : o));
    setPageNum(1);
  }
  function ordenarEnvio() {
    setOrden((prev) => (prev === "recientes" ? "antiguos" : "recientes"));
    setPageNum(1);
  }
  const flecha = (...activos: Orden[]) => (activos.includes(orden) ? (orden === "antiguos" ? " ↑" : " ↓") : " ↕");

  const chipsActivos: { clave: string; texto: string; quitar: () => void }[] = [];
  if (marcaId) chipsActivos.push({ clave: "marca", texto: `Marca: ${marcas.find((m) => m.id === marcaId)?.name ?? "…"}`, quitar: () => setMarcaId("") });
  if (proveedorId) chipsActivos.push({ clave: "prov", texto: `Proveedor: ${proveedores.find((p) => p.id === proveedorId)?.nombre ?? "…"}`, quitar: () => setProveedorId("") });
  if (categoryId) chipsActivos.push({ clave: "cat", texto: `Categoría: ${categorias.find((c) => c.id === categoryId)?.name ?? "…"}`, quitar: () => setCategoryId("") });
  if (almacenFiltroId) chipsActivos.push({ clave: "alm", texto: `Almacén: ${almacenes.find((a) => a.id === almacenFiltroId)?.nombre ?? "…"}`, quitar: () => setAlmacenFiltroId("") });
  if (search) chipsActivos.push({ clave: "q", texto: `Búsqueda: ${search}`, quitar: () => { setSearchInput(""); setSearch(""); } });

  const chipsEstado: { valor: Vista; etiqueta: string; cuenta: number | null }[] = [
    { valor: "", etiqueta: "Todos", cuenta: resumen?.total ?? null },
    { valor: "ARMANDO", etiqueta: ESTADO_ENVIO_LABEL.ARMANDO, cuenta: resumen?.porEstado.ARMANDO ?? null },
    { valor: "EN_TRANSITO", etiqueta: ESTADO_ENVIO_LABEL.EN_TRANSITO, cuenta: resumen?.porEstado.EN_TRANSITO ?? null },
    { valor: "FALTANTES", etiqueta: "Con faltantes", cuenta: resumen?.conFaltantes.envios ?? null },
    { valor: "RECIBIDO", etiqueta: ESTADO_ENVIO_LABEL.RECIBIDO, cuenta: resumen?.porEstado.RECIBIDO ?? null },
    { valor: "ANULADO", etiqueta: ESTADO_ENVIO_LABEL.ANULADO, cuenta: resumen?.porEstado.ANULADO ?? null },
  ];

  const todosAbiertos = data ? data.items.every((e) => abiertos.has(e.id)) : false;

  // Vista "Por marca": las líneas de los envíos de esta página, juntas por marca.
  const porMarca = (() => {
    if (!data) return [];
    const mapa = new Map<string, { marca: string; lineas: { envio: EnvioResumen; item: EnvioResumen["items"][number] }[] }>();
    for (const envio of data.items) {
      for (const item of envio.items) {
        const marca = item.compraDetalle.variante.product.brand?.name ?? "Sin marca";
        const g = mapa.get(marca) ?? { marca, lineas: [] };
        g.lineas.push({ envio, item });
        mapa.set(marca, g);
      }
    }
    return Array.from(mapa.values()).sort((a, b) => a.marca.localeCompare(b.marca, "es"));
  })();

  return (
    <div className="envios-page">
      <div className="envios-head">
        <div>
          <h1>Envíos</h1>
          <p>
            Un envío agrupa los productos ya recogidos (de una o varias compras y proveedores) que viajan juntos. Puede llegar por partes: lo que no
            llegó sigue en camino y las compras se completan cuando llegó todo.
          </p>
        </div>
        <button type="button" className="btn-cta" onClick={openModal}>
          <span className="btn-cta-icon">+</span> Nuevo envío
        </button>
      </div>

      <div className="envios-tarjetas">
        <button type="button" className={`envios-tarjeta${vista === "ARMANDO" ? " on" : ""}`} onClick={() => elegirVista(vista === "ARMANDO" ? "" : "ARMANDO")}>
          <span className="envios-tarjeta-titulo">Armando</span>
          <span className="envios-tarjeta-num">{resumen ? resumen.armando.envios : "—"}</span>
          <span className="envios-tarjeta-sub">{resumen ? `${resumen.armando.unidades} unidades por enviar` : "\u00a0"}</span>
        </button>
        <button type="button" className={`envios-tarjeta envios-tarjeta--azul${vista === "EN_TRANSITO" ? " on" : ""}`} onClick={() => elegirVista(vista === "EN_TRANSITO" ? "" : "EN_TRANSITO")}>
          <span className="envios-tarjeta-titulo">En camino</span>
          <span className="envios-tarjeta-num">{resumen ? resumen.enCamino.envios : "—"}</span>
          <span className="envios-tarjeta-sub">{resumen ? `${resumen.enCamino.unidades} unidades viajando` : "\u00a0"}</span>
        </button>
        <button type="button" className={`envios-tarjeta envios-tarjeta--ambar${vista === "FALTANTES" ? " on" : ""}`} onClick={() => elegirVista(vista === "FALTANTES" ? "" : "FALTANTES")}>
          <span className="envios-tarjeta-titulo">Llegaron incompletos</span>
          <span className="envios-tarjeta-num">{resumen ? resumen.conFaltantes.envios : "—"}</span>
          <span className="envios-tarjeta-sub">{resumen ? `${resumen.conFaltantes.unidades} unidades todavía faltan` : "\u00a0"}</span>
        </button>
        <button type="button" className={`envios-tarjeta envios-tarjeta--verde${vista === "RECIBIDO" ? " on" : ""}`} onClick={() => elegirVista(vista === "RECIBIDO" ? "" : "RECIBIDO")}>
          <span className="envios-tarjeta-titulo">Recibidos este mes</span>
          <span className="envios-tarjeta-num">{resumen ? resumen.recibidosMes.envios : "—"}</span>
          <span className="envios-tarjeta-sub">{resumen ? `${resumen.recibidosMes.unidades} unidades en stock` : "\u00a0"}</span>
        </button>
      </div>

      <div className="envios-panel envios-filtros">
        <div className="envios-chips" role="group" aria-label="Estado del envío">
          {chipsEstado.map((c) => (
            <button key={c.valor || "todos"} type="button" className={`envios-chip${vista === c.valor ? " on" : ""}`} onClick={() => elegirVista(c.valor)}>
              {c.etiqueta}
              {c.cuenta !== null && <b>{c.cuenta}</b>}
            </button>
          ))}
        </div>

        <div className="envios-filtros-grid">
          <div className="filter-field envios-filtro-buscar">
            <label className="filter-label">Buscar producto o código</label>
            <input className="field" type="search" value={searchInput} onChange={(e) => setSearchInput(e.target.value)} placeholder="Nombre, código o marca" />
          </div>
          <div className="filter-field">
            <label className="filter-label">Marca</label>
            <select className="field" value={marcaId} onChange={(e) => { setMarcaId(e.target.value); setPageNum(1); }}>
              <option value="">Todas</option>
              {marcas.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <div className="filter-field">
            <label className="filter-label">Proveedor</label>
            <ProveedorSelector options={proveedores} value={proveedorId} placeholder="Todos" onChange={(id) => { setProveedorId(id); setPageNum(1); }} />
          </div>
          <div className="filter-field">
            <label className="filter-label">Categoría</label>
            <select className="field" value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setPageNum(1); }}>
              <option value="">Todas</option>
              {categorias.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="filter-field">
            <label className="filter-label">Almacén destino</label>
            <select className="field" value={almacenFiltroId} onChange={(e) => { setAlmacenFiltroId(e.target.value); setPageNum(1); }}>
              <option value="">Todos</option>
              {almacenes.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.nombre}
                </option>
              ))}
            </select>
          </div>
          <div className="filter-field">
            <label className="filter-label">Ordenar por</label>
            <select className="field envios-orden" value={orden} onChange={(e) => { setOrden(e.target.value as Orden); setPageNum(1); }}>
              {ORDENES.map(([valor, etiqueta]) => (
                <option key={valor} value={valor}>
                  {etiqueta}
                </option>
              ))}
            </select>
          </div>
        </div>

        {hayFiltros && (
          <div className="envios-activos">
            <span>Filtros activos:</span>
            {vista && (
              <button type="button" className="envios-chip envios-chip--chico" onClick={() => elegirVista("")}>
                Estado: {vista === "FALTANTES" ? "Con faltantes" : ESTADO_ENVIO_LABEL[vista]} <span aria-hidden="true">×</span>
              </button>
            )}
            {chipsActivos.map((c) => (
              <button key={c.clave} type="button" className="envios-chip envios-chip--chico" onClick={() => { c.quitar(); setPageNum(1); }}>
                {c.texto} <span aria-hidden="true">×</span>
              </button>
            ))}
            <button type="button" className="link-button" onClick={limpiar}>
              Limpiar filtros
            </button>
          </div>
        )}
      </div>

      {error && <p className="error-text">{error}</p>}
      {!data && !error && <p>Cargando...</p>}
      {data && data.items.length === 0 && (
        <div className="envios-panel">
          <p style={{ margin: 0 }}>No hay envíos con estos filtros.</p>
        </div>
      )}
      {data && data.items.length > 0 && (
        <div className="envios-panel envios-lista">
          <div className="envios-lista-barra">
            <span className="envios-lista-total">
              <b>{data.total} {data.total === 1 ? "envío" : "envíos"}</b> · mostrando {(pageNum - 1) * data.pageSize + 1}–{(pageNum - 1) * data.pageSize + data.items.length}
            </span>
            <div className="envios-lista-acciones">
              <div className="seg" role="group" aria-label="Cómo agrupar">
                <button type="button" className={agrupar === "envio" ? "on" : undefined} onClick={() => setAgrupar("envio")}>
                  Por envío
                </button>
                <button type="button" className={agrupar === "marca" ? "on" : undefined} onClick={() => setAgrupar("marca")}>
                  Por marca
                </button>
              </div>
              {agrupar === "envio" && (
                <button type="button" className="action-btn" onClick={() => setAbiertos(todosAbiertos ? new Set() : new Set(data.items.map((e) => e.id)))}>
                  {todosAbiertos ? "Contraer todo" : "Expandir todo"}
                </button>
              )}
            </div>
          </div>

          {agrupar === "envio" && (
            <div className="table-scroll">
              <div className="envios-tabla">
                <div className="envios-fila envios-fila--cab">
                  <button type="button" className={`envios-th${orden === "recientes" || orden === "antiguos" ? " on" : ""}`} onClick={ordenarEnvio}>Envío{flecha("recientes", "antiguos")}</button>
                  <span className="envios-th">Estado</span>
                  <span className="envios-th">Destino</span>
                  <button type="button" className={`envios-th${orden === "faltantes" ? " on" : ""}`} onClick={() => ordenarPor("faltantes")}>Llegaron{flecha("faltantes")}</button>
                  <button type="button" className={`envios-th${orden === "salida" ? " on" : ""}`} onClick={() => ordenarPor("salida")}>Salió{flecha("salida")}</button>
                  <button type="button" className={`envios-th${orden === "recepcion" ? " on" : ""}`} onClick={() => ordenarPor("recepcion")}>Recibido{flecha("recepcion")}</button>
                </div>
                {data.items.map((envio) => {
                  const av = avanceEnvio(envio);
                  const compras = Array.from(new Set(envio.items.map((i) => i.compraDetalle.proforma.codigo)));
                  const marcasEnvio = new Set(envio.items.map((i) => i.compraDetalle.variante.product.brand?.name ?? "—"));
                  const proveedoresEnvio = new Set(envio.items.map((i) => i.compraDetalle.proveedor?.nombre ?? "—"));
                  const abierto = abiertos.has(envio.id);
                  return (
                    <Fragment key={envio.id}>
                      <div className={`envios-fila envios-fila--envio${abierto ? " abierto" : ""}`} aria-expanded={abierto} onClick={() => alternar(envio.id)}>
                        <div className="envios-celda-envio">
                          <span className="reg-chevron">{abierto ? "▾" : "▸"}</span>
                          <div>
                            <Link href={`/dashboard/stock/envios/${envio.id}`} className="envios-codigo" title="Abrir el envío" onClick={(e) => e.stopPropagation()}>
                              {envio.codigo}
                            </Link>
                            <span className="envios-sub">{compras.length > 0 ? `${compras.length === 1 ? "Compra" : "Compras"} ${compras.join(", ")}` : "Sin compras"}</span>
                          </div>
                        </div>
                        <span>
                          <span className={`badge ${ESTADO_ENVIO_CLASE[envio.estado]}`}>{ESTADO_ENVIO_LABEL[envio.estado]}</span>
                        </span>
                        <span>{envio.almacenDestino.nombre}</span>
                        <div className="envios-avance">
                          <div className="envios-avance-texto">
                            <span>
                              <b>{av.recibidas}</b> de {av.total}
                            </span>
                            <span className={`envios-avance-estado envios-avance-estado--${av.tono}`}>{av.texto}</span>
                          </div>
                          <div className="envios-barra">
                            <span className={`envios-barra-${av.tono}`} style={{ width: `${av.tono === "azul" && av.porcentaje === 0 ? 3 : av.porcentaje}%` }} />
                          </div>
                        </div>
                        <span className="envios-fecha">{formatDate(envio.fechaEnvio)}</span>
                        <span className="envios-fecha">{formatDate(envio.fechaRecepcion)}</span>
                      </div>
                      {abierto && (
                        <div className="envios-detalle">
                          <div className="envios-detalle-caja">
                            <div className="table-scroll">
                              <table className="table table-minimal table-compact">
                                <thead>
                                  <tr>
                                    <th>Marca</th>
                                    <th style={{ minWidth: 220 }}>Producto</th>
                                    <th>Compra</th>
                                    <th>Proveedor</th>
                                    <th className="num">Cant.</th>
                                    <th className="num">Llegaron</th>
                                    <th className="num">Faltan</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {ordenarPorMarcaProducto(envio.items, (i) => i.compraDetalle.variante).map((i) => {
                                    const v = i.compraDetalle.variante;
                                    const opciones = v.options.map((o) => o.optionValue.value).join(", ");
                                    const falta = i.cantidad - i.cantidadRecibida;
                                    return (
                                      <tr key={i.id}>
                                        <td>{v.product.brand?.name ? <span className="envios-marca">{v.product.brand.name}</span> : <span className="cell-muted">—</span>}</td>
                                        <td className="cell-primary">
                                          {v.product.name}
                                          {opciones && <span className="cell-muted" style={{ fontWeight: 400 }}> · {opciones}</span>}
                                        </td>
                                        <td>
                                          <Link href={`/dashboard/proformas/${i.compraDetalle.proforma.id}`} className="link-button">
                                            {i.compraDetalle.proforma.codigo}
                                          </Link>
                                        </td>
                                        <td className="cell-muted">{i.compraDetalle.proveedor?.nombre ?? "—"}</td>
                                        <td className="num">{i.cantidad}</td>
                                        <td className="num">{i.cantidadRecibida}</td>
                                        <td className="num">{falta > 0 ? <span className="badge badge-warn">{falta}</span> : <span className="cell-muted">—</span>}</td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                                <tfoot>
                                  <tr>
                                    <td colSpan={4} className="cell-muted" style={{ textAlign: "right", fontWeight: 600 }}>
                                      Total de unidades
                                    </td>
                                    <td className="num cell-primary">{av.total}</td>
                                    <td className="num cell-primary">{av.recibidas}</td>
                                    <td className="num cell-primary">{av.faltan > 0 ? av.faltan : "—"}</td>
                                  </tr>
                                </tfoot>
                              </table>
                            </div>
                            <div className="envios-detalle-pie">
                              <span className="cell-muted" style={{ fontSize: 12.5 }}>
                                {marcasEnvio.size} {marcasEnvio.size === 1 ? "marca" : "marcas"} · {proveedoresEnvio.size} {proveedoresEnvio.size === 1 ? "proveedor" : "proveedores"}
                                {envio.nota ? ` · Nota: ${envio.nota}` : ""}
                                {envio.notaPie ? ` · Pie del PDF: ${envio.notaPie}` : ""}
                              </span>
                              <span className="envios-detalle-botones">
                                <button type="button" className="action-btn" disabled={descargandoId === envio.id} onClick={() => descargar(envio)}>
                                  {descargandoId === envio.id ? "Generando..." : "Descargar PDF"}
                                </button>
                                <Link href={`/dashboard/stock/envios/${envio.id}`} className="action-btn">
                                  Abrir envío →
                                </Link>
                              </span>
                            </div>
                          </div>
                        </div>
                      )}
                    </Fragment>
                  );
                })}
              </div>
            </div>
          )}

          {agrupar === "marca" && (
            <div className="envios-marcas">
              <p className="cell-muted" style={{ margin: "0 0 10px", fontSize: 12.5 }}>
                Lo que viaja en los envíos de esta página, junto por marca.
              </p>
              {porMarca.map((g) => {
                const cant = g.lineas.reduce((n, l) => n + l.item.cantidad, 0);
                const llegaron = g.lineas.reduce((n, l) => n + l.item.cantidadRecibida, 0);
                return (
                  <div key={g.marca} className="envios-marca-grupo">
                    <div className="envios-marca-cab">
                      <span className="envios-marca">{g.marca}</span>
                      <span className="cell-muted" style={{ fontSize: 12.5 }}>
                        {cant} unidades · llegaron {llegaron}
                        {cant - llegaron > 0 ? ` · faltan ${cant - llegaron}` : ""}
                      </span>
                    </div>
                    <div className="table-scroll">
                      <table className="table table-minimal table-compact">
                        <thead>
                          <tr>
                            <th>Envío</th>
                            <th style={{ minWidth: 220 }}>Producto</th>
                            <th>Compra</th>
                            <th>Proveedor</th>
                            <th className="num">Cant.</th>
                            <th className="num">Llegaron</th>
                            <th className="num">Faltan</th>
                          </tr>
                        </thead>
                        <tbody>
                          {g.lineas.map(({ envio, item: i }) => {
                            const v = i.compraDetalle.variante;
                            const opciones = v.options.map((o) => o.optionValue.value).join(", ");
                            const falta = i.cantidad - i.cantidadRecibida;
                            return (
                              <tr key={i.id}>
                                <td>
                                  <Link href={`/dashboard/stock/envios/${envio.id}`} className="link-button">
                                    {envio.codigo}
                                  </Link>
                                </td>
                                <td className="cell-primary">
                                  {v.product.name}
                                  {opciones && <span className="cell-muted" style={{ fontWeight: 400 }}> · {opciones}</span>}
                                </td>
                                <td className="cell-muted">{i.compraDetalle.proforma.codigo}</td>
                                <td className="cell-muted">{i.compraDetalle.proveedor?.nombre ?? "—"}</td>
                                <td className="num">{i.cantidad}</td>
                                <td className="num">{i.cantidadRecibida}</td>
                                <td className="num">{falta > 0 ? <span className="badge badge-warn">{falta}</span> : <span className="cell-muted">—</span>}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {totalPages > 1 && (
            <div className="pagination envios-paginacion">
              <button type="button" className={`pagination-btn${pageNum <= 1 ? " disabled" : ""}`} disabled={pageNum <= 1} onClick={() => setPageNum((p) => p - 1)}>
                ← Anterior
              </button>
              <span className="pagination-info">
                Página {pageNum} de {totalPages}
              </span>
              <button type="button" className={`pagination-btn${pageNum >= totalPages ? " disabled" : ""}`} disabled={pageNum >= totalPages} onClick={() => setPageNum((p) => p + 1)}>
                Siguiente →
              </button>
            </div>
          )}
        </div>
      )}

      {modalOpen && (
        <Modal title="Nuevo envío" onClose={() => setModalOpen(false)} maxWidth={720}>
          <form className="form-grid" onSubmit={handleCreate}>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
              <div style={{ minWidth: 220 }}>
                <label>Almacén destino</label>
                <AlmacenSelector options={almacenes} value={almacenId} onChange={cambiarAlmacen} />
              </div>
              <div style={{ flex: 1, minWidth: 200 }}>
                <label>Nota (opcional)</label>
                <input className="field" value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Ej. carga de octubre" />
              </div>
            </div>
            <div>
              <label>Productos recogidos para enviar (podés sumar más después)</label>
              {disponibles === null ? (
                <p className="cell-muted" style={{ fontSize: 13 }}>Cargando...</p>
              ) : disponibles.length === 0 ? (
                <p className="cell-muted" style={{ fontSize: 13 }}>
                  No hay productos recogidos sin enviar. Registrá un recojo en la compra (<Link href="/dashboard/registros?tab=COMPRA">Registros</Link>).
                </p>
              ) : (
                <div className="table-scroll" style={{ maxHeight: 300, overflowY: "auto" }}>
                  <table className="table table-minimal table-compact">
                    <thead>
                      <tr>
                        <ThOrdenEnvio etiqueta="Compra" col="compra" orden={ordenModal} onOrden={setOrdenModal} />
                        {hayVariosAlmacenes && <th>Almacén</th>}
                        <ThOrdenEnvio etiqueta="Proveedor" col="proveedor" orden={ordenModal} onOrden={setOrdenModal} />
                        <ThOrdenEnvio etiqueta="Marca" col="marca" orden={ordenModal} onOrden={setOrdenModal} />
                        <ThOrdenEnvio etiqueta="Producto" col="producto" orden={ordenModal} onOrden={setOrdenModal} minWidth={200} />
                        <ThOrdenEnvio etiqueta="Recogidas sin enviar" col="cantidad" orden={ordenModal} onOrden={setOrdenModal} num />
                        <th className="num">Enviar</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ordenarPorColumna(disponibles, ordenModal, {
                        compra: (l) => l.proforma.codigo,
                        proveedor: (l) => l.proveedor?.nombre ?? l.proforma.proveedor?.nombre ?? "",
                        variante: (l) => l.variante,
                        cantidad: (l) => l.disponible,
                      }).map((l) => (
                        <tr key={l.id} style={hayVariosAlmacenes && !compatible(l, almacenId) ? { opacity: 0.55 } : undefined}>
                          <td>{l.proforma.codigo}</td>
                          {hayVariosAlmacenes && <td className="cell-muted">{nombreAlmacen(l.proforma.almacenId)}</td>}
                          <td className="cell-muted">{l.proveedor?.nombre ?? l.proforma.proveedor?.nombre ?? "—"}</td>
                          <td>{l.variante.product.brand?.name ? <span className="envios-marca">{l.variante.product.brand.name}</span> : <span className="cell-muted">—</span>}</td>
                          <td className="cell-primary">{nombreVariante(l.variante)}</td>
                          <td className="num">{l.disponible}</td>
                          <td className="num">
                            <input
                              className="field"
                              type="number"
                              min={0}
                              max={l.disponible}
                              value={cantidades[l.id] ?? 0}
                              aria-label={`Unidades de ${l.variante.product.name} a enviar`}
                              onChange={(e) => {
                                const n = Math.max(0, Math.min(l.disponible, parseInt(e.target.value, 10) || 0));
                                setCantidades((prev) => ({ ...prev, [l.id]: n }));
                                // El envío va al almacén destino de las compras que lleva; lo elegido de otros almacenes se descarta.
                                if (n > 0 && l.proforma.almacenId && l.proforma.almacenId !== almacenId) {
                                  const destino = l.proforma.almacenId;
                                  setAlmacenId(destino);
                                  setCantidades((prev) => ({
                                    ...Object.fromEntries(Object.entries(prev).filter(([lid]) => { const o = disponibles?.find((d) => d.id === lid); return !o || compatible(o, destino); })),
                                    [l.id]: n,
                                  }));
                                }
                              }}
                              style={{ width: 80, textAlign: "center" }}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {disponibles && disponibles.length > 0 && (
                <div style={{ marginTop: 8, display: "flex", gap: 14, alignItems: "center" }}>
                  <button type="button" className="link-button" onClick={() => {
                    // Con compras de varios almacenes, "todo" es lo del almacén elegido (si no hay uno, el de la primera compra).
                    const destino = hayVariosAlmacenes ? almacenId : "";
                    setCantidades(Object.fromEntries(disponibles.filter((l) => !destino || compatible(l, destino)).map((l) => [l.id, l.disponible])));
                  }}>
                    {hayVariosAlmacenes ? `Enviar todo lo recogido para ${nombreAlmacen(almacenId)}` : "Enviar todo lo recogido"}
                  </button>
                  <span className="cell-muted" style={{ fontSize: 12.5 }}>{elegidas} unidades elegidas</span>
                </div>
              )}
            </div>
            {formError && <p className="error-text">{formError}</p>}
            <div className="form-actions">
              <button type="button" className="link-button" onClick={() => setModalOpen(false)}>
                Cancelar
              </button>
              <button type="submit" className="button" disabled={submitting}>
                {submitting ? "Creando..." : "Crear envío"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}

export default function EnviosPage() {
  return (
    <Suspense fallback={<div className="card"><p>Cargando...</p></div>}>
      <EnviosContenido />
    </Suspense>
  );
}
