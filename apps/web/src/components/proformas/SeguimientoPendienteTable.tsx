"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ApiError, desvincularPedido, getComprasCandidatas, reservarTodoElStockLibre, vincularPedido } from "../../lib/api";
import { CompraChip, EnviosChips, NotaChip, enviosDeItems } from "./CodigosCompraEnvio";
import { CrearComprasModal } from "./CrearComprasModal";
import { ThOrdenLink, type OrdenSeguimiento } from "./ThOrdenLink";
import type { CompraCandidata, SeguimientoLinea } from "../../lib/types";
import { Modal } from "../Modal";
import { formatAtributosVisibles } from "./AtributosVisibles";
import { CLASES_PEDIDO, LABELS_PEDIDO } from "./seguimiento-estados";

function formatFecha(value: string): string {
  return new Date(value).toLocaleDateString("es-VE", { year: "numeric", month: "short", day: "numeric" });
}

/** Qué distingue a esta variante puntual + los atributos heredados de la categoría marcados para
 * mostrarse en proforma — mismo criterio que ProformaDetalleTable, para que se vea igual acá. */
function atributosLabel(variante: SeguimientoLinea["proformaDetalle"]["variante"]): string | null {
  const opciones = variante.options.map((o) => `${o.optionValue.attribute.name}: ${o.optionValue.value}`);
  const heredados = formatAtributosVisibles(variante.product.attributeValues, variante.product.variantOptionValues);
  const partes = [...opciones, ...(heredados ? [heredados] : [])];
  return partes.length > 0 ? partes.join(", ") : null;
}

/** Elige a qué línea de compra (pedido de cliente, misma variante) se liga este faltante. */
function LigarCompraModal({ linea, onClose, onSaved }: { linea: SeguimientoLinea; onClose: () => void; onSaved: () => void }) {
  const [candidatas, setCandidatas] = useState<CompraCandidata[] | null>(null);
  const [error, setError] = useState("");
  const [savingId, setSavingId] = useState<string | null>(null);
  const [cantidades, setCantidades] = useState<Record<string, number>>({});

  useEffect(() => {
    getComprasCandidatas(linea.id)
      .then(setCandidatas)
      .catch((e) => setError(e instanceof ApiError ? e.message : String(e)));
  }, [linea.id]);

  async function handleLigar(compraDetalleId: string, cantidad: number, desplazar: boolean) {
    setSavingId(compraDetalleId);
    setError("");
    try {
      await vincularPedido(linea.id, compraDetalleId, cantidad, desplazar);
      onSaved();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
      setSavingId(null);
    }
  }

  return (
    <Modal title="Ligar a una compra" onClose={onClose} maxWidth={640}>
      <p className="cell-muted" style={{ fontSize: 13, marginTop: 0 }}>
        Faltan <strong>{linea.cantidad}</strong> de {linea.proformaDetalle.variante.product.name} para la nota{" "}
        {linea.proformaDetalle.proforma.codigo}. Elegí la línea de compra (marcada como "Pedido de cliente") que los va a cubrir. Si la compra trae menos, podés ligar solo una parte y completar el resto con otra compra.
      </p>
      {!candidatas && !error && <p>Cargando...</p>}
      {candidatas && candidatas.length === 0 && (
        <p className="cell-muted">
          No hay compras con este producto. Agregalo en una compra (o usá "Crear compras" desde los faltantes) y volvé acá.
        </p>
      )}
      {candidatas && candidatas.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {candidatas.map((c) => {
            // Un pedido tiene prioridad: además de lo libre, se puede tomar lo que cubren las solicitudes de stock.
            const maximo = Math.min(c.restante + c.desplazable, linea.cantidad);
            const elegida = Math.min(cantidades[c.id] ?? maximo, maximo);
            const aQuitar = Math.max(0, elegida - Math.max(0, c.restante));
            return (
              <div key={c.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12 }}>
                <span>
                  {c.proforma.codigo} · {c.proveedor?.nombre ?? "Sin proveedor"} · {Math.max(0, c.restante)} sin cubrir de {c.cantidad}
                  {c.desplazable > 0 && (
                    <span className="cell-muted" style={{ display: "block", fontSize: 12 }}>
                      {c.desplazable} ligadas a {c.solicitudes.length === 1 ? "la solicitud" : "las solicitudes"} {c.solicitudes.join(", ")} (el pedido tiene prioridad)
                    </span>
                  )}
                </span>
                <span style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                  {maximo > 0 && (
                    <input
                      className="field"
                      type="number"
                      min={1}
                      max={maximo}
                      value={elegida}
                      aria-label="Cantidad a ligar"
                      onChange={(e) => setCantidades((prev) => ({ ...prev, [c.id]: Math.max(1, Math.min(maximo, parseInt(e.target.value, 10) || 1)) }))}
                      style={{ width: 64, textAlign: "center" }}
                    />
                  )}
                  <button
                    type="button"
                    className="action-btn"
                    disabled={maximo <= 0 || savingId !== null}
                    onClick={() => {
                      if (
                        aQuitar > 0 &&
                        !confirm(
                          `Esta línea tiene ${c.desplazable} unidad(es) ligadas a ${c.solicitudes.length === 1 ? "la solicitud" : "las solicitudes"} ${c.solicitudes.join(", ")}. ` +
                            `Para ligar ${elegida} a ${linea.proformaDetalle.proforma.codigo} se le quitarán ${aQuitar} a la solicitud, que vuelven a "Sin compra". ¿Seguir?`,
                        )
                      )
                        return;
                      handleLigar(c.id, elegida, aQuitar > 0);
                    }}
                  >
                    {savingId === c.id
                      ? "Ligando..."
                      : maximo <= 0
                        ? "Sin cupo"
                        : aQuitar > 0
                          ? `Ligar ${elegida} (quita ${aQuitar} de la solicitud)`
                          : elegida < linea.cantidad
                            ? `Ligar ${elegida}`
                            : "Ligar"}
                  </button>
                </span>
              </div>
            );
          })}
        </div>
      )}
      {error && <p className="error-text">{error}</p>}
    </Modal>
  );
}

/**
 * Pedidos de clientes: los faltantes (Procura) de notas de venta aprobadas, con el estado derivado de la
 * compra y el envío que los cubren. No hay botones de "marcar comprado/enviado": el estado avanza solo a
 * medida que la compra se aprueba, entra a un envío y el envío sale.
 */
export function SeguimientoPendienteTable({ lineas, orden, baseQuery }: { lineas: SeguimientoLinea[]; orden: OrdenSeguimiento; baseQuery: string }) {
  const router = useRouter();
  const [ligando, setLigando] = useState<SeguimientoLinea | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  // Faltantes elegidos para "Crear compras" (solo los que todavía no tienen compra).
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());
  const [creando, setCreando] = useState(false);
  const [reservando, setReservando] = useState(false);
  const [aviso, setAviso] = useState("");

  const sinCompra = lineas.filter((l) => !l.compraDetalle);
  const todosElegidos = sinCompra.length > 0 && sinCompra.every((l) => seleccion.has(l.id));

  function alternar(id: string) {
    setSeleccion((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleSoltar(linea: SeguimientoLinea) {
    setBusyId(linea.id);
    setError("");
    try {
      await desvincularPedido(linea.id);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  if (lineas.length === 0) {
    return <p className="cell-muted">No hay pedidos de clientes pendientes con estos filtros.</p>;
  }

  async function handleReservarTodo() {
    setReservando(true);
    setError("");
    setAviso("");
    try {
      const r = await reservarTodoElStockLibre();
      setAviso(
        r.unidadesReservadas > 0
          ? `Se reservaron ${r.unidadesReservadas} unidad(es)${r.pasadasDeTransito > 0 ? ` (${r.pasadasDeTransito} pasaron de tránsito a stock)` : ""}.`
          : "No había stock libre para reservar.",
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setReservando(false);
    }
  }

  return (
    <>
      {error && <p className="error-text">{error}</p>}
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 12, marginBottom: 8 }}>
        {aviso && <span className="cell-muted" style={{ fontSize: 12.5 }}>{aviso}</span>}
        <button type="button" className="action-btn" disabled={reservando} onClick={handleReservarTodo}>
          {reservando ? "Reservando..." : "Reservar todo lo posible"}
        </button>
      </div>
      {sinCompra.length > 0 && (
        <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 12, marginBottom: 8 }}>
          <span className="cell-muted" style={{ fontSize: 12.5 }}>
            {seleccion.size > 0 ? `${seleccion.size} faltante${seleccion.size === 1 ? "" : "s"} elegido${seleccion.size === 1 ? "" : "s"}` : `${sinCompra.length} sin compra`}
          </span>
          <button type="button" className="btn-cta" disabled={seleccion.size === 0} onClick={() => setCreando(true)}>
            <span className="btn-cta-icon">+</span> Crear compras
          </button>
        </div>
      )}
      <div className="table-scroll">
        <table className="table table-minimal table-compact">
          <thead>
            <tr>
              <th style={{ width: 32 }}>
                {sinCompra.length > 0 && (
                  <input
                    type="checkbox"
                    aria-label="Elegir todos los faltantes sin compra"
                    checked={todosElegidos}
                    onChange={() => setSeleccion(todosElegidos ? new Set() : new Set(sinCompra.map((l) => l.id)))}
                  />
                )}
              </th>
              <ThOrdenLink etiqueta="Fecha" col="fecha" orden={orden} baseQuery={baseQuery} />
              <th>Nota</th>
              <th>Cliente</th>
              <ThOrdenLink etiqueta="Marca" col="marca" orden={orden} baseQuery={baseQuery} />
              <ThOrdenLink etiqueta="Producto" col="producto" orden={orden} baseQuery={baseQuery} minWidth={220} />
              <ThOrdenLink etiqueta="Cant." col="cantidad" orden={orden} baseQuery={baseQuery} num />
              <th>Estado</th>
              <th className="num">Precio compra</th>
              <th>Compra</th>
              <th>Envío</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {lineas.map((linea) => {
              const { proforma, variante } = linea.proformaDetalle;
              const etiqueta = atributosLabel(variante);
              const compra = linea.compraDetalle?.proforma;
              return (
                <tr key={linea.id}>
                  <td>
                    {!linea.compraDetalle && (
                      <input
                        type="checkbox"
                        aria-label={`Elegir ${variante.product.name} de ${proforma.codigo}`}
                        checked={seleccion.has(linea.id)}
                        onChange={() => alternar(linea.id)}
                      />
                    )}
                  </td>
                  <td className="cell-muted">{formatFecha(proforma.fecha)}</td>
                  <td>
                    <NotaChip href={`/dashboard/proformas/${proforma.id}`} codigo={proforma.codigo} />
                  </td>
                  <td className="cell-muted">{proforma.cliente?.nombre ?? "—"}</td>
                  <td className="cell-muted">{variante.product.brand?.name ?? "—"}</td>
                  <td className="cell-primary">
                    {variante.product.name}
                    {etiqueta && <div className="cell-muted" style={{ fontSize: 12, fontWeight: 400 }}>{etiqueta}</div>}
                  </td>
                  <td className="num">{linea.cantidad}</td>
                  <td>
                    {linea.soloPedido && <span className="badge badge-info" style={{ marginRight: 6 }} title="Pasado a pedido desde una venta que tenía stock">A propósito</span>}
                    <span className={CLASES_PEDIDO[linea.estadoPedido]}>{LABELS_PEDIDO[linea.estadoPedido]}</span>
                    {(linea.estadoPedido === "COMPRADO" || linea.estadoPedido === "RECOGIDO") && (
                      <div className="cell-muted" style={{ fontSize: 12 }}>
                        {linea.recogidas ?? 0} de {linea.cantidad} recogidas
                      </div>
                    )}
                  </td>
                  <td className="num cell-muted">{linea.estadoPedido === "SIN_COMPRA" ? `$ ${Number(variante.purchasePrice).toFixed(2)}` : "—"}</td>
                  <td>
                    <CompraChip compra={linea.estadoPedido !== "SIN_COMPRA" ? compra : null} />
                  </td>
                  <td>
                    <EnviosChips envios={linea.estadoPedido !== "SIN_COMPRA" ? enviosDeItems(linea.compraDetalle?.envioItems) : []} />
                  </td>
                  <td>
                    <div className="row-actions">
                      {linea.compraDetalle && linea.estadoPedido !== "SIN_COMPRA" ? (
                        <button type="button" className="action-btn" disabled={busyId === linea.id} onClick={() => handleSoltar(linea)}>
                          Soltar
                        </button>
                      ) : (
                        <button type="button" className="action-btn" onClick={() => setLigando(linea)}>
                          Ligar a compra
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {creando && (
        <CrearComprasModal
          pedidos={lineas.filter((l) => seleccion.has(l.id))}
          solicitudes={[]}
          onClose={() => setCreando(false)}
          onCreated={() => {
            setCreando(false);
            setSeleccion(new Set());
            router.refresh();
          }}
        />
      )}
      {ligando && (
        <LigarCompraModal
          linea={ligando}
          onClose={() => setLigando(null)}
          onSaved={() => {
            setLigando(null);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
