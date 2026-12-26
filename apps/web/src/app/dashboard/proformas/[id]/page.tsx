import Link from "next/link";
import { notFound } from "next/navigation";
import { apiGetServer } from "../../../../lib/api-server";
import { ApiError } from "../../../../lib/api";
import type { Almacen, Cartera, Ciudad, DevolucionesVenta as DevolucionesDatos, Empresa, Page, PagosVenta, Proforma, Proveedor, RecojosCompra } from "../../../../lib/types";
import { filasDeEntrega } from "../../../../lib/proforma-entregas";
import { ProformaTabs, type PfTab } from "../../../../components/proformas/ProformaTabs";
import { ProformaResumen } from "../../../../components/proformas/ProformaResumen";
import { EstadoBadge } from "../../../../components/proformas/EstadoBadge";
import { EntregaBadge } from "../../../../components/proformas/EntregaBadge";
import { EstadoHistorialTimeline } from "../../../../components/proformas/EstadoHistorialTimeline";
import { ProformaHeaderEditor } from "../../../../components/proformas/ProformaHeaderEditor";
import { ProformaDetalleTable } from "../../../../components/proformas/ProformaDetalleTable";
import { ProformaTotales } from "../../../../components/proformas/ProformaTotales";
import { VolverALista } from "../../../../components/proformas/VolverALista";
import { ProformaAcciones } from "../../../../components/proformas/ProformaAcciones";
import { ProformaPagos } from "../../../../components/proformas/ProformaPagos";
import { DevolucionesVenta } from "../../../../components/proformas/DevolucionesVenta";
import { EntregasVenta } from "../../../../components/proformas/EntregasVenta";
import { ProformaRecojos } from "../../../../components/proformas/ProformaRecojos";

export default async function ProformaDetallePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  let proforma: Proforma;
  try {
    proforma = await apiGetServer<Proforma>(`/proformas/${id}`);
    // Las líneas que se devolvieron por completo quedan en cantidad 0: no se muestran (la devolución queda en su pestaña).
    proforma = { ...proforma, detalles: proforma.detalles.filter((d) => d.cantidad > 0) };
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) notFound();
    throw e;
  }

  const editableHeader = proforma.estado === "BORRADOR";
  const editableDetalle = proforma.estado === "BORRADOR";
  const esReal = proforma.estado === "APROBADA" || proforma.estado === "COMPLETADA";

  // Tipo de cambio del sistema: con él un ADMIN ve la utilidad en $ de las notas de venta Mayorista.
  const tipoCambio =
    proforma.tipo === "VENTA" && proforma.tipoPrecio === "MAYORISTA"
      ? await apiGetServer<{ exchangeRate: number }>("/settings/exchange-rate").then((r) => Number(r.exchangeRate)).catch(() => undefined)
      : undefined;

  const [empresasPage, almacenesPage, ciudadesPage, proveedoresPage, carterasBs, pagosResumen, recojosResumen, devolucionesDatos] = await Promise.all([
    apiGetServer<Page<Empresa>>("/empresas?pageSize=100"),
    apiGetServer<Page<Almacen>>("/almacenes?pageSize=200"),
    apiGetServer<Page<Ciudad>>("/ciudades?pageSize=100"),
    // Ya no es para la cabecera (ver ProformaHeaderEditor) — el proveedor es por línea, hace falta
    // para el selector de cada fila en ProformaDetalleTable.
    proforma.tipo === "COMPRA"
      ? apiGetServer<Page<Proveedor>>("/proveedores?activo=true&pageSize=200")
      : Promise.resolve<Page<Proveedor>>({ items: [], total: 0, page: 1, pageSize: 0 }),
    proforma.tipo === "VENTA"
      ? apiGetServer<Cartera[]>("/contabilidad/carteras?moneda=BS&activo=true")
      : Promise.resolve<Cartera[]>([]),
    // Solo para el resumen y los contadores de las pestañas; si fallan, la nota se ve igual sin esos datos.
    proforma.tipo === "VENTA" && esReal ? apiGetServer<PagosVenta>(`/proformas/${id}/pagos`).catch(() => null) : Promise.resolve<PagosVenta | null>(null),
    proforma.tipo === "COMPRA" && esReal ? apiGetServer<RecojosCompra>(`/proformas/${id}/recojos`).catch(() => null) : Promise.resolve<RecojosCompra | null>(null),
    proforma.tipo === "VENTA" && proforma.estado === "COMPLETADA" ? apiGetServer<DevolucionesDatos>(`/proformas/${id}/devoluciones`).catch(() => null) : Promise.resolve<DevolucionesDatos | null>(null),
  ]);

  // Mismo cálculo que ProformaTotales — se usa acá solo para saber si ProformaAcciones debe pedir
  // una cartera en Bs al aprobar (adelanto > 0), no se persiste.
  const subtotal = proforma.detalles.reduce((sum, d) => sum + Number(d.subtotal), 0);
  const totalVenta = proforma.tipo === "VENTA" ? subtotal - (Number(proforma.descuentoGeneral) || 0) : subtotal;
  const porcentajeAdelanto = proforma.tipo === "VENTA" ? Number(proforma.adelantoPorcentaje) || 0 : 0;
  const montoAdelanto = totalVenta * (porcentajeAdelanto / 100);

  const filasEnt = filasDeEntrega(proforma);
  const lineasEntregadas = filasEnt.filter((f) => f.entregado >= f.d.cantidad).length;

  const productos = (
    <>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "0 0 12px" }}>
        <h2 style={{ fontSize: 16, margin: 0 }}>Productos</h2>
        {editableDetalle && (
          <Link href={`/dashboard/proformas/${proforma.id}/agregar`} className="btn-cta">
            <span className="btn-cta-icon">+</span> Agregar producto
          </Link>
        )}
      </div>
      <ProformaDetalleTable proforma={proforma} editable={editableDetalle} proveedores={proveedoresPage.items} tipoCambio={tipoCambio} />
      <div style={{ marginTop: 16 }}>
        <ProformaTotales proforma={proforma} editable={editableHeader} tipoCambio={tipoCambio} />
      </div>
    </>
  );

  const tabs: PfTab[] = [{ id: "productos", label: "Productos", badge: proforma.detalles.length, content: productos }];
  if (proforma.tipo === "VENTA" && esReal) {
    tabs.push({
      id: "entregas",
      label: "Reparto y entregas",
      badge: `${lineasEntregadas}/${proforma.detalles.length}`,
      warn: lineasEntregadas < proforma.detalles.length,
      content: <EntregasVenta proforma={proforma} carterasBs={carterasBs} />,
    });
    tabs.push({
      id: "pagos",
      label: "Pagos",
      badge: pagosResumen && pagosResumen.total > 0 ? `${Math.round((pagosResumen.pagado / pagosResumen.total) * 100)}%` : undefined,
      content: (
        <ProformaPagos proformaId={proforma.id} estado={proforma.estado} carterasBs={carterasBs} version={`${totalVenta}|${proforma.historial.length}|${proforma.estado}`} />
      ),
    });
  }
  if (proforma.tipo === "COMPRA" && esReal) {
    const pend = recojosResumen ? recojosResumen.resumen.filter((r) => r.porRecoger > 0).length : 0;
    tabs.push({
      id: "recojos",
      label: "Recojos",
      badge: recojosResumen ? `${recojosResumen.resumen.length - pend}/${recojosResumen.resumen.length}` : undefined,
      warn: pend > 0,
      content: <ProformaRecojos proforma={proforma} />,
    });
  }
  if (devolucionesDatos && devolucionesDatos.devoluciones.length > 0) {
    tabs.push({
      id: "devoluciones",
      label: "Devoluciones",
      badge: devolucionesDatos.devoluciones.length,
      content: <DevolucionesVenta datos={devolucionesDatos} />,
    });
  }
  tabs.push({
    id: "historial",
    label: "Historial",
    badge: proforma.historial.length,
    content: <EstadoHistorialTimeline historial={proforma.historial} />,
  });

  return (
    <div className="card">
      <div className="pf-head">
        <div className="pf-head-titulo">
          <h1 style={{ margin: 0, fontSize: 20 }}>
            {proforma.estado === "COMPLETADA"
              ? `Nota de ${proforma.tipo === "VENTA" ? "Venta" : "Compra"}`
              : `Proforma de ${proforma.tipo === "VENTA" ? "venta" : "compra"}`}{" "}
            — {proforma.codigo}
          </h1>
          <EstadoBadge estado={proforma.estado} />
          <EntregaBadge proforma={proforma} />
        </div>
        <VolverALista />
      </div>

      <ProformaHeaderEditor
        proforma={proforma}
        editable={editableHeader}
        empresas={empresasPage.items.filter((e) => e.activo)}
        ciudades={ciudadesPage.items}
        proveedores={proveedoresPage.items}
        almacenes={almacenesPage.items.filter((a) => a.activo)}
      />

      <ProformaResumen proforma={proforma} total={totalVenta} pagos={pagosResumen} recojos={recojosResumen} devuelto={devolucionesDatos?.totalDevuelto ?? 0} />

      <ProformaTabs tabs={tabs} />

      <div className="pf-acciones">
        <ProformaAcciones
          proformaId={proforma.id}
          codigo={proforma.codigo}
          estado={proforma.estado}
          tipo={proforma.tipo}
          almacenes={almacenesPage.items.filter((a) => a.activo)}
          montoAdelanto={montoAdelanto}
          carterasBs={carterasBs}
          proforma={proforma}
        />
      </div>
    </div>
  );
}
