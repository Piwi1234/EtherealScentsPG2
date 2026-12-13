"use client";

import { useEffect, useState } from "react";
import {
  API_ORIGIN,
  apiDelete,
  apiGet,
  apiPost,
  apiPut,
  apiUpload,
  ApiError,
  removeWhatsappLogo,
  setWhatsappLogo,
} from "../../../../lib/api";
import type { ContactoInfo, RedSocial } from "../../../../lib/types";
import { Modal } from "../../../../components/Modal";

// Logos subidos antes de la migración a R2 tienen logoUrl relativo ("/uploads/..."); los nuevos ya
// vienen con la URL pública completa.
function logoSrc(logoUrl: string | null): string | null {
  if (!logoUrl) return null;
  return logoUrl.startsWith("http") ? logoUrl : `${API_ORIGIN}${logoUrl}`;
}

export default function ContactoPage() {
  // Cada número es su propio input (en vez de un textarea de texto libre) — así cada uno se puede
  // agregar/sacar individualmente, y el footer los muestra uno por uno con el logo de WhatsApp al
  // lado (ver whatsappLogoUrl más abajo). Arranca con un campo vacío si todavía no hay ninguno
  // cargado, para no mostrar la lista en blanco sin ningún lugar donde escribir.
  const [telefonos, setTelefonosState] = useState<string[]>([""]);
  // Nombre de cada número, en la misma posición — el navbar muestra el nombre, no el número.
  const [nombresTel, setNombresTel] = useState<string[]>([""]);
  const [email, setEmail] = useState("");
  const [ciudad, setCiudad] = useState("");
  const [canalOfertasUrl, setCanalOfertasUrl] = useState("");
  const [loadingInfo, setLoadingInfo] = useState(true);
  const [savingInfo, setSavingInfo] = useState(false);
  const [infoError, setInfoError] = useState("");
  const [infoSuccess, setInfoSuccess] = useState(false);

  const [whatsappLogoUrl, setWhatsappLogoUrl] = useState<string | null>(null);
  const [whatsappLogoBusy, setWhatsappLogoBusy] = useState(false);
  const [whatsappLogoError, setWhatsappLogoError] = useState("");

  const [redes, setRedes] = useState<RedSocial[] | null>(null);
  const [redesError, setRedesError] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [nombre, setNombre] = useState("");
  const [url, setUrl] = useState("");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(null);
  const [formError, setFormError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    apiGet<ContactoInfo>("/settings/contacto-info")
      .then((data) => {
        setTelefonosState(data.telefonos.length > 0 ? data.telefonos : [""]);
        setNombresTel(data.telefonos.length > 0 ? data.telefonos.map((_, i) => data.telefonoNombres?.[i] ?? "") : [""]);
        setWhatsappLogoUrl(data.whatsappLogoUrl);
        setEmail(data.email ?? "");
        setCiudad(data.ciudad ?? "");
        setCanalOfertasUrl(data.canalOfertasUrl ?? "");
      })
      .catch((e) => setInfoError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoadingInfo(false));
    loadRedes();
  }, []);

  function loadRedes() {
    apiGet<RedSocial[]>("/redes-sociales")
      .then(setRedes)
      .catch((e) => setRedesError(e instanceof Error ? e.message : String(e)));
  }

  function updateTelefono(index: number, value: string) {
    setTelefonosState((prev) => prev.map((t, i) => (i === index ? value : t)));
  }

  function updateNombreTel(index: number, value: string) {
    setNombresTel((prev) => prev.map((n, i) => (i === index ? value : n)));
  }

  function addTelefono() {
    setTelefonosState((prev) => [...prev, ""]);
    setNombresTel((prev) => [...prev, ""]);
  }

  function removeTelefono(index: number) {
    setTelefonosState((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : [""]));
    setNombresTel((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== index) : [""]));
  }

  async function handleSaveInfo(e: React.FormEvent) {
    e.preventDefault();
    setInfoError("");
    setInfoSuccess(false);
    setSavingInfo(true);
    try {
      const pares = telefonos.map((t, i) => ({ tel: t.trim(), nombre: (nombresTel[i] ?? "").trim() })).filter((p) => p.tel);
      const cleanTelefonos = pares.map((p) => p.tel);
      await apiPut("/settings/contacto-info", { telefonos: cleanTelefonos, telefonoNombres: pares.map((p) => p.nombre), email, ciudad, canalOfertasUrl });
      setTelefonosState(cleanTelefonos.length > 0 ? cleanTelefonos : [""]);
      setNombresTel(pares.length > 0 ? pares.map((p) => p.nombre) : [""]);
      setInfoSuccess(true);
      setTimeout(() => setInfoSuccess(false), 4000);
    } catch (e) {
      setInfoError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setSavingInfo(false);
    }
  }

  async function handleSetWhatsappLogo(file: File) {
    setWhatsappLogoBusy(true);
    setWhatsappLogoError("");
    try {
      const result = await setWhatsappLogo(file);
      setWhatsappLogoUrl(result.whatsappLogoUrl);
    } catch (e) {
      setWhatsappLogoError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setWhatsappLogoBusy(false);
    }
  }

  async function handleRemoveWhatsappLogo() {
    setWhatsappLogoBusy(true);
    setWhatsappLogoError("");
    try {
      await removeWhatsappLogo();
      setWhatsappLogoUrl(null);
    } catch (e) {
      setWhatsappLogoError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setWhatsappLogoBusy(false);
    }
  }

  function handleLogoSelect(file: File | null) {
    if (logoPreview?.startsWith("blob:")) URL.revokeObjectURL(logoPreview);
    setLogoFile(file);
    setLogoPreview(file ? URL.createObjectURL(file) : null);
  }

  function openCreate() {
    setNombre("");
    setUrl("");
    setLogoFile(null);
    setLogoPreview(null);
    setFormError("");
    setModalOpen(true);
  }

  async function handleDelete(red: RedSocial) {
    if (!confirm(`¿Eliminar "${red.nombre}"?`)) return;
    try {
      await apiDelete(`/redes-sociales/${red.id}`);
      loadRedes();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError("");
    setSubmitting(true);
    try {
      const saved = await apiPost<RedSocial>("/redes-sociales", { nombre, url });
      if (logoFile) {
        await apiUpload(`/redes-sociales/${saved.id}/logo`, logoFile);
      }
      setModalOpen(false);
      loadRedes();
    } catch (e) {
      setFormError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <div className="card" style={{ marginBottom: 24 }}>
        <h1 style={{ margin: "0 0 16px", fontSize: 20 }}>Contacto</h1>
        {loadingInfo ? (
          <p>Cargando...</p>
        ) : (
          <form className="form-grid" onSubmit={handleSaveInfo}>
            <div>
              <label>Números</label>
              <p className="cell-muted" style={{ fontSize: 11.5, margin: "0 0 8px" }}>
                El nombre es lo que se ve en el botón de WhatsApp del navbar (ej. Ventas, Soporte); el número queda
                solo para el enlace al chat. Sin nombre, se muestra el número.
              </p>
              {telefonos.map((tel, i) => (
                <div key={i} style={{ display: "flex", gap: 8, marginBottom: 8 }}>
                  <input
                    className="field"
                    value={nombresTel[i] ?? ""}
                    onChange={(e) => updateNombreTel(i, e.target.value)}
                    placeholder="Nombre (ej: Ventas)"
                    style={{ flex: 1 }}
                  />
                  <input
                    className="field"
                    value={tel}
                    onChange={(e) => updateTelefono(i, e.target.value)}
                    placeholder="Ej: +591 700 00000"
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    className="action-btn danger"
                    onClick={() => removeTelefono(i)}
                    aria-label="Quitar número"
                    title="Quitar número"
                  >
                    ×
                  </button>
                </div>
              ))}
              <button type="button" className="link-button" onClick={addTelefono}>
                + Agregar número
              </button>
            </div>
            <div>
              <label>Logo de WhatsApp</label>
              <p className="cell-muted" style={{ fontSize: 11.5, margin: "0 0 8px" }}>
                Se muestra al lado de cada número de arriba, en el footer del sitio — un solo logo, compartido por
                todos los números.
              </p>
              <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                <div className="image-uploader" style={{ width: 64, height: 64, padding: 6, position: "relative" }}>
                  {logoSrc(whatsappLogoUrl) ? (
                    <img src={logoSrc(whatsappLogoUrl)!} alt="Logo de WhatsApp" style={{ objectFit: "contain" }} />
                  ) : (
                    <div className="image-uploader-placeholder" style={{ fontSize: 10.5 }}>Sin logo</div>
                  )}
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  <input
                    id="whatsapp-logo-input"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    disabled={whatsappLogoBusy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) handleSetWhatsappLogo(file);
                      e.target.value = "";
                    }}
                    style={{ background: "transparent", border: 0, padding: 0 }}
                  />
                  {whatsappLogoUrl && (
                    <button
                      type="button"
                      className="link-button"
                      style={{ alignSelf: "flex-start" }}
                      disabled={whatsappLogoBusy}
                      onClick={handleRemoveWhatsappLogo}
                    >
                      Quitar logo
                    </button>
                  )}
                </div>
              </div>
              {whatsappLogoError && <p className="error-text">{whatsappLogoError}</p>}
            </div>
            <div>
              <label>Correo electrónico</label>
              <input className="field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div>
              <label>Ciudad</label>
              <input className="field" value={ciudad} onChange={(e) => setCiudad(e.target.value)} />
            </div>
            <div>
              <label>URL del botón "Canal de ofertas" (Newsletter del home)</label>
              <input
                className="field"
                type="url"
                value={canalOfertasUrl}
                onChange={(e) => setCanalOfertasUrl(e.target.value)}
                placeholder="https://chat.whatsapp.com/xxxxx"
              />
            </div>
            {infoError && <p className="error-text">{infoError}</p>}
            <div className="form-actions">
              <button type="submit" className="button" disabled={savingInfo}>
                {savingInfo ? "Guardando..." : "Guardar"}
              </button>
            </div>
            {infoSuccess && <p className="stat-feedback">✓ Datos de contacto actualizados correctamente.</p>}
          </form>
        )}
      </div>

      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16, gap: 12, flexWrap: "wrap" }}>
          <h2 style={{ margin: 0, fontSize: 18 }}>Redes sociales</h2>
          <button type="button" className="btn-cta" onClick={openCreate}>
            <span className="btn-cta-icon">+</span> Nueva red social
          </button>
        </div>

        {redesError && <p className="error-text">{redesError}</p>}
        {!redes && !redesError && <p>Cargando...</p>}
        {redes && redes.length === 0 && <p>No hay redes sociales todavía.</p>}
        {redes && redes.length > 0 && (
          <table className="table table-minimal table-compact">
            <thead>
              <tr>
                <th>Logo</th>
                <th>Nombre</th>
                <th>URL</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {redes.map((red) => (
                <tr key={red.id}>
                  <td>
                    {logoSrc(red.logoUrl) ? (
                      <img src={logoSrc(red.logoUrl)!} alt={red.nombre} style={{ width: 32, height: 32, objectFit: "contain" }} />
                    ) : (
                      <span className="cell-muted">—</span>
                    )}
                  </td>
                  <td className="cell-primary">{red.nombre}</td>
                  <td>
                    <a href={red.url} target="_blank" rel="noopener noreferrer">
                      {red.url}
                    </a>
                  </td>
                  <td>
                    <div className="row-actions">
                      <button type="button" className="action-btn danger" onClick={() => handleDelete(red)}>
                        Eliminar
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {modalOpen && (
        <Modal title="Nueva red social" onClose={() => setModalOpen(false)}>
          <form className="form-grid" onSubmit={handleSubmit}>
            <div>
              <label>Logo (opcional)</label>
              <div className="image-uploader">
                {logoPreview ? (
                  <img src={logoPreview} alt="Vista previa" />
                ) : (
                  <div className="image-uploader-placeholder">Sin logo</div>
                )}
                <input
                  className="field"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={(e) => handleLogoSelect(e.target.files?.[0] ?? null)}
                  style={{ background: "transparent", border: 0, padding: 0 }}
                />
              </div>
            </div>
            <div>
              <label>Nombre</label>
              <input
                className="field"
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                placeholder="Ej: Instagram"
                required
              />
            </div>
            <div>
              <label>URL</label>
              <input
                className="field"
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://instagram.com/tu-cuenta"
                required
              />
            </div>
            {formError && <p className="error-text">{formError}</p>}
            <div className="form-actions">
              <button type="button" className="link-button" onClick={() => setModalOpen(false)}>
                Cancelar
              </button>
              <button type="submit" className="button" disabled={submitting}>
                {submitting ? "Guardando..." : "Guardar"}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
