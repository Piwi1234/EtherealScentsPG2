"use client";

import { useEffect, useState } from "react";
import { apiGet } from "../../lib/api";
import type { DashFinanzasCuenta, DashFinanzasLado, MonedaCartera } from "../../lib/types";
import { SelectorMes, etiquetaMes } from "./SelectorMes";

const NOMBRE_CUENTA: Record<MonedaCartera, string> = { BS: "Bolivianos", USD: "Dólares", USDT: "Tether", GS: "Guaraníes", CLP: "Pesos chilenos" };
const ETIQUETA: Record<MonedaCartera, string> = { BS: "Bs", USD: "US$", USDT: "USDT", GS: "Gs", CLP: "CLP" };

const num = (n: number) => n.toLocaleString("es-BO", { maximumFractionDigits: 2 });

function mesActual(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

/** Variación contra el mes anterior ("+8% vs. mes anterior"); sin dato cuando el anterior fue 0. */
function variacion(actual: number, anterior: number | undefined | null): string | null {
  if (anterior === null || anterior === undefined || anterior <= 0) return null;
  const pct = Math.round(((actual - anterior) / anterior) * 100);
  return `${pct > 0 ? "+" : pct < 0 ? "−" : ""}${Math.abs(pct)}% vs. mes anterior`;
}

function Columna({ titulo, lado, moneda, clase }: { titulo: string; lado: DashFinanzasLado; moneda: MonedaCartera; clase: "ing" | "gas" }) {
  const filas = lado.tipos.map((t) => ({ ...t, pct: lado.total > 0 ? Math.round((t.monto / lado.total) * 100) : 0 }));
  const max = Math.max(1, ...filas.map((f) => f.pct));
  return (
    <div>
      <div className="dx-caja-cab" style={{ marginBottom: 4 }}>
        <b className={`dx-${clase}`}>{titulo}</b>
        <span className="dx-etq">Monto · % · movimientos</span>
      </div>
      {filas.length === 0 ? (
        <p className="dash-empty">Sin movimientos.</p>
      ) : (
        <>
          {filas.map((f) => (
            <div className="fpt-fila" key={f.tipo}>
              <span className="fpt-tipo" title={f.tipo}>
                {f.tipo}
              </span>
              <div className="dx-track">
                <div className={`dx-fill-${clase}`} style={{ width: `${Math.max(3, (f.pct / max) * 100)}%` }} />
              </div>
              <b className="fpt-monto">
                {ETIQUETA[moneda]} {num(f.monto)}
              </b>
              <b className={`fpt-pct dx-${clase}`}>{f.pct}%</b>
              <span className="dx-sub">{f.movimientos} mov.</span>
            </div>
          ))}
          <div className="fpt-total">
            <span>Total {clase === "ing" ? "de ingresos" : "de gastos"}</span>
            <b>
              {ETIQUETA[moneda]} {num(lado.total)}
            </b>
          </div>
        </>
      )}
    </div>
  );
}

/** Cómo se reparten los ingresos y gastos por tipo, cuenta por cuenta (cada una en su moneda). */
export function FinanzasPorTipo({ className }: { className?: string }) {
  const [modo, setModo] = useState<"mensual" | "todo">("mensual");
  const [mes, setMes] = useState(mesActual());
  const [cuentaElegida, setCuentaElegida] = useState<MonedaCartera | "">("");
  const [carteraId, setCarteraId] = useState("");
  const [data, setData] = useState<DashFinanzasCuenta[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    setData(null);
    setError(false);
    let vigente = true;
    const params = new URLSearchParams();
    if (modo === "mensual") params.set("month", mes);
    if (carteraId) params.set("carteraId", carteraId);
    const qs = params.toString();
    apiGet<DashFinanzasCuenta[]>(`/dashboard/finanzas-por-tipo${qs ? `?${qs}` : ""}`)
      .then((r) => vigente && setData(r))
      .catch(() => vigente && setError(true));
    return () => {
      vigente = false;
    };
  }, [modo, mes, carteraId]);

  // Solo se ofrecen las cuentas con movimientos en el período; si la elegida no tiene, se muestra la primera que sí.
  const activas = (data ?? []).filter((c) => c.ingresos.tipos.length > 0 || c.gastos.tipos.length > 0 || (carteraId !== "" && c.moneda === cuentaElegida));
  const cuenta = activas.find((c) => c.moneda === cuentaElegida) ?? activas[0];
  const carteraActiva = cuenta?.carteras.find((c) => c.id === carteraId);
  const periodo = modo === "mensual" ? etiquetaMes(mes) : "todo el tiempo";

  return (
    <div className={`card dx ${className ?? ""}`}>
      <div className="dx-cab">
        <div>
          <p className="dash-widget-title">Ingresos y gastos por tipo</p>
          <p className="dash-widget-note">
            Cada cuenta va en su propia moneda (no se convierten entre sí). Elegí una cuenta y, si querés, una cartera puntual para ver cómo se reparten sus ingresos y gastos por tipo.
          </p>
        </div>
        <div className="dx-grupo">
          <div className="dx-grupo" role="group" aria-label="Período">
            <button type="button" className={`dx-pill${modo === "todo" ? " on" : ""}`} onClick={() => setModo("todo")}>
              Todo el tiempo
            </button>
            <button type="button" className={`dx-pill${modo === "mensual" ? " on" : ""}`} onClick={() => setModo("mensual")}>
              Mensual
            </button>
          </div>
          {modo === "mensual" && <SelectorMes month={mes} maxMonth={mesActual()} onMonthChange={setMes} />}
        </div>
      </div>
      {error && <p className="error-text">No se pudieron cargar los datos. Volvé a elegir el período para reintentar.</p>}
      {!data && !error && <p className="dash-empty">Cargando...</p>}
      {data && !cuenta && <p className="dash-empty">Sin movimientos en {periodo}.</p>}
      {data && cuenta && (
        <>
          <div className="fpt-cuentas">
            {activas.map((c) => {
              const neto = c.ingresos.total - c.gastos.total;
              const flujo = c.ingresos.total + c.gastos.total;
              const pi = flujo > 0 ? Math.round((c.ingresos.total / flujo) * 100) : 0;
              return (
                <button key={c.moneda} type="button" className={`fpt-cuenta${c.moneda === cuenta.moneda ? " on" : ""}`} onClick={() => {
                  if (c.moneda !== cuenta.moneda) setCarteraId("");
                  setCuentaElegida(c.moneda);
                }}>
                  <span className="fpt-cuenta-cab">
                    <b>{ETIQUETA[c.moneda]}</b>
                    <small>{NOMBRE_CUENTA[c.moneda]}</small>
                  </span>
                  <span className="fpt-cuenta-fila">
                    <span>Ingresos</span>
                    <b className="dx-ing">{num(c.ingresos.total)}</b>
                  </span>
                  <span className="fpt-cuenta-fila">
                    <span>Gastos</span>
                    <b className="dx-gas">{num(c.gastos.total)}</b>
                  </span>
                  <span className="fpt-cuenta-fila fpt-neto">
                    <span>Resultado</span>
                    <b className={neto >= 0 ? "dx-ing" : "dx-neg"}>
                      {neto >= 0 ? "+" : "−"}
                      {num(Math.abs(neto))}
                    </b>
                  </span>
                  <span className="fpt-split">
                    <span className="dx-fill-ing" style={{ width: `${pi}%` }} />
                    <span className="dx-fill-gas" style={{ width: `${100 - pi}%` }} />
                  </span>
                  <small>
                    Ingresos {pi}% · Gastos {100 - pi}%
                  </small>
                </button>
              );
            })}
          </div>

          <div className="fpt-subtitulo">
            <b>Cuenta {ETIQUETA[cuenta.moneda]}</b>
            <span>
              {modo === "mensual" ? periodo : "Todo el tiempo"} · {carteraActiva ? `solo la cartera ${carteraActiva.nombre}` : "suma de todas las carteras de la cuenta"}
            </span>
          </div>
          {cuenta.carteras.length > 1 && (
            <div className="dx-chips fpt-carteras" role="group" aria-label="Cartera">
              <button type="button" className={`dx-pill${!carteraActiva ? " on" : ""}`} onClick={() => setCarteraId("")}>
                Todas las carteras
              </button>
              {cuenta.carteras.map((c) => (
                <button key={c.id} type="button" className={`dx-pill${carteraActiva?.id === c.id ? " on" : ""}`} onClick={() => setCarteraId(c.id)} title={`${c.movimientos} movimientos`}>
                  {c.nombre}
                </button>
              ))}
            </div>
          )}

          <div className="fpt-kpis">
            <div className="fpt-kpi">
              <span className="dx-etq">Ingresos</span>
              <b className="dx-ing">
                {ETIQUETA[cuenta.moneda]} {num(cuenta.ingresos.total)}
              </b>
              <small>{variacion(cuenta.ingresos.total, cuenta.anterior?.ingresos) ?? "\u00a0"}</small>
            </div>
            <div className="fpt-kpi">
              <span className="dx-etq">Gastos</span>
              <b className="dx-gas">
                {ETIQUETA[cuenta.moneda]} {num(cuenta.gastos.total)}
              </b>
              <small>{variacion(cuenta.gastos.total, cuenta.anterior?.gastos) ?? "\u00a0"}</small>
            </div>
            <div className="fpt-kpi">
              <span className="dx-etq">Resultado</span>
              <b className={cuenta.ingresos.total >= cuenta.gastos.total ? "dx-ing" : "dx-neg"}>
                {cuenta.ingresos.total >= cuenta.gastos.total ? "+" : "−"}
                {ETIQUETA[cuenta.moneda]} {num(Math.abs(cuenta.ingresos.total - cuenta.gastos.total))}
              </b>
              <small>
                {cuenta.ingresos.total > 0 && cuenta.ingresos.total >= cuenta.gastos.total
                  ? `Queda el ${Math.round(((cuenta.ingresos.total - cuenta.gastos.total) / cuenta.ingresos.total) * 100)}% de lo que ingresó`
                  : "Los gastos superan a los ingresos"}
              </small>
            </div>
            <div className="fpt-kpi">
              <span className="dx-etq">Lo que más pesa</span>
              <small>
                <b className="dx-ing">Ingreso:</b>{" "}
                {cuenta.ingresos.tipos[0] ? `${cuenta.ingresos.tipos[0].tipo}, ${Math.round((cuenta.ingresos.tipos[0].monto / cuenta.ingresos.total) * 100)}%` : "—"}
              </small>
              <small>
                <b className="dx-gas">Gasto:</b>{" "}
                {cuenta.gastos.tipos[0] ? `${cuenta.gastos.tipos[0].tipo}, ${Math.round((cuenta.gastos.tipos[0].monto / cuenta.gastos.total) * 100)}%` : "—"}
              </small>
            </div>
          </div>

          <div className="dx-dos dx-dos--ancho">
            <Columna titulo="Ingresos por tipo" lado={cuenta.ingresos} moneda={cuenta.moneda} clase="ing" />
            <Columna titulo="Gastos por tipo" lado={cuenta.gastos} moneda={cuenta.moneda} clase="gas" />
          </div>
          <p className="dash-widget-note fpt-nota">
            No cuentan los traspasos entre carteras (mueven plata propia, no son ingresos ni gastos). Los movimientos de ventas sin tipo manual se agrupan como
            &quot;Cobros de ventas&quot; y &quot;Devoluciones de ventas&quot;.
          </p>
        </>
      )}
    </div>
  );
}
