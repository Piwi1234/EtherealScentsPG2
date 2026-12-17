"use client";

import { Fragment, Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ApiError, deleteProforma, downloadProformaPdf, getBrands, getCategories, getEmpresas, getProducts, getProveedores, getRegistros } from "../../../lib/api";
import type { Brand, Category, Empresa, EstadoPedido, Product, Proveedor, RegistroLinea, RegistroResumen, TipoProforma } from "../../../lib/types";
import { NuevaProformaBoton } from "../../../components/proformas/NuevaProformaBoton";
import { getAuthUser } from "../../../lib/auth";
import { EstadoBadge } from "../../../components/proformas/EstadoBadge";
import { formatAtributosVisibles } from "../../../components/proformas/AtributosVisibles";
import { DateRangeDropdown, type DateSelection } from "../../../components/DateRangeDropdown";
import { ProductoSearchSelect } from "../../../components/proformas/ProductoSearchSelect";
import { ClienteBuscador } from "../../../components/proformas/ClienteBuscador";
import { ProveedorSelector } from "../../../components/proformas/selectors";

type TabRegistros = TipoProforma | "SIN_CONCRETAR";

const ETIQUETA_ESTADO = { "": "", BORRADOR: "Borradores", APROBADA: "Aprobadas", COMPLETADA: "Completadas", ANULADA: "Anuladas" } as const;

/** Días enteros desde una fecha ISO hasta hoy. */
function diasDesde(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000));
}

/** Contexto de una proforma sin concretar: borrador → quién la creó y hace cuánto; anulada → quién y por qué. */
function detalleSinConcretar(proforma: RegistroLinea["proforma"]): string {
  if (proforma.estado === "ANULADA") {
    const anulacion = proforma.historial[0];
    const quien = anulacion?.usuario.nombre ?? "—";
    return `Anulada por ${quien}${anulacion?.nota ? ` — "${anulacion.nota}"` : ""}`;
  }
  const dias = diasDesde(proforma.createdAt);
  return `Creada por ${proforma.creadoPor.nombre} · hace ${dias} ${dias === 1 ? "día" : "días"}`;
}

// Proformas por página: cada una se puede desplegar y muestra todos sus productos.
const PAGE_SIZE = 10;
const TODO_EL_TIEMPO: DateSelection = { label: "Todo el tiempo" };

function formatDate(value: string): string {
  return new Date(value).toLocaleDateString("es-VE", { year: "numeric", month: "short", day: "numeric" });
}

function money(value: number | null, prefix = "Bs"): string {
  return value === null ? "—" : `${prefix} ${value.toFixed(2)}`;
}

type RegistrosData = {
  items: RegistroLinea[];
  total: number;
  page: number;
  pageSize: number;
  resumen: RegistroResumen;
  /** Orden de las proformas de la página y las que todavía no tienen productos (borradores vacíos). */
  ordenProformas?: string[];
  proformasVacias?: RegistroLinea["proforma"][];
};

/** Precio/costo unitario en Bs de una línea. En compras se convierte con el tipo de cambio de su proforma (null si no tiene). */
function unitarioBs(linea: RegistroLinea, tipo: TipoProforma): number | null {
  if (tipo === "VENTA") return Number(linea.precioUnitario ?? 0) * (linea.presentacionVenta?.cantidadMl ?? 1);
  const tc = linea.proforma.tipoCambioProf ? Number(linea.proforma.tipoCambioProf) : null;
  if (!tc) return null;
  const usd = Number(linea.precioCompra ?? 0) + Number(linea.costoEnvio ?? 0) + Number(linea.costoSeguridad ?? 0) + Number(linea.costoLogistica ?? 0);
  return usd * tc;
}

function subtotalBs(linea: RegistroLinea, tipo: TipoProforma): number | null {
  if (tipo === "VENTA") return Number(linea.subtotal);
  const tc = linea.proforma.tipoCambioProf ? Number(linea.proforma.tipoCambioProf) : null;
  return tc ? Number(linea.subtotal) * tc : null;
}

/** Suma de subtotales en Bs; null si alguno no se pudo convertir. */
function sumaBs(valores: (number | null)[]): number | null {
  return valores.some((v) => v === null) ? null : valores.reduce<number>((acc, v) => acc + (v ?? 0), 0);
}

type EntregaFiltro = "" | "LISTA" | "ESPERANDO";

// Al abrir una proforma desde Registros se guarda el estado de cada pestaña (filtros, página, proformas abiertas) para
// restaurarlo cuando se vuelve: "Volver" o el botón atrás del navegador.
const FLAG_RESTAURAR = "registros:restaurar";
const claveEstado = (tab: string) => `registros:estado:${tab}`;

type EstadoGuardado = {
  tipoElegido?: TipoProforma;
  dateSelection?: DateSelection;
  categoryId?: string;
  brandId?: string;
  productId?: string;
  clienteId?: string;
  clienteNombre?: string;
  proveedorId?: string;
  codigo?: string;
  search?: string;
  estado?: "" | "BORRADOR" | "APROBADA" | "COMPLETADA" | "ANULADA";
  entrega?: EntregaFiltro;
  pageNum?: number;
  abiertas?: string[];
};

function leerEstado(tab: string, restaurar: boolean): EstadoGuardado | null {
  if (!restaurar) return null;
  try {
    const raw = sessionStorage.getItem(claveEstado(tab));
    return raw ? (JSON.parse(raw) as EstadoGuardado) : null;
  } catch {
    return null;
  }
}

const ESTADO_PRODUCTO: Record<NonNullable<RegistroLinea["estadoLinea"]>["estado"], { label: string; clase: string }> = {
  SALIO: { label: "Salió de stock", clase: "badge badge-success" },
  EN_STOCK: { label: "En stock", clase: "badge badge-lista" },
  RECIBIDO: { label: "Recibido", clase: "badge badge-success" },
  EN_TRANSITO: { label: "Enviado", clase: "badge badge-enviado" },
  RECOGIDO: { label: "Recogido", clase: "badge badge-recogido" },
  COMPRADO: { label: "Comprado", clase: "badge badge-comprado" },
  EN_PREPARACION: { label: "Compra en preparación", clase: "badge badge-muted" },
  SIN_COMPRA: { label: "Sin compra", clase: "badge badge-warn" },
};

/** Estado de un producto dentro de su proforma, para saber cuál falta sin abrirla. */
function EstadoProducto({ linea, tipo }: { linea: RegistroLinea; tipo: TipoProforma }) {
  const e = linea.estadoLinea;
  if (!e) return <span className="cell-muted">—</span>;
  const info = ESTADO_PRODUCTO[e.estado];
  // Detalle de avance: en una venta, cuántas unidades ya están listas; en una compra, cuántas ya llegaron.
  const completo = e.estado === "SALIO" || e.estado === "EN_STOCK" || e.estado === "RECIBIDO";
  const detalle = completo ? null : tipo === "VENTA" ? `${e.listas} de ${e.cantidad} listas` : `${e.listas} de ${e.cantidad} recibidas`;
  return (
    <>
      <span className={info.clase}>{info.label}</span>
      {detalle && e.listas > 0 && <div className="cell-muted" style={{ fontSize: 11.5 }}>{detalle}</div>}
    </>
  );
}

/**
 * Entrega de una venta aprobada: "Lista para completar" si todo está reservado en stock; si no, el estado de lo que falta
 * según su compra (Falta comprar, En preparación, Comprado, Recogido o Enviado) con las unidades pendientes, para que un
 * faltante ya comprado o en camino no parezca "sin comprar".
 */
function EntregaResumen({ entrega }: { entrega: NonNullable<RegistroLinea["proforma"]["entrega"]> }) {
  const pendientes = entrega.faltante + entrega.transito;
  if (pendientes === 0 || !entrega.estado) {
    return <span className="badge badge-lista entrega-badge" title="Todo está reservado en stock físico: se puede completar.">Lista para completar</span>;
  }
  const info: Record<EstadoPedido, { label: string; clase: string; ayuda: string }> = {
    SIN_COMPRA: { label: "Falta comprar", clase: "badge badge-warn", ayuda: "Hay productos sin stock y todavía sin compra." },
    EN_PREPARACION: { label: "Compra en preparación", clase: "badge badge-muted", ayuda: "La compra que los cubre todavía es un borrador." },
    COMPRADO: { label: "Comprado", clase: "badge badge-comprado", ayuda: "Ya se compró lo que falta; todavía no se recogió." },
    RECOGIDO: { label: "Recogido", clase: "badge badge-recogido", ayuda: "Ya se recogió lo que falta; todavía no se envió." },
    EN_TRANSITO: { label: "Enviado", clase: "badge badge-enviado", ayuda: "Lo que falta ya viaja en un envío." },
  };
  const e = info[entrega.estado];
  return (
    <span className={`${e.clase} entrega-badge`} title={e.ayuda}>
      {e.label} · {pendientes}
    </span>
  );
}

/** Avance de una compra aprobada: Comprado, Recogido, Enviado o Recibido, con cuántas unidades van. */
function AvanceCompra({ avance }: { avance: NonNullable<RegistroLinea["proforma"]["avance"]> }) {
  const { cantidad, recogido, enviado, recibido } = avance;
  if (recibido >= cantidad) return <span className="badge badge-success">Recibido</span>;
  if (recibido > 0) return <span className="badge badge-info">Recibido · {recibido} de {cantidad}</span>;
  if (enviado > 0) return <span className="badge badge-enviado">Enviado · {enviado} de {cantidad}</span>;
  if (recogido > 0) return <span className="badge badge-recogido">Recogido · {recogido} de {cantidad}</span>;
  return <span className="badge badge-comprado">Comprado</span>;
}

function atributosLabel(variante: RegistroLinea["variante"]): string | null {
  const opciones = variante.options.map((o) => `${o.optionValue.attribute.name}: ${o.optionValue.value}`);
  const heredados = formatAtributosVisibles(variante.product.attributeValues, variante.product.variantOptionValues);
  const partes = [...opciones, ...(heredados ? [heredados] : [])];
  return partes.length > 0 ? partes.join(", ") : null;
}

/**
 * Dos pestañas (Ventas por defecto / Compras) dentro de la misma página. Cada pestaña es su propio
 * panel con sus filtros (fecha, categoría, marca, producto, código y cliente/proveedor): al cambiar
 * de pestaña no se pierde lo que se había filtrado en la otra. Un panel recién carga datos la
 * primera vez que se abre.
 */
/** "Tamaño: 100 ML, Concentracion: Eau de Parfum" → "100 ML · Eau de Parfum" (el nombre del atributo queda en el tooltip). */
function atributosCompactos(label: string | null): string {
  if (!label) return "—";
  return label
    .split(", ")
    .map((parte) => (parte.includes(": ") ? parte.split(": ").slice(1).join(": ") : parte))
    .join(" · ");
}

export default function RegistrosPage() {
  return (
    <Suspense fallback={<div className="card"><p className="cell-muted">Cargando...</p></div>}>
      <RegistrosContenido />
    </Suspense>
  );
}

const TABS_VALIDAS: TabRegistros[] = ["VENTA", "COMPRA", "SIN_CONCRETAR"];

function RegistrosContenido() {
  const params = useSearchParams();
  // Se restaura lo que había antes de abrir una proforma (la marca la pone el clic en el código); una visita nueva, o un
  // enlace con filtros del tablero, empieza limpia.
  const [restaurar] = useState(() => {
    try {
      return sessionStorage.getItem(FLAG_RESTAURAR) === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      sessionStorage.removeItem(FLAG_RESTAURAR);
    } catch {
      // sin sessionStorage: no hay nada que limpiar
    }
  }, []);
  const tabGuardada = (() => {
    if (!restaurar) return null;
    try {
      return TABS_VALIDAS.find((t) => t === sessionStorage.getItem("registros:tab")) ?? null;
    } catch {
      return null;
    }
  })();
  const tabInicial = tabGuardada ?? TABS_VALIDAS.find((t) => t === params.get("tab")) ?? "VENTA";
  const estadoInicial = (["BORRADOR", "APROBADA", "COMPLETADA", "ANULADA"] as const).find((e) => e === params.get("estado")) ?? "";
  const entregaInicial: EntregaFiltro = params.get("entrega") === "LISTA" ? "LISTA" : params.get("entrega") === "ESPERANDO" ? "ESPERANDO" : "";
  const [tab, setTab] = useState<TabRegistros>(tabInicial);
  const [visitadas, setVisitadas] = useState<TabRegistros[]>([tabInicial]);
  const [empresaId, setEmpresaId] = useState("");
  useEffect(() => {
    getEmpresas({ pageSize: 100 })
      .then((page) => {
        const activas = page.items.filter((e: Empresa) => e.activo);
        setEmpresaId((activas.find((e: Empresa) => e.tipo === "CASA_MATRIZ") ?? activas[0])?.id ?? "");
      })
      .catch(() => {});
  }, []);
  const [categories, setCategories] = useState<Category[]>([]);
  const [brands, setBrands] = useState<Brand[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    getCategories().then(setCategories).catch((e) => setError(e instanceof Error ? e.message : String(e)));
    getBrands().then(setBrands).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  function elegirTab(t: TabRegistros) {
    try {
      sessionStorage.setItem("registros:tab", t);
    } catch {
      // sin sessionStorage: "Volver" desde una proforma cae en Ventas
    }
    setTab(t);
    setVisitadas((v) => (v.includes(t) ? v : [...v, t]));
  }

  if (error) {
    return (
      <div className="card">
        <p className="error-text">{error}</p>
      </div>
    );
  }

  return (
    <div className="card">
      <div style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 16, flexWrap: "wrap" }}>
        <div className="seg" role="tablist">
          {(["VENTA", "COMPRA", "SIN_CONCRETAR"] as const).map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={tab === t}
              className={tab === t ? "on" : undefined}
              onClick={() => elegirTab(t)}
            >
              {t === "VENTA" ? "Ventas" : t === "COMPRA" ? "Compras" : "Sin concretar"}
            </button>
          ))}
        </div>
        <h1 style={{ margin: 0, fontSize: 20 }}>Registros</h1>
        <div style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap" }}>
          <NuevaProformaBoton tipo="VENTA" empresaId={empresaId} />
          <NuevaProformaBoton tipo="COMPRA" empresaId={empresaId} />
        </div>
      </div>

      {visitadas.map((t) => (
        <div key={t} hidden={tab !== t}>
          <RegistrosPanel tab={t} activo={tab === t} categories={categories} brands={brands} estadoInicial={t === tabInicial ? estadoInicial : ""} entregaInicial={t === tabInicial ? entregaInicial : ""} restaurar={restaurar} />
        </div>
      ))}
    </div>
  );
}

function RegistrosPanel({
  tab,
  activo,
  categories,
  brands,
  estadoInicial,
  entregaInicial,
  restaurar,
}: {
  tab: TabRegistros;
  activo: boolean;
  categories: Category[];
  brands: Brand[];
  estadoInicial: "" | "BORRADOR" | "APROBADA" | "COMPLETADA" | "ANULADA";
  entregaInicial: EntregaFiltro;
  restaurar: boolean;
}) {
  const [guardado] = useState(() => leerEstado(tab, restaurar));
  // "Sin concretar" lista borradores y anuladas (lo que no pasó a ser real); ahí el tipo se elige adentro.
  const sinConcretar = tab === "SIN_CONCRETAR";
  const [tipoElegido, setTipoElegido] = useState<TipoProforma>(guardado?.tipoElegido ?? "VENTA");
  const tipo: TipoProforma = sinConcretar ? tipoElegido : tab;
  const [dateSelection, setDateSelection] = useState<DateSelection>(guardado?.dateSelection ?? TODO_EL_TIEMPO);
  const [products, setProducts] = useState<Product[]>([]);
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [categoryId, setCategoryId] = useState(guardado?.categoryId ?? "");
  const [brandId, setBrandId] = useState(guardado?.brandId ?? "");
  const [productId, setProductId] = useState(guardado?.productId ?? "");
  const [clienteId, setClienteId] = useState(guardado?.clienteId ?? "");
  const [proveedorId, setProveedorId] = useState(guardado?.proveedorId ?? "");
  const [codigoInput, setCodigoInput] = useState(guardado?.codigo ?? "");
  const [codigo, setCodigo] = useState(guardado?.codigo ?? "");
  const [searchInput, setSearchInput] = useState(guardado?.search ?? "");
  const [search, setSearch] = useState(guardado?.search ?? "");
  const [pageNum, setPageNum] = useState(guardado?.pageNum ?? 1);
  const [estado, setEstado] = useState<"" | "BORRADOR" | "APROBADA" | "COMPLETADA" | "ANULADA">(guardado?.estado ?? estadoInicial);
  const [entrega, setEntrega] = useState<EntregaFiltro>(guardado?.entrega ?? entregaInicial);
  // Nombres para los chips de filtros activos, y claves para reiniciar los controles que guardan su propio estado.
  const [clienteNombre, setClienteNombre] = useState(guardado?.clienteNombre ?? "");
  const [clienteKey, setClienteKey] = useState(0);
  const [dateKey, setDateKey] = useState(0);
  // Proformas abiertas (por id): por defecto todas plegadas, se abren con un clic en su encabezado.
  const [abiertas, setAbiertas] = useState<Set<string>>(new Set(guardado?.abiertas ?? []));

  const [data, setData] = useState<RegistrosData | null>(null);
  const [loading, setLoading] = useState(false);
  const [descargandoId, setDescargandoId] = useState<string | null>(null);
  const [error, setError] = useState("");
  // Se incrementa al eliminar un borrador vacío para volver a pedir la lista.
  const [recarga, setRecarga] = useState(0);
  // Eliminar una nota anulada (solo ADMIN).
  const [esAdmin, setEsAdmin] = useState(false);
  useEffect(() => {
    setEsAdmin(getAuthUser()?.rol === "ADMIN");
  }, []);

  const parentCategories = categories.filter((c) => c.parentId === null);
  const subCategoryIds = categories.filter((c) => c.parentId === categoryId).map((c) => c.id);
  const marcasDisponibles = brands.filter((b) => b.categories.some((bc) => subCategoryIds.includes(bc.categoryId)));

  useEffect(() => {
    if (tipo !== "COMPRA") return;
    getProveedores({ activo: "true", pageSize: 500 })
      .then((page) => setProveedores(page.items))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [tipo]);

  useEffect(() => {
    if (!categoryId) {
      setProducts([]);
      return;
    }
    getProducts({ categoryId, brandId: brandId || undefined, pageSize: 200 })
      .then((page) => setProducts(page.items))
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [categoryId, brandId]);

  // Búsqueda con debounce: espera a que el usuario deje de tipear antes de disparar el pedido.
  useEffect(() => {
    if (codigoInput.trim() === codigo) return;
    const timeout = setTimeout(() => {
      setCodigo(codigoInput.trim());
      setPageNum(1);
    }, 300);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [codigoInput]);

  useEffect(() => {
    if (searchInput.trim() === search) return;
    const timeout = setTimeout(() => {
      setSearch(searchInput.trim());
      setPageNum(1);
    }, 300);
    return () => clearTimeout(timeout);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  useEffect(() => {
    if (!activo) return;
    setLoading(true);
    getRegistros({
      tipo,
      estado: estado || undefined,
      sinConcretar: sinConcretar || undefined,
      porProforma: true,
      entrega: tipo === "VENTA" && !sinConcretar ? entrega || undefined : undefined,
      codigo: codigo || undefined,
      search: search || undefined,
      fechaDesde: dateSelection.fechaDesde,
      fechaHasta: dateSelection.fechaHasta,
      categoryId: categoryId || undefined,
      brandId: brandId || undefined,
      productId: productId || undefined,
      clienteId: tipo === "VENTA" ? clienteId || undefined : undefined,
      proveedorId: tipo === "COMPRA" ? proveedorId || undefined : undefined,
      page: pageNum,
      limit: PAGE_SIZE,
    })
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [recarga, activo, tipo, sinConcretar, estado, entrega, codigo, search, dateSelection, categoryId, brandId, productId, clienteId, proveedorId, pageNum]);

  useEffect(() => {
    const estadoActual: EstadoGuardado = {
      tipoElegido,
      dateSelection,
      categoryId,
      brandId,
      productId,
      clienteId,
      clienteNombre,
      proveedorId,
      codigo,
      search,
      estado,
      entrega,
      pageNum,
      abiertas: Array.from(abiertas),
    };
    try {
      sessionStorage.setItem(claveEstado(tab), JSON.stringify(estadoActual));
    } catch {
      // sin sessionStorage: no se recuerda el estado
    }
  }, [tab, tipoElegido, dateSelection, categoryId, brandId, productId, clienteId, clienteNombre, proveedorId, codigo, search, estado, entrega, pageNum, abiertas]);

  function handleCategoryChange(value: string) {
    setCategoryId(value);
    setBrandId("");
    setProductId("");
    setPageNum(1);
  }

  function handleBrandChange(value: string) {
    setBrandId(value);
    setProductId("");
    setPageNum(1);
  }

  function handleProductChange(value: string) {
    setProductId(value);
    setPageNum(1);
  }

  function handleDateApply(selection: DateSelection) {
    setDateSelection(selection);
    setPageNum(1);
  }

  const totalPages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;

  // Líneas de la página agrupadas por proforma (el backend las entrega contiguas).
  let grupos: { proforma: RegistroLinea["proforma"]; lineas: RegistroLinea[] }[] = [];
  for (const linea of data?.items ?? []) {
    const ultimo = grupos[grupos.length - 1];
    if (ultimo && ultimo.proforma.id === linea.proforma.id) ultimo.lineas.push(linea);
    else grupos.push({ proforma: linea.proforma, lineas: [linea] });
  }
  // Las proformas sin productos (borradores vacíos) también se listan, en su lugar según el orden de la página.
  if (data?.ordenProformas && data.proformasVacias && data.proformasVacias.length > 0) {
    const porId = new Map(grupos.map((g) => [g.proforma.id, g]));
    for (const v of data.proformasVacias) porId.set(v.id, { proforma: v, lineas: [] });
    grupos = data.ordenProformas.map((id) => porId.get(id)).filter((g): g is (typeof grupos)[number] => Boolean(g));
  }

  async function descargarPdf(id: string, codigo: string) {
    setDescargandoId(id);
    try {
      await downloadProformaPdf(id, codigo);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setDescargandoId(null);
    }
  }

  function elegirEstado(valor: "" | "BORRADOR" | "APROBADA" | "COMPLETADA" | "ANULADA") {
    setEstado(valor);
    setPageNum(1);
  }

  function alternarGrupo(id: string) {
    setAbiertas((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const todasAbiertas = grupos.length > 0 && grupos.every((g) => abiertas.has(g.proforma.id));

  function quitarCategoria() {
    handleCategoryChange("");
  }

  function limpiarTodo() {
    setSearchInput("");
    setCodigoInput("");
    setEstado("");
    setEntrega("");
    setDateSelection(TODO_EL_TIEMPO);
    setDateKey((k) => k + 1);
    setCategoryId("");
    setBrandId("");
    setProductId("");
    setClienteId("");
    setClienteNombre("");
    setClienteKey((k) => k + 1);
    setProveedorId("");
    setPageNum(1);
  }

  // Un chip por cada filtro activo, con su botón para quitarlo.
  const chips: { key: string; label: string; quitar: () => void }[] = [];
  if (search) chips.push({ key: "search", label: `Búsqueda: ${search}`, quitar: () => setSearchInput("") });
  if (estado) chips.push({ key: "estado", label: ETIQUETA_ESTADO[estado], quitar: () => elegirEstado("") });
  if (entrega) chips.push({ key: "entrega", label: entrega === "LISTA" ? "Lista para completar" : "Esperando mercadería", quitar: () => { setEntrega(""); setPageNum(1); } });
  if (codigo) chips.push({ key: "codigo", label: `Código: ${codigo}`, quitar: () => setCodigoInput("") });
  if (dateSelection.fechaDesde || dateSelection.fechaHasta) {
    chips.push({
      key: "fecha",
      label: dateSelection.label,
      quitar: () => {
        handleDateApply(TODO_EL_TIEMPO);
        setDateKey((k) => k + 1);
      },
    });
  }
  if (clienteId) {
    chips.push({
      key: "cliente",
      label: `Cliente: ${clienteNombre || "…"}`,
      quitar: () => {
        setClienteId("");
        setClienteNombre("");
        setClienteKey((k) => k + 1);
        setPageNum(1);
      },
    });
  }
  if (proveedorId) {
    chips.push({
      key: "proveedor",
      label: `Proveedor: ${proveedores.find((p) => p.id === proveedorId)?.nombre ?? "…"}`,
      quitar: () => {
        setProveedorId("");
        setPageNum(1);
      },
    });
  }
  if (categoryId) {
    chips.push({ key: "categoria", label: `Categoría: ${categories.find((c) => c.id === categoryId)?.name ?? "…"}`, quitar: quitarCategoria });
  }
  if (brandId) {
    chips.push({ key: "marca", label: `Marca: ${brands.find((b) => b.id === brandId)?.name ?? "…"}`, quitar: () => handleBrandChange("") });
  }
  if (productId) {
    chips.push({ key: "producto", label: `Producto: ${products.find((p) => p.id === productId)?.name ?? "…"}`, quitar: () => handleProductChange("") });
  }

  if (error) return <p className="error-text">{error}</p>;

  return (
    <>
      <div className="filters-bar">
        {sinConcretar && (
          <div className="filter-field">
            <label className="filter-label">Tipo</label>
            <div className="seg" role="group" aria-label="Tipo de proforma">
              {(
                [
                  ["VENTA", "Ventas"],
                  ["COMPRA", "Compras"],
                ] as const
              ).map(([valor, etiqueta]) => (
                <button
                  key={valor}
                  type="button"
                  className={tipoElegido === valor ? "on" : undefined}
                  onClick={() => {
                    setTipoElegido(valor);
                    setPageNum(1);
                  }}
                >
                  {etiqueta}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="filter-field">
          <label className="filter-label">Estado</label>
          <div className="seg" role="group" aria-label="Estado de la proforma">
            {(
              (sinConcretar
                ? [
                    ["", "Todas"],
                    ["BORRADOR", "Borradores"],
                    ["ANULADA", "Anuladas"],
                  ]
                : [
                    ["", "Todas"],
                    ["APROBADA", "Aprobadas"],
                    ["COMPLETADA", "Completadas"],
                  ]) as ["" | "BORRADOR" | "APROBADA" | "COMPLETADA" | "ANULADA", string][]
            ).map(([valor, etiqueta]) => (
              <button key={valor} type="button" className={estado === valor ? "on" : undefined} onClick={() => elegirEstado(valor)}>
                {etiqueta}
              </button>
            ))}
          </div>
        </div>

        {tipo === "VENTA" && !sinConcretar && (
          <div className="filter-field">
            <label className="filter-label">Entrega</label>
            <div className="seg" role="group" aria-label="Entrega de la venta">
              {(
                [
                  ["", "Todas"],
                  ["LISTA", "Lista para completar"],
                  ["ESPERANDO", "Esperando mercadería"],
                ] as [EntregaFiltro, string][]
              ).map(([valor, etiqueta]) => (
                <button
                  key={valor}
                  type="button"
                  className={entrega === valor ? "on" : undefined}
                  onClick={() => {
                    setEntrega(valor);
                    setPageNum(1);
                  }}
                >
                  {etiqueta}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="filter-field" style={{ minWidth: 220, flex: 1 }}>
          <label className="filter-label">Producto o marca</label>
          <input
            className="field"
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Nombre o marca"
          />
        </div>

        <div className="filter-field">
          <label className="filter-label">Código proforma</label>
          <input
            className="field"
            placeholder="Ej. 4HRNPZW"
            value={codigoInput}
            onChange={(e) => setCodigoInput(e.target.value)}
            style={{ width: 130 }}
          />
        </div>

        {tipo === "VENTA" ? (
          <div className="filter-field" style={{ minWidth: 200 }}>
            <label className="filter-label">Cliente</label>
            <ClienteBuscador
              key={clienteKey}
              value={clienteId}
              initialNombre={clienteNombre}
              onChange={(cliente) => {
                setClienteId(cliente?.id ?? "");
                setClienteNombre(cliente?.nombre ?? "");
                setPageNum(1);
              }}
            />
          </div>
        ) : (
          <div className="filter-field" style={{ minWidth: 200 }}>
            <label className="filter-label">Proveedor</label>
            <ProveedorSelector
              options={proveedores}
              value={proveedorId}
              placeholder="Todos"
              onChange={(id) => {
                setProveedorId(id);
                setPageNum(1);
              }}
            />
          </div>
        )}

        <DateRangeDropdown key={dateKey} onApply={handleDateApply} initialSelection={dateSelection} />

        <div className="filter-field">
          <label className="filter-label">Categoría</label>
          <select className="field" value={categoryId} onChange={(e) => handleCategoryChange(e.target.value)}>
            <option value="">Todas</option>
            {parentCategories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        {categoryId && (
          <div className="filter-field">
            <label className="filter-label">Marca</label>
            <select className="field" value={brandId} onChange={(e) => handleBrandChange(e.target.value)}>
              <option value="">Todas</option>
              {marcasDisponibles.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {categoryId && (
          <div className="filter-field">
            <label className="filter-label">Producto</label>
            <ProductoSearchSelect products={products} value={productId} onChange={handleProductChange} />
          </div>
        )}
      </div>

      {chips.length > 0 && (
        <div className="reg-chips">
          {chips.map((c) => (
            <span key={c.key} className="reg-chip">
              {c.label}
              <button type="button" aria-label={`Quitar ${c.label}`} onClick={c.quitar}>
                ×
              </button>
            </span>
          ))}
          <button type="button" className="link-button" onClick={limpiarTodo}>
            Limpiar todo
          </button>
        </div>
      )}

      {data && sinConcretar && (
        <div className="reg-kpis">
          <div className="dash-kpi">
            <span className="dash-kpi-label">En cotización (borradores)</span>
            <span className="dash-kpi-value">{money(data.resumen.porEstado.BORRADOR?.totalBs ?? 0)}</span>
            <span className="dash-kpi-note">{data.resumen.porEstado.BORRADOR?.proformas ?? 0} proformas sin aprobar</span>
          </div>
          <div className="dash-kpi">
            <span className="dash-kpi-label">{tipo === "VENTA" ? "Ventas anuladas" : "Compras anuladas"}</span>
            <span className="dash-kpi-value">{money(data.resumen.porEstado.ANULADA?.totalBs ?? 0)}</span>
            <span className="dash-kpi-note">{data.resumen.porEstado.ANULADA?.proformas ?? 0} proformas</span>
          </div>
          <div className="dash-kpi">
            <span className="dash-kpi-label">Piezas</span>
            <span className="dash-kpi-value">{data.resumen.piezas}</span>
          </div>
          <div className="dash-kpi">
            <span className="dash-kpi-label">Proformas</span>
            <span className="dash-kpi-value">{data.resumen.proformas}</span>
          </div>
        </div>
      )}

      {data && !sinConcretar && (
        <div className="reg-kpis">
          <div className="dash-kpi">
            <span className="dash-kpi-label">{tipo === "VENTA" ? "Total vendido" : "Total comprado"}</span>
            <span className="dash-kpi-value">{money(data.resumen.totalBs)}</span>
          </div>
          <div className="dash-kpi">
            <span className="dash-kpi-label">Piezas</span>
            <span className="dash-kpi-value">{data.resumen.piezas}</span>
          </div>
          <div className="dash-kpi">
            <span className="dash-kpi-label">Proformas</span>
            <span className="dash-kpi-value">{data.resumen.proformas}</span>
          </div>
          <div className="dash-kpi">
            <span className="dash-kpi-label">{tipo === "VENTA" ? "Ticket promedio" : "Compra promedio"}</span>
            <span className="dash-kpi-value">
              {data.resumen.proformas > 0 ? money(data.resumen.totalBs / data.resumen.proformas) : "—"}
            </span>
          </div>
        </div>
      )}

      {loading && <p className="cell-muted">Cargando...</p>}

      {!loading && data && grupos.length === 0 && <p>No hay registros para estos filtros.</p>}

      {!loading && data && grupos.length > 0 && (
        <>
          <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 6 }}>
            <button
              type="button"
              className="link-button"
              onClick={() => setAbiertas(todasAbiertas ? new Set() : new Set(grupos.map((g) => g.proforma.id)))}
            >
              {todasAbiertas ? "Contraer todo" : "Expandir todo"}
            </button>
          </div>
          <div className="reg-lista">
            <div className="table-scroll">
              <div className="envios-tabla reg-tabla">
                <div className={`envios-fila envios-fila--cab reg-fila--${tipo === "VENTA" ? "venta" : "compra"}`}>
                  <span className="envios-th">Nota</span>
                  <span className="envios-th">Estado</span>
                  <span className="envios-th">Unidades</span>
                  <span className="envios-th reg-num">Total Bs</span>
                  {tipo === "VENTA" && <span className="envios-th reg-num">Pagado Bs</span>}
                  {tipo === "VENTA" && <span className="envios-th reg-num">Saldo Bs</span>}
                </div>
                {grupos.map((g) => {
                  const subtotalGrupo = sumaBs(g.lineas.map((l) => subtotalBs(l, tipo)));
                  const abierta = abiertas.has(g.proforma.id);
                  const unidades = g.lineas.reduce((n, l) => n + (tipo === "VENTA" ? l.cantidad / (l.presentacionVenta?.cantidadMl ?? 1) : l.cantidad), 0);
                  const contexto = [
                    formatDate(g.proforma.fecha),
                    tipo === "VENTA" ? (g.proforma.cliente?.nombre ?? "Sin cliente") : null,
                    g.proforma.almacen?.nombre ?? null,
                    sinConcretar ? detalleSinConcretar(g.proforma) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ");
                  const abrirNota = () => {
                    try {
                      sessionStorage.setItem(FLAG_RESTAURAR, "1");
                    } catch {
                      // sin sessionStorage: al volver se empieza de cero
                    }
                  };
                  return (
                    <Fragment key={g.proforma.id}>
                      <div
                        className={`envios-fila envios-fila--envio reg-fila--${tipo === "VENTA" ? "venta" : "compra"}${abierta ? " abierto" : ""}`}
                        aria-expanded={abierta}
                        onClick={() => alternarGrupo(g.proforma.id)}
                      >
                        <div className="envios-celda-envio">
                          <span className="reg-chevron">{abierta ? "▾" : "▸"}</span>
                          <div>
                            <Link href={`/dashboard/proformas/${g.proforma.id}`} className="envios-codigo" title="Abrir la proforma" onClick={(e) => { e.stopPropagation(); abrirNota(); }}>
                              {g.proforma.codigo}
                            </Link>
                            <span className="envios-sub">{contexto}</span>
                          </div>
                        </div>
                        <div className="reg-estado">
                          <EstadoBadge estado={g.proforma.estado} />
                          {g.proforma.entrega && <EntregaResumen entrega={g.proforma.entrega} />}
                          {g.proforma.estado === "APROBADA" && g.proforma.avance && <AvanceCompra avance={g.proforma.avance} />}
                          {g.lineas.length === 0 && g.proforma.estado === "BORRADOR" && (
                            <button
                              type="button"
                              className="action-btn danger"
                              onClick={async (e) => {
                                e.stopPropagation();
                                if (!confirm(`¿Eliminar el borrador ${g.proforma.codigo}? No tiene productos.`)) return;
                                try {
                                  await deleteProforma(g.proforma.id);
                                  setRecarga((n) => n + 1);
                                } catch (err) {
                                  setError(err instanceof ApiError ? err.message : String(err));
                                }
                              }}
                            >
                              Eliminar
                            </button>
                          )}
                          {g.proforma.estado === "ANULADA" && esAdmin && (
                            <button
                              type="button"
                              className="action-btn danger"
                              title="Eliminar esta nota anulada (y todas sus líneas)"
                              onClick={async (e) => {
                                e.stopPropagation();
                                const lineas =
                                  g.lineas.length === 0
                                    ? "No tiene productos."
                                    : g.lineas.length === 1
                                      ? "Se eliminará también su línea de producto."
                                      : `Se eliminarán también sus ${g.lineas.length} líneas de productos.`;
                                if (!confirm(`¿Eliminar la nota anulada ${g.proforma.codigo}? ${lineas} Esta acción no se puede deshacer.`)) return;
                                try {
                                  await deleteProforma(g.proforma.id);
                                  setRecarga((n) => n + 1);
                                } catch (err) {
                                  setError(err instanceof ApiError ? err.message : String(err));
                                }
                              }}
                            >
                              Eliminar
                            </button>
                          )}
                        </div>
                        <div>
                          {g.lineas.length === 0 ? (
                            <span className="badge badge-muted">Sin productos</span>
                          ) : (
                            <span>
                              <b>{unidades}</b> unidad{unidades === 1 ? "" : "es"}
                            </span>
                          )}
                        </div>
                        <span className="reg-num">{money(subtotalGrupo)}</span>
                        {tipo === "VENTA" && <span className="reg-num">{g.proforma.pagado !== undefined && g.proforma.estado !== "BORRADOR" ? money(g.proforma.pagado) : "—"}</span>}
                        {tipo === "VENTA" && (
                          <span className="reg-num">
                            {g.proforma.total !== undefined && g.proforma.pagado !== undefined && g.proforma.estado !== "BORRADOR"
                              ? money(Math.max(0, Math.round((g.proforma.total - g.proforma.pagado) * 100) / 100))
                              : "—"}
                          </span>
                        )}
                      </div>
                      {abierta && g.lineas.length > 0 && (
                        <div className="envios-detalle">
                          <div className="envios-detalle-caja">
                            <div className="table-scroll">
                              <table className="table table-minimal table-compact">
                                <thead>
                                  <tr>
                                    <th>Marca</th>
                                    <th style={{ minWidth: 200 }}>Producto</th>
                                    <th>Atributos</th>
                                    <th className="num">Cant.</th>
                                    <th>Estado del producto</th>
                                    <th className="num">{tipo === "COMPRA" ? "Costo unitario Bs" : "Precio unitario Bs"}</th>
                                    <th className="num">Subtotal Bs</th>
                                    {tipo === "COMPRA" && <th>Proveedor</th>}
                                    {tipo === "COMPRA" && <th>País de origen</th>}
                                  </tr>
                                </thead>
                                <tbody>
                                  {g.lineas.map((linea) => {
                                    const etiqueta = atributosLabel(linea.variante);
                                    return (
                                      <tr key={linea.id}>
                                        <td>{linea.variante.product.brand?.name ? <span className="envios-marca">{linea.variante.product.brand.name}</span> : <span className="cell-muted">—</span>}</td>
                                        <td className="cell-primary">{linea.variante.product.name}</td>
                                        <td className="cell-muted" title={etiqueta ?? undefined}>
                                          {atributosCompactos(etiqueta)}
                                        </td>
                                        <td className="num">{tipo === "VENTA" ? linea.cantidad / (linea.presentacionVenta?.cantidadMl ?? 1) : linea.cantidad}</td>
                                        <td>
                                          <EstadoProducto linea={linea} tipo={tipo} />
                                        </td>
                                        <td className="num cell-muted">{money(unitarioBs(linea, tipo))}</td>
                                        <td className="num">{money(subtotalBs(linea, tipo))}</td>
                                        {tipo === "COMPRA" && <td className="cell-muted">{linea.proveedor?.nombre ?? "—"}</td>}
                                        {tipo === "COMPRA" && <td>{linea.proveedor?.paisProcedencia?.nombre ?? "—"}</td>}
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                            <div className="envios-detalle-pie">
                              <span className="cell-muted" style={{ fontSize: 12.5 }}>
                                {unidades} unidad{unidades === 1 ? "" : "es"} · Subtotal <b>{money(subtotalGrupo)}</b>
                              </span>
                              <span className="envios-detalle-botones">
                                <button type="button" className="action-btn" disabled={descargandoId === g.proforma.id} onClick={() => descargarPdf(g.proforma.id, g.proforma.codigo)}>
                                  {descargandoId === g.proforma.id ? "Generando..." : "Descargar PDF"}
                                </button>
                                <Link href={`/dashboard/proformas/${g.proforma.id}`} className="action-btn" onClick={abrirNota}>
                                  Abrir nota →
                                </Link>
                              </span>
                            </div>
                          </div>
                        </div>
                      )}
                    </Fragment>
                  );
                })}
                <div className={`envios-fila reg-fila--${tipo === "VENTA" ? "venta" : "compra"} reg-total2`}>
                  <span>Total de esta página</span>
                  <span />
                  <span>
                    <b>{grupos.length}</b> nota{grupos.length === 1 ? "" : "s"} · {data.items.reduce((n, l) => n + (tipo === "VENTA" ? l.cantidad / (l.presentacionVenta?.cantidadMl ?? 1) : l.cantidad), 0)} unidades
                  </span>
                  <span className="reg-num">{money(sumaBs(data.items.map((l) => subtotalBs(l, tipo))))}</span>
                  {tipo === "VENTA" && <span />}
                  {tipo === "VENTA" && <span />}
                </div>
              </div>
            </div>
          </div>
          {totalPages > 1 && (
            <div className="pagination">
              <button
                type="button"
                className={`pagination-btn${pageNum <= 1 ? " disabled" : ""}`}
                disabled={pageNum <= 1}
                onClick={() => setPageNum((p) => p - 1)}
              >
                ← Anterior
              </button>
              <span className="pagination-info">
                Página {pageNum} de {totalPages}
              </span>
              <button
                type="button"
                className={`pagination-btn${pageNum >= totalPages ? " disabled" : ""}`}
                disabled={pageNum >= totalPages}
                onClick={() => setPageNum((p) => p + 1)}
              >
                Siguiente →
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}
