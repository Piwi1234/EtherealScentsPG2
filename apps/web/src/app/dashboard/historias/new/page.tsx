"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  addHistoriaBloque,
  ApiError,
  createHistoria,
  getHistoria,
  getHistoriasAdmin,
  updateHistoriaBloque,
} from "../../../../lib/api";
import type { HistoriaCategoria, HistoriaResumen } from "../../../../lib/types";

/** Cómo arranca la historia nueva: cuántos bloques adicionales trae (la portada siempre existe). "duplicar" copia los textos de otra. */
type Plantilla = "blanco" | "perfumista" | "casa" | "duplicar";

const PLANTILLAS: { value: Plantilla; titulo: string; detalle: string; bloques: number }[] = [
  { value: "blanco", titulo: "En blanco", detalle: "Solo la portada, vacía.", bloques: 0 },
  { value: "perfumista", titulo: "Perfumista", detalle: "Portada + 2 bloques listos para completar.", bloques: 2 },
  { value: "casa", titulo: "Casa o marca", detalle: "Portada + 3 bloques listos para completar.", bloques: 3 },
  { value: "duplicar", titulo: "Duplicar otra", detalle: "Copia los textos y la estructura de una historia existente (sin imágenes).", bloques: 0 },
];

const CATEGORIAS: { value: HistoriaCategoria; label: string }[] = [
  { value: "CASAS", label: "Casas" },
  { value: "PERFUMISTAS", label: "Perfumistas" },
  { value: "INGREDIENTES", label: "Ingredientes" },
  { value: "FRAGANCIAS", label: "Fragancias" },
  { value: "APRENDE", label: "Aprende" },
];

const TITULO_MAX = 80;

/** Misma regla que el API (slugify): sin acentos, minúsculas y guiones. */
function slugDeTitulo(titulo: string): string {
  return titulo
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

const SLUG_VALIDO = /^[a-z0-9]+(-[a-z0-9]+)*$/;

export default function NewHistoriaPage() {
  const router = useRouter();
  const [titulo, setTitulo] = useState("");
  const [categorias, setCategorias] = useState<HistoriaCategoria[]>([]);
  // `slugManual` null = la dirección se genera sola a partir del título; con valor = el usuario la editó.
  const [slugManual, setSlugManual] = useState<string | null>(null);
  const [plantilla, setPlantilla] = useState<Plantilla>("blanco");
  const [existentes, setExistentes] = useState<HistoriaResumen[]>([]);
  const [origenId, setOrigenId] = useState("");
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    getHistoriasAdmin().then(setExistentes).catch(() => setExistentes([]));
  }, []);

  const slug = slugManual ?? slugDeTitulo(titulo);
  const editandoSlug = slugManual !== null;

  function toggleCategoria(value: HistoriaCategoria) {
    setCategorias((prev) => (prev.includes(value) ? prev.filter((c) => c !== value) : [...prev, value]));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (categorias.length === 0) {
      setError("Elegí al menos una categoría.");
      return;
    }
    if (!SLUG_VALIDO.test(slug)) {
      setError("La dirección solo puede tener letras minúsculas, números y guiones (ej: mi-historia).");
      return;
    }
    if (plantilla === "duplicar" && !origenId) {
      setError("Elegí la historia que querés duplicar.");
      return;
    }
    setSubmitting(true);
    try {
      const historia = await createHistoria({ titulo, slug, categorias });
      try {
        await aplicarPlantilla(historia.id);
      } catch (e) {
        // La historia ya existe: se sigue al editor, donde se puede completar lo que falte.
        alert(`La historia se creó, pero no se pudo armar la plantilla: ${e instanceof Error ? e.message : String(e)}`);
      }
      router.push(`/dashboard/historias/${historia.id}/edit`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
      setSubmitting(false);
    }
  }

  /** Arma los bloques de la plantilla elegida sobre la historia recién creada. */
  async function aplicarPlantilla(historiaId: string) {
    if (plantilla === "duplicar") {
      const origen = await getHistoria(origenId);
      const portadaOrigen = origen.bloques.find((b) => b.orden === 0) ?? origen.bloques[0];
      const nueva = await getHistoria(historiaId);
      const portadaNueva = nueva.bloques.find((b) => b.orden === 0) ?? nueva.bloques[0];
      if (portadaOrigen && portadaNueva) {
        await updateHistoriaBloque(historiaId, portadaNueva.id, {
          texto1: portadaOrigen.texto1 ?? undefined,
          texto2: portadaOrigen.texto2 ?? undefined,
          texto3: portadaOrigen.texto3 ?? undefined,
          texto4: portadaOrigen.texto4 ?? undefined,
        });
      }
      for (const b of origen.bloques.filter((x) => x.orden !== 0).sort((a, c) => a.orden - c.orden)) {
        await addHistoriaBloque(historiaId, {
          texto1: b.texto1 ?? undefined,
          texto2: b.texto2 ?? undefined,
          texto3: b.texto3 ?? undefined,
          texto4: b.texto4 ?? undefined,
        });
      }
      return;
    }
    const cantidad = PLANTILLAS.find((p) => p.value === plantilla)?.bloques ?? 0;
    for (let i = 0; i < cantidad; i++) await addHistoriaBloque(historiaId);
  }

  const etiquetas = CATEGORIAS.filter((c) => categorias.includes(c.value)).map((c) => c.label);

  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 20, alignItems: "flex-start" }}>
      <div className="card" style={{ flex: "1 1 520px", maxWidth: 640 }}>
        <h1 style={{ margin: "0 0 4px", fontSize: 20 }}>Nueva historia</h1>
        <p className="cell-muted" style={{ fontSize: 12.5, margin: "0 0 18px" }}>
          Lo mínimo para crear el borrador. No se publica hasta que la actives desde el editor.
        </p>
        <form className="form-grid" onSubmit={handleSubmit}>
          <div>
            <label style={{ display: "flex", justifyContent: "space-between" }}>
              <span>Título</span>
              <span className="cell-muted" style={{ fontSize: 12 }}>
                {titulo.length} / {TITULO_MAX}
              </span>
            </label>
            <input
              className="field"
              value={titulo}
              maxLength={TITULO_MAX}
              onChange={(e) => setTitulo(e.target.value)}
              placeholder="Ej: El hombre detrás de las leyendas"
              required
              autoFocus
            />
            <div className="cell-muted" style={{ fontSize: 12.5, marginTop: 8 }}>
              {editandoSlug ? (
                <span style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                  <span>Dirección: /historias/</span>
                  <input
                    className="field"
                    value={slug}
                    onChange={(e) => setSlugManual(e.target.value)}
                    aria-label="Dirección de la historia"
                    style={{ width: 280, padding: "4px 8px", fontSize: 12.5 }}
                  />
                  <button type="button" className="link-button" onClick={() => setSlugManual(null)}>
                    Generar sola
                  </button>
                </span>
              ) : (
                <span>
                  Dirección: <span style={{ color: "var(--color-text, inherit)" }}>/historias/{slug || "…"}</span>{" "}
                  <button type="button" className="link-button" onClick={() => setSlugManual(slug)}>
                    Editar
                  </button>
                </span>
              )}
            </div>
          </div>

          <div>
            <label>Categorías · elegí al menos una</label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 4 }}>
              {CATEGORIAS.map((c) => {
                const activa = categorias.includes(c.value);
                return (
                  <button
                    key={c.value}
                    type="button"
                    aria-pressed={activa}
                    onClick={() => toggleCategoria(c.value)}
                    style={{
                      padding: "7px 14px",
                      borderRadius: 999,
                      fontSize: 13,
                      cursor: "pointer",
                      fontFamily: "inherit",
                      color: "inherit",
                      border: `1px solid ${activa ? "var(--color-accent, #9184d9)" : "var(--line, #3a3e55)"}`,
                      background: activa ? "color-mix(in srgb, var(--color-accent, #9184d9) 20%, transparent)" : "transparent",
                    }}
                  >
                    {activa ? "✓ " : ""}
                    {c.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label>Empezar desde</label>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 4 }}>
              {PLANTILLAS.map((p) => {
                const activa = plantilla === p.value;
                return (
                  <button
                    key={p.value}
                    type="button"
                    aria-pressed={activa}
                    onClick={() => setPlantilla(p.value)}
                    style={{
                      flex: "1 1 150px",
                      textAlign: "left",
                      padding: 12,
                      borderRadius: 10,
                      cursor: "pointer",
                      fontFamily: "inherit",
                      color: "inherit",
                      border: `1px solid ${activa ? "var(--color-accent, #9184d9)" : "var(--line, #3a3e55)"}`,
                      background: activa ? "color-mix(in srgb, var(--color-accent, #9184d9) 14%, transparent)" : "transparent",
                    }}
                  >
                    <div style={{ fontWeight: 600, fontSize: 13.5 }}>{p.titulo}</div>
                    <div className="cell-muted" style={{ fontSize: 12, marginTop: 4 }}>{p.detalle}</div>
                  </button>
                );
              })}
            </div>
            {plantilla === "duplicar" && (
              <select className="field" style={{ marginTop: 10, maxWidth: 360 }} value={origenId} onChange={(e) => setOrigenId(e.target.value)} aria-label="Historia a duplicar">
                <option value="">— Elegí una historia —</option>
                {existentes.map((h) => (
                  <option key={h.id} value={h.id}>{h.titulo}</option>
                ))}
              </select>
            )}
          </div>

          {error && <p className="error-text">{error}</p>}
          <div className="form-actions">
            <button type="button" className="link-button" onClick={() => router.push("/dashboard/historias")}>
              Cancelar
            </button>
            <button type="submit" className="button" disabled={submitting}>
              {submitting ? "Creando..." : "Crear y seguir editando"}
            </button>
          </div>
        </form>
      </div>

      <div className="card" style={{ flex: "0 0 320px" }}>
        <h2 style={{ margin: "0 0 12px", fontSize: 15 }}>Así aparecerá en el listado</h2>
        <div style={{ display: "flex", gap: 12, alignItems: "center" }}>
          <div
            style={{
              width: 56,
              height: 56,
              borderRadius: 8,
              flex: "none",
              border: "1px dashed var(--line, #4a4e68)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 11,
            }}
            className="cell-muted"
          >
            Portada
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600, lineHeight: 1.3, overflowWrap: "anywhere" }}>{titulo.trim() || "Título de la historia"}</div>
            <div className="cell-muted" style={{ fontSize: 12.5, margin: "4px 0 6px" }}>
              {etiquetas.join(" · ") || "Sin categorías"}
            </div>
            <span className="badge badge-muted">Borrador</span>
          </div>
        </div>
        <p className="cell-muted" style={{ fontSize: 12, margin: "14px 0 0" }}>
          Después de crearla vas a cargar la portada, los bloques, las imágenes y las historias relacionadas.
        </p>
      </div>
    </div>
  );
}
