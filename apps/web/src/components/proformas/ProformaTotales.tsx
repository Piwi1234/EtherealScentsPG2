"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiError, updateProforma } from "../../lib/api";
import { getAuthUser } from "../../lib/auth";
import type { Proforma } from "../../lib/types";

function money(value: number, prefix: string): string {
  return `${prefix} ${value.toFixed(2)}`;
}

function Row({
  label,
  children,
  strong,
  border,
}: {
  label: string;
  children: React.ReactNode;
  strong?: boolean;
  border?: boolean;
}) {
  return (
    <div
      style={{
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 12,
        marginBottom: 8,
        paddingTop: border ? 8 : 0,
        borderTop: border ? "1px solid var(--line)" : undefined,
        fontWeight: strong ? 600 : undefined,
      }}
    >
      <span className={strong ? undefined : "cell-muted"}>{label}</span>
      {children}
    </div>
  );
}

/**
 * Resumen de totales, junto al monto que generan las líneas — el descuento general y el adelanto
 * viven acá (no en la cabecera) porque solo tienen sentido en relación al total ya calculado.
 * Igual que la cabecera, el backend solo acepta el PATCH mientras la proforma está en BORRADOR.
 * El adelanto se define como % del total; el monto a pagar y el saldo se calculan en vivo acá, no
 * se guardan (si el total cambia porque se agrega/edita una línea, quedan siempre al día).
 * Ninguno de los dos aplica a COMPRA (el backend los rechaza para ese tipo) — ahí solo se muestra
 * el subtotal de las líneas.
 */
export function ProformaTotales({ proforma, editable, tipoCambio }: { proforma: Proforma; editable: boolean; tipoCambio?: number }) {
  const router = useRouter();
  const prefix = proforma.tipo === "VENTA" ? "Bs" : "$";
  const subtotal = proforma.detalles.reduce((sum, d) => sum + Number(d.subtotal), 0);
  const esVenta = proforma.tipo === "VENTA";

  // Lo calcula el servidor (suma de cantidad × descuento unitario) y se refresca tras cada cambio de línea.
  const descuentoTotal = esVenta ? Number(proforma.descuentoGeneral) || 0 : 0;
  const [esAdmin, setEsAdmin] = useState(false);
  useEffect(() => setEsAdmin(getAuthUser()?.rol === "ADMIN"), []);

  // Solo ADMIN y nota Mayorista: costo y utilidad (en $) de las líneas de productos, ya con el descuento unitario. Los decants, los combos
  // y las líneas viejas no tienen costo guardado y no entran en la cuenta.
  let rentabilidad: { costo: number; utilidad: number; lineasSinCosto: number } | null = null;
  if (esVenta && esAdmin && proforma.tipoPrecio === "MAYORISTA" && tipoCambio) {
    let costo = 0;
    let utilidad = 0;
    let lineasSinCosto = 0;
    for (const d of proforma.detalles) {
      if (d.costoUnitarioUsd == null || d.precioUnitario == null) {
        lineasSinCosto += 1;
        continue;
      }
      const c = d.cantidad * Number(d.costoUnitarioUsd);
      costo += c;
      utilidad += (d.cantidad * (Number(d.precioUnitario) - Number(d.descuentoUnitario))) / tipoCambio - c;
    }
    rentabilidad = { costo, utilidad, lineasSinCosto };
  }
  const [adelantoPorcentaje, setAdelantoPorcentaje] = useState(proforma.adelantoPorcentaje ?? "");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const total = esVenta ? subtotal - descuentoTotal : subtotal;
  const porcentaje = esVenta ? Number(adelantoPorcentaje) || 0 : 0;
  const montoAdelanto = total * (porcentaje / 100);
  const saldo = total - montoAdelanto;

  async function commit(field: "adelantoPorcentaje", raw: string) {
    const value = Number(raw);
    if (Number.isNaN(value)) return;
    setError("");
    setSubmitting(true);
    try {
      await updateProforma(proforma.id, { [field]: value });
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  }

  if (!esVenta) {
    return (
      <div style={{ border: "1px solid var(--line)", borderRadius: 8, padding: "14px 16px", maxWidth: 340, marginLeft: "auto" }}>
        <Row label="Total" strong>
          <span>{money(subtotal, prefix)}</span>
        </Row>
      </div>
    );
  }

  return (
    <div style={{ border: "1px solid var(--line)", borderRadius: 8, padding: "14px 16px", maxWidth: 340, marginLeft: "auto" }}>
      <Row label="Subtotal">
        <span>{money(subtotal, prefix)}</span>
      </Row>

      {/* Suma automática de los descuentos unitarios de las líneas: no se edita acá. */}
      <Row label="Descuento total">
        <span>{money(descuentoTotal, prefix)}</span>
      </Row>

      <Row label="Total" strong border>
        <span>{money(total, prefix)}</span>
      </Row>

      <Row label="Adelanto">
        {editable ? (
          <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <input
              className="field"
              type="number"
              min={0}
              max={100}
              step="1"
              defaultValue={adelantoPorcentaje}
              onChange={(e) => setAdelantoPorcentaje(e.target.value)}
              onBlur={(e) => commit("adelantoPorcentaje", e.target.value)}
              disabled={submitting}
              style={{ width: 70, textAlign: "right" }}
            />
            <span className="cell-muted">%</span>
          </span>
        ) : (
          <span>{proforma.adelantoPorcentaje ? `${Number(proforma.adelantoPorcentaje)}%` : "—"}</span>
        )}
      </Row>

      {porcentaje > 0 && (
        <>
          <Row label="Monto de adelanto">
            <span>{money(montoAdelanto, prefix)}</span>
          </Row>
          {/* Fuera de BORRADOR el saldo real (con lo ya pagado) está en la sección Pagos. */}
          {editable && (
            <Row label="Saldo" strong border>
              <span>{money(saldo, prefix)}</span>
            </Row>
          )}
        </>
      )}

      {rentabilidad && (
        <div style={{ marginTop: 12, paddingTop: 10, borderTop: "1px dashed var(--line)", background: "rgba(201, 169, 110, 0.12)", margin: "12px -16px -14px", padding: "10px 16px 12px", borderRadius: "0 0 8px 8px" }}>
          <div style={{ fontSize: 12, fontWeight: 700, color: "#c9a96e", marginBottom: 8 }}>Solo tú · rentabilidad</div>
          <Row label="Costo total">
            <span>{money(rentabilidad.costo, "$")}</span>
          </Row>
          <Row label="Utilidad total" strong>
            <span>{money(rentabilidad.utilidad, "$")}</span>
          </Row>
          <Row label="Margen sobre costo">
            <span>{rentabilidad.costo > 0 ? `${((rentabilidad.utilidad / rentabilidad.costo) * 100).toFixed(1)} %` : "—"}</span>
          </Row>
          {rentabilidad.lineasSinCosto > 0 && (
            <p className="cell-muted" style={{ fontSize: 11.5, margin: "4px 0 0" }}>
              {rentabilidad.lineasSinCosto} línea{rentabilidad.lineasSinCosto === 1 ? "" : "s"} sin costo (decants, combos o viejas) no cuentan.
            </p>
          )}
        </div>
      )}

      {error && <p className="error-text" style={{ marginTop: 8 }}>{error}</p>}
    </div>
  );
}
