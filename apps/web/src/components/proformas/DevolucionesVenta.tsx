import type { DevolucionesVenta as Datos } from "../../lib/types";

const bs = (n: number) => `Bs ${n.toLocaleString("es-BO", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function fecha(value: string): string {
  return new Date(value).toLocaleString("es-VE", { timeZone: "America/La_Paz", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

/** Devoluciones de productos de la nota, de la más reciente a la más antigua, con lo devuelto en productos y en dinero. */
export function DevolucionesVenta({ datos }: { datos: Datos }) {
  if (datos.devoluciones.length === 0) {
    return <p className="cell-muted">Todavía no hay devoluciones en esta nota.</p>;
  }
  return (
    <div style={{ display: "grid", gap: 12 }}>
      <p className="cell-muted" style={{ margin: 0, fontSize: 13 }}>
        Productos devueltos: <strong>{bs(datos.totalDevuelto)}</strong> · Dinero devuelto desde cuentas: <strong>{bs(datos.dineroDevuelto)}</strong>
      </p>
      {datos.devoluciones.map((dv) => (
        <div className="pf-grupo" key={dv.id}>
          <div className="pf-grupo-toggle pf-grupo-toggle--bloque" style={{ cursor: "default" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <strong>{fecha(dv.fecha)}</strong>
              <div className="cell-muted" style={{ fontSize: 13 }}>
                {dv.creadoPor.nombre}
                {dv.motivo ? ` · ${dv.motivo}` : ""}
              </div>
            </div>
            <div className="pf-grupo-tot" style={{ textAlign: "right" }}>
              <div>Valor {bs(Number(dv.montoProductos))}</div>
              <div className="cell-muted">
                {Number(dv.montoDevuelto) > 0 ? `Devuelto ${bs(Number(dv.montoDevuelto))}${dv.movimientoCartera ? ` · ${dv.movimientoCartera.cartera.nombre}` : ""}` : "Sin dinero devuelto"}
              </div>
            </div>
          </div>
          {dv.lineas.map((l) => {
            const paso = l.proformaDetalle.presentacionVenta?.cantidadMl;
            return (
              <div className="pf-lateral-fila" key={l.id}>
                <span>
                  {l.proformaDetalle.variante.product.name}
                  {l.proformaDetalle.variante.product.brand?.name ? <span className="cell-muted"> · {l.proformaDetalle.variante.product.brand.name}</span> : null}
                </span>
                <b>× {paso ? `${l.cantidad / paso} (${l.cantidad} ml)` : l.cantidad}</b>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
