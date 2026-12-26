import type { PagosVenta, Proforma, RecojosCompra } from "../../lib/types";
import { filasDeEntrega } from "../../lib/proforma-entregas";

const bs = (n: number) => `Bs ${n.toLocaleString("es-BO", { maximumFractionDigits: 2 })}`;
const usd = (n: number) => `$ ${n.toLocaleString("es-BO", { maximumFractionDigits: 2 })}`;

function Stat({ etiqueta, valor, sub, tono }: { etiqueta: string; valor: string; sub?: string; tono?: "ok" | "warn" | "acc" }) {
  return (
    <div className="pf-stat">
      <span className="pf-stat-etq">{etiqueta}</span>
      <b className={tono ? `pf-${tono}` : undefined}>{valor}</b>
      <small>{sub ?? "\u00a0"}</small>
    </div>
  );
}

/** Resumen fijo arriba de las pestañas: cómo va la nota sin tener que recorrerla. */
export function ProformaResumen({
  proforma,
  total,
  pagos,
  recojos,
  devuelto = 0,
}: {
  proforma: Proforma;
  total: number;
  pagos: PagosVenta | null;
  recojos: RecojosCompra | null;
  /** Valor de los productos devueltos por el cliente (el total ya viene sin ellos). */
  devuelto?: number;
}) {
  const lineas = proforma.detalles.length;
  const unidades = proforma.detalles.reduce((n, d) => n + d.cantidad, 0);
  const real = proforma.estado === "APROBADA" || proforma.estado === "COMPLETADA";

  if (proforma.tipo === "VENTA") {
    const filas = filasDeEntrega(proforma);
    const entregadasLineas = filas.filter((f) => f.entregado >= f.d.cantidad).length;
    const entregadasU = filas.reduce((n, f) => n + Math.min(f.entregado, f.d.cantidad), 0);
    const listoL = filas.filter((f) => f.listo > 0).length;
    const listoU = filas.reduce((n, f) => n + f.listo, 0);
    const faltaL = filas.filter((f) => f.falta > 0).length;
    const faltaU = filas.reduce((n, f) => n + f.falta, 0);
    return (
      <div className="pf-stats">
        <Stat etiqueta="Total" valor={bs(total)} sub={`${lineas} líneas · ${unidades} u.`} />
        {devuelto > 0 && <Stat etiqueta="Devuelto" valor={bs(devuelto)} sub="productos devueltos" tono="warn" />}
        {real && (
          <>
            <Stat etiqueta="Entregado" valor={`${entregadasLineas} de ${lineas} líneas`} sub={`${entregadasU} de ${unidades} u.`} tono="ok" />
            {proforma.estado === "APROBADA" && (
              <>
                <Stat etiqueta="Listo para entregar" valor={`${listoL} líneas`} sub={`${listoU} u. en el almacén`} tono="acc" />
                <Stat etiqueta="Falta llegar" valor={`${faltaL} líneas`} sub={`${faltaU} u. en tránsito o sin stock`} tono={faltaL > 0 ? "warn" : undefined} />
              </>
            )}
            {pagos && <Stat etiqueta="Pagado" valor={bs(pagos.pagado)} sub={pagos.total > 0 ? `${Math.round((pagos.pagado / pagos.total) * 100)}% · saldo ${bs(pagos.saldo)}` : undefined} />}
          </>
        )}
      </div>
    );
  }

  const comprado = recojos?.resumen.reduce((n, r) => n + r.cantidad, 0) ?? unidades;
  const recogido = recojos?.resumen.reduce((n, r) => n + r.recogido, 0) ?? 0;
  const lineasRecogidas = recojos?.resumen.filter((r) => r.porRecoger <= 0).length ?? 0;
  const lineasPendientes = recojos ? recojos.resumen.length - lineasRecogidas : 0;
  const proveedores = new Set(proforma.detalles.map((d) => d.proveedor?.nombre).filter(Boolean)).size;
  return (
    <div className="pf-stats">
      <Stat etiqueta="Total" valor={usd(total)} sub={`${lineas} líneas · ${unidades} u.`} />
      {real && recojos && (
        <>
          <Stat etiqueta="Recogido" valor={`${lineasRecogidas} de ${lineas} líneas`} sub={`${recogido} de ${comprado} u.`} tono="ok" />
          <Stat etiqueta="Por recoger" valor={`${lineasPendientes} líneas`} sub={`${comprado - recogido} u. pendientes`} tono={lineasPendientes > 0 ? "warn" : undefined} />
        </>
      )}
      {proveedores > 0 && <Stat etiqueta="Proveedores" valor={String(proveedores)} />}
    </div>
  );
}
