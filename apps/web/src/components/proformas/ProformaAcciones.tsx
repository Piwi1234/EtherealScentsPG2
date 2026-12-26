"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  ApiError,
  anularProforma,
  aprobarProforma,
  deleteProforma,
  downloadProformaPdf,
  reservarVenta,
} from "../../lib/api";
import type { Almacen, Cartera, EstadoProforma, Proforma, TipoProforma } from "../../lib/types";
import { Modal } from "../Modal";
import { AlmacenSelector, CarteraSelector } from "./selectors";
import { AjustarVentaModal } from "./AjustarVentaModal";
import { DevolverVentaModal } from "./DevolverVentaModal";
import { CambiarOrigenModal } from "./CambiarOrigenModal";
import { getAuthUser } from "../../lib/auth";

type Transicion = "aprobar" | "anular" | "eliminar";

const PERMITIDAS: Record<Transicion, EstadoProforma[]> = {
  aprobar: ["BORRADOR"],
  anular: ["APROBADA"],
  eliminar: ["BORRADOR"],
};

/**
 * Botones de transición de estado. "Completar" no vive acá: para COMPRA es un modal simple (pide
 * almacén) y para VENTA navega a una página propia (reparto manual de lotes) — ver
 * `/dashboard/proformas/[id]/completar`. El backend sigue siendo la fuente de verdad de qué
 * transiciones son válidas (rechaza con 409 si no corresponde); acá solo se evita el click inútil.
 */
export function ProformaAcciones({
  proformaId,
  codigo,
  estado,
  tipo,
  almacenes,
  montoAdelanto = 0,
  carterasBs = [],
  proforma,
}: {
  proformaId: string;
  codigo: string;
  estado: EstadoProforma;
  tipo: TipoProforma;
  almacenes: Almacen[];
  montoAdelanto?: number;
  carterasBs?: Cartera[];
  /** Solo ventas: para el ajuste de la nota aprobada (productos y descuento). */
  proforma?: Pick<Proforma, "id" | "codigo" | "detalles" | "descuentoGeneral" | "almacen">;
}) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState<Transicion | null>(null);
  const [error, setError] = useState("");
  const [modal, setModal] = useState<"aprobar" | "anular" | "eliminar" | null>(null);
  const [nota, setNota] = useState("");
  const [almacenId, setAlmacenId] = useState("");
  const [carteraId, setCarteraId] = useState("");
  const [montoCobrado, setMontoCobrado] = useState("");
  const [descargando, setDescargando] = useState(false);
  const [errorPdf, setErrorPdf] = useState("");
  const [ajustando, setAjustando] = useState(false);
  const [devolviendo, setDevolviendo] = useState(false);
  const [cambiandoOrigen, setCambiandoOrigen] = useState(false);
  const [esAdmin, setEsAdmin] = useState(false);
  useEffect(() => setEsAdmin(getAuthUser()?.rol === "ADMIN"), []);

  async function handleDescargarPdf() {
    setDescargando(true);
    setErrorPdf("");
    try {
      await downloadProformaPdf(proformaId, codigo);
    } catch (e) {
      setErrorPdf(e instanceof ApiError ? e.message : String(e));
    } finally {
      setDescargando(false);
    }
  }

  const [reservando, setReservando] = useState(false);
  const [avisoReserva, setAvisoReserva] = useState("");

  async function handleReservar() {
    setReservando(true);
    setError("");
    setAvisoReserva("");
    try {
      const r = await reservarVenta(proformaId);
      setAvisoReserva(
        r.unidadesReservadas > 0
          ? `Se reservaron ${r.unidadesReservadas} unidad(es)${r.pasadasDeTransito > 0 ? `, ${r.pasadasDeTransito} pasaron de tránsito a stock` : ""}.`
          : "No hay stock libre para reservar.",
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setReservando(false);
    }
  }

  const puede = (t: Transicion) => PERMITIDAS[t].includes(estado);
  const requiereCartera = tipo === "VENTA" && montoAdelanto > 0;

  function abrirModal(m: "aprobar" | "anular" | "eliminar") {
    setError("");
    setAlmacenId("");
    setCarteraId("");
    setMontoCobrado(montoAdelanto > 0 ? montoAdelanto.toFixed(2) : "");
    setNota("");
    setModal(m);
  }

  async function ejecutarAprobar() {
    if (tipo === "VENTA" && !almacenId) {
      setError("Elegí el almacén contra el que se reserva stock.");
      return;
    }
    let monto: number | undefined;
    if (requiereCartera && carteraId) {
      monto = Math.round(Number(montoCobrado.replace(",", ".")) * 100) / 100;
      if (!Number.isFinite(monto) || monto <= 0) {
        setError("Ingresá un monto de adelanto mayor a 0.");
        return;
      }
    }
    setSubmitting("aprobar");
    setError("");
    try {
      await aprobarProforma(
        proformaId,
        tipo === "VENTA" ? { almacenId, ...(requiereCartera && carteraId ? { carteraId, montoAdelanto: monto } : {}) } : {},
      );
      setModal(null);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setSubmitting(null);
    }
  }

  async function ejecutarAnular() {
    setSubmitting("anular");
    setError("");
    try {
      await anularProforma(proformaId, nota || undefined);
      setModal(null);
      router.refresh();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setSubmitting(null);
    }
  }

  async function ejecutarEliminar() {
    setSubmitting("eliminar");
    setError("");
    try {
      await deleteProforma(proformaId);
      router.push("/dashboard/registros");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
      setSubmitting(null);
    }
  }

  return (
    <div>
      <div className="row-actions" style={{ justifyContent: "flex-start" }}>
        {puede("aprobar") && (
          <button
            type="button"
            className="action-btn"
            onClick={() => (tipo === "VENTA" ? abrirModal("aprobar") : ejecutarAprobar())}
            disabled={submitting !== null}
          >
            {submitting === "aprobar" ? "Aprobando..." : "Aprobar"}
          </button>
        )}
        {estado === "APROBADA" && tipo === "VENTA" && proforma && (
          <button type="button" className="action-btn" onClick={() => setAjustando(true)} disabled={submitting !== null}>
            Ajustar nota
          </button>
        )}
        {estado === "COMPLETADA" && tipo === "VENTA" && proforma && proforma.detalles.some((d) => d.cantidad > 0) && (
          <button type="button" className="action-btn" onClick={() => setDevolviendo(true)} disabled={submitting !== null}>
            Devolver productos
          </button>
        )}
        {estado === "APROBADA" && tipo === "VENTA" && proforma && esAdmin && (
          <button type="button" className="action-btn" onClick={() => setCambiandoOrigen(true)} disabled={submitting !== null} title="Pasar unidades de stock a pedido, o devolverlas a stock">
            Cambiar origen
          </button>
        )}
        {estado === "APROBADA" && tipo === "VENTA" && (
          <button type="button" className="action-btn" onClick={handleReservar} disabled={submitting !== null || reservando}>
            {reservando ? "Reservando..." : "Reservar stock"}
          </button>
        )}
        {estado === "APROBADA" && tipo === "VENTA" && (
          <button type="button" className="action-btn" onClick={() => router.push(`/dashboard/proformas/${proformaId}/completar`)} disabled={submitting !== null}>
            Completar
          </button>
        )}
        {estado === "APROBADA" && tipo === "COMPRA" && (
          <Link href="/dashboard/stock/envios?nuevo=1" className="action-btn">
            Armar envío
          </Link>
        )}
        {puede("anular") && (
          <button type="button" className="action-btn danger" onClick={() => abrirModal("anular")} disabled={submitting !== null}>
            Anular
          </button>
        )}
        {puede("eliminar") && (
          <button type="button" className="action-btn danger" onClick={() => abrirModal("eliminar")} disabled={submitting !== null}>
            Eliminar
          </button>
        )}
        <button type="button" className="action-btn" onClick={handleDescargarPdf} disabled={descargando}>
          {descargando ? "Generando..." : "Descargar PDF"}
        </button>
      </div>

      {avisoReserva && <p className="cell-muted" style={{ marginTop: 8, fontSize: 13 }}>{avisoReserva}</p>}
      {errorPdf && <p className="error-text" style={{ marginTop: 8 }}>{errorPdf}</p>}
      {error && !modal && <p className="error-text" style={{ marginTop: 8 }}>{error}</p>}

      {cambiandoOrigen && proforma && <CambiarOrigenModal proforma={proforma} onClose={() => setCambiandoOrigen(false)} />}
      {devolviendo && proforma && <DevolverVentaModal proforma={proforma} carterasBs={carterasBs} onClose={() => setDevolviendo(false)} />}
      {ajustando && proforma && <AjustarVentaModal proforma={proforma} carterasBs={carterasBs} onClose={() => setAjustando(false)} />}

      {modal === "aprobar" && (
        <Modal title="Aprobar proforma" onClose={() => setModal(null)}>
          <p>Elegí el almacén contra el que se va a reservar stock para esta venta.</p>
          <div className="filter-field" style={{ marginBottom: 12 }}>
            <label className="filter-label">Almacén</label>
            <AlmacenSelector options={almacenes} value={almacenId} onChange={setAlmacenId} />
          </div>
          {requiereCartera && (
            <div className="filter-field" style={{ marginBottom: 12 }}>
              <label className="filter-label">Cobrar el adelanto ahora en (opcional)</label>
              <CarteraSelector options={carterasBs} value={carteraId} onChange={setCarteraId} placeholder="— Cobrar después —" />
              <p className="cell-muted" style={{ fontSize: 12, margin: "4px 0 0" }}>
                Si no eliges cartera, el adelanto queda pendiente y se cobra desde la sección Pagos de la proforma.
              </p>
            </div>
          )}
          {requiereCartera && carteraId && (
            <div className="filter-field" style={{ marginBottom: 12 }}>
              <label className="filter-label">Monto del adelanto cobrado (Bs)</label>
              <input className="field" type="number" min="0.01" step="0.01" value={montoCobrado} onChange={(e) => setMontoCobrado(e.target.value)} />
              <p className="cell-muted" style={{ fontSize: 12, margin: "4px 0 0" }}>
                Calculado según el porcentaje: Bs {montoAdelanto.toFixed(2)}. Cámbialo si el cliente pagó menos o más.
              </p>
            </div>
          )}
          {error && <p className="error-text">{error}</p>}
          <div className="form-actions">
            <button type="button" className="link-button" onClick={() => setModal(null)}>
              Cancelar
            </button>
            <button type="button" className="button" onClick={ejecutarAprobar} disabled={submitting !== null}>
              {submitting === "aprobar" ? "Aprobando..." : "Aprobar"}
            </button>
          </div>
        </Modal>
      )}

      {modal === "anular" && (
        <Modal title="Anular proforma" onClose={() => setModal(null)}>
          <p>¿Seguro que querés anular esta proforma? Se liberan las reservas de stock hechas al aprobar.</p>
          <div className="filter-field" style={{ marginBottom: 12 }}>
            <label className="filter-label">Motivo (opcional)</label>
            <input className="field" value={nota} onChange={(e) => setNota(e.target.value)} />
          </div>
          {error && <p className="error-text">{error}</p>}
          <div className="form-actions">
            <button type="button" className="link-button" onClick={() => setModal(null)}>
              Cancelar
            </button>
            <button type="button" className="button" onClick={ejecutarAnular} disabled={submitting !== null}>
              {submitting === "anular" ? "Guardando..." : "Confirmar"}
            </button>
          </div>
        </Modal>
      )}

      {modal === "eliminar" && (
        <Modal title="Eliminar proforma" onClose={() => setModal(null)}>
          <p>¿Seguro que querés eliminar esta proforma? Esta acción no se puede deshacer.</p>
          {error && <p className="error-text">{error}</p>}
          <div className="form-actions">
            <button type="button" className="link-button" onClick={() => setModal(null)}>
              Cancelar
            </button>
            <button type="button" className="button" onClick={ejecutarEliminar} disabled={submitting !== null}>
              {submitting === "eliminar" ? "Eliminando..." : "Eliminar"}
            </button>
          </div>
        </Modal>
      )}

    </div>
  );
}
