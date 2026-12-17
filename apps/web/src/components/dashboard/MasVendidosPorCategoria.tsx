"use client";

import { useEffect, useMemo, useState } from "react";
import { apiGet } from "../../lib/api";
import type { DashMasVendidosCategoria } from "../../lib/types";
import { SelectorMes, etiquetaMes } from "./SelectorMes";

type Orden = "unidades" | "monto";
const TOP = 100;

function bs(value: number): string {
  return `Bs ${value.toLocaleString("es-BO", { maximumFractionDigits: 0 })}`;
}

function mesActual(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Productos más vendidos de una categoría, ordenados por unidades o por monto, con su peso sobre la categoría. */
function Lista({ categoria, orden }: { categoria: DashMasVendidosCategoria | undefined; orden: Orden }) {
  const filas = useMemo(() => {
    if (!categoria) return [];
    const clave = (p: DashMasVendidosCategoria["productos"][number]) => (orden === "unidades" ? p.unidades : p.total);
    return [...categoria.productos].sort((a, b) => clave(b) - clave(a)).slice(0, TOP);
  }, [categoria, orden]);
  if (!categoria || filas.length === 0) return <div className="dx-lista"><p className="dash-empty">Sin ventas en este período.</p></div>;
  const valor = (p: (typeof filas)[number]) => (orden === "unidades" ? p.unidades : p.total);
  const totalCategoria = orden === "unidades" ? categoria.unidades : categoria.total;
  const max = Math.max(1, ...filas.map(valor));
  return (
    <div className="dx-lista">
      {filas.map((p, i) => (
        <div className="dx-fila" key={p.productoId}>
          <span className={`dx-rank${i < 3 ? " top" : ""}`}>{i + 1}</span>
          <span className="dx-prod">
            {p.marca && <small>{p.marca}</small>}
            <span title={p.producto}>{p.producto}</span>
          </span>
          <div className="dx-track">
            <div style={{ width: `${Math.max(3, (valor(p) / max) * 100)}%` }} />
          </div>
          <b className="dx-num">{p.unidades} u.</b>
          <span className="dx-sub">{bs(p.total)}</span>
          <span className="dx-pct">{totalCategoria > 0 ? Math.round((valor(p) / totalCategoria) * 100) : 0}%</span>
        </div>
      ))}
    </div>
  );
}

export function MasVendidosPorCategoria({ className }: { className?: string }) {
  const [orden, setOrden] = useState<Orden>("unidades");
  const [mes, setMes] = useState(mesActual());
  const [categoriaId, setCategoriaId] = useState("");
  const [todo, setTodo] = useState<DashMasVendidosCategoria[] | null>(null);
  const [delMes, setDelMes] = useState<DashMasVendidosCategoria[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    apiGet<DashMasVendidosCategoria[]>("/dashboard/mas-vendidos").then(setTodo).catch(() => setError(true));
  }, []);

  useEffect(() => {
    setDelMes(null);
    let vigente = true;
    apiGet<DashMasVendidosCategoria[]>(`/dashboard/mas-vendidos?month=${mes}`)
      .then((r) => vigente && setDelMes(r))
      .catch(() => vigente && setError(true));
    return () => {
      vigente = false;
    };
  }, [mes]);

  // Las categorías que se ofrecen son las que vendieron algo alguna vez (el mes siempre es un subconjunto).
  const categorias = todo ?? [];
  const elegida = categorias.find((c) => c.categoriaId === categoriaId) ?? categorias[0];
  const delMesElegida = delMes?.find((c) => c.categoriaId === elegida?.categoriaId);

  return (
    <div className={`card dx ${className ?? ""}`}>
      <div className="dx-cab">
        <div>
          <p className="dash-widget-title">Productos más vendidos por categoría</p>
          <p className="dash-widget-note">
            Ventas aprobadas o completadas, con su peso sobre la categoría. No incluye decants. Los {TOP} primeros, de todo el tiempo y del mes elegido; deslizá la lista para ver más.
          </p>
        </div>
        <div className="dx-grupo" role="group" aria-label="Ordenar por">
          <button type="button" className={`dx-pill${orden === "unidades" ? " on" : ""}`} onClick={() => setOrden("unidades")}>
            Por unidades
          </button>
          <button type="button" className={`dx-pill${orden === "monto" ? " on" : ""}`} onClick={() => setOrden("monto")}>
            Por monto
          </button>
        </div>
      </div>
      {error && <p className="error-text">No se pudieron cargar los datos. Recargá la página para reintentar.</p>}
      {!todo && !error && <p className="dash-empty">Cargando...</p>}
      {todo && categorias.length === 0 && <p className="dash-empty">Todavía no hay ventas.</p>}
      {todo && elegida && (
        <>
          <div className="dx-chips">
            {categorias.map((c) => (
              <button key={c.categoriaId} type="button" className={`dx-pill${c.categoriaId === elegida.categoriaId ? " on" : ""}`} onClick={() => setCategoriaId(c.categoriaId)}>
                {c.categoria}
              </button>
            ))}
            <span className="dx-resumen">
              {elegida.categoria}: <b>{elegida.unidades} u.</b> vendidas en total · <b>{delMesElegida?.unidades ?? 0} u.</b> en {etiquetaMes(mes).toLowerCase()}
            </span>
          </div>
          <div className="dx-dos">
            <div className="dx-caja">
              <div className="dx-caja-cab">
                <b>Todo el tiempo</b>
                <span className="dx-etq">
                  Top {Math.min(TOP, elegida.productos.length)} · {orden === "unidades" ? `${elegida.unidades} u.` : bs(elegida.total)} en total
                </span>
              </div>
              <Lista categoria={elegida} orden={orden} />
            </div>
            <div className="dx-caja">
              <div className="dx-caja-cab">
                <b>Mensual</b>
                <SelectorMes month={mes} maxMonth={mesActual()} onMonthChange={setMes} />
              </div>
              {delMes ? <Lista categoria={delMesElegida} orden={orden} /> : <div className="dx-lista"><p className="dash-empty">Cargando...</p></div>}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
