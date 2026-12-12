"use client";
import { contieneBusqueda } from "../../../../../lib/busqueda";

import { use, useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  addHistoriaBloque,
  addHistoriaRelacionada,
  ApiError,
  getHistoria,
  getHistoriasAdmin,
  moveHistoriaBloque,
  removeHistoriaBloque,
  removeHistoriaRelacionada,
  updateHistoria,
} from "../../../../../lib/api";
import type { HistoriaBloque, HistoriaCategoria, HistoriaDetalle, HistoriaResumen } from "../../../../../lib/types";
import { HistoriaBloqueEditor } from "../../HistoriaBloqueEditor";
import { HistoriaHomeImageEditor } from "../../HistoriaHomeImageEditor";
import { HistoriaSugerenciaEditor } from "../../HistoriaSugerenciaEditor";
import { HistoriaVistaPrevia } from "../../HistoriaVistaPrevia";
import { EstadoGuardadoLabel, GuardadoProvider, useGuardado } from "../../historiaGuardado";

const CATEGORIAS: { value: HistoriaCategoria; label: string }[] = [
  { value: "CASAS", label: "Casas" },
  { value: "PERFUMISTAS", label: "Perfumistas" },
  { value: "INGREDIENTES", label: "Ingredientes" },
  { value: "FRAGANCIAS", label: "Fragancias" },
  { value: "APRENDE", label: "Aprende" },
];

const SLUG_VALIDO = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Qué parte de la historia se está editando: la lista de la izquierda la elige, el panel central la muestra. */
type Seccion = "datos" | "portada" | "home" | "sugerencia" | "relacionadas" | `bloque:${string}`;

export default function EditHistoriaPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const [historia, setHistoria] = useState<HistoriaDetalle | null>(null);
  const [loadError, setLoadError] = useState("");

  function load() {
    getHistoria(id)
      .then(setHistoria)
      .catch((e) => setLoadError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e)));
  }

  useEffect(load, [id]);

  if (loadError) {
    return (
      <div className="card">
        <p className="error-text">{loadError}</p>
        <button type="button" className="link-button" onClick={() => router.push("/dashboard/historias")}>
          Volver
        </button>
      </div>
    );
  }

  if (!historia) {
    return (
      <div className="card">
        <p>Cargando...</p>
      </div>
    );
  }

  return (
    <GuardadoProvider>
      <HistoriaEditor historia={historia} onChanged={load} />
    </GuardadoProvider>
  );
}

type Estado = "ok" | "warn" | "off";

/** Un bloque está completo con texto e imagen; si le falta alguno de los dos se marca para revisar. */
function estadoBloque(b: HistoriaBloque | undefined): Estado {
  if (!b) return "warn";
  const tieneTexto = Boolean((b.texto1 ?? "").trim() || (b.texto4 ?? "").trim());
  return tieneTexto && b.imageUrl ? "ok" : "warn";
}

function ItemLista({
  activo,
  estado,
  onClick,
  children,
  extra,
}: {
  activo: boolean;
  estado: Estado;
  onClick: () => void;
  children: React.ReactNode;
  extra?: React.ReactNode;
}) {
  return (
    <button type="button" className={`historia-ed-item${activo ? " is-active" : ""}`} aria-current={activo ? "true" : undefined} onClick={onClick}>
      <span className={`historia-ed-dot historia-ed-dot-${estado}`} aria-hidden="true" />
      <span className="historia-ed-item-label">{children}</span>
      {extra}
    </button>
  );
}

function HistoriaEditor({ historia, onChanged }: { historia: HistoriaDetalle; onChanged: () => void }) {
  const router = useRouter();
  const { run } = useGuardado();

  const [seccion, setSeccion] = useState<Seccion>("portada");
  const [addingBloque, setAddingBloque] = useState(false);
  // Textos que se están escribiendo en los bloques (aún sin guardar): se superponen a lo guardado solo para la vista previa.
  const [borradores, setBorradores] = useState<Record<string, Pick<HistoriaBloque, "texto1" | "texto2" | "texto3" | "texto4">>>({});
  const handleDraft = useCallback((bloqueId: string, textos: Pick<HistoriaBloque, "texto1" | "texto2" | "texto3" | "texto4">) => {
    setBorradores((prev) => {
      const a = prev[bloqueId];
      if (a && a.texto1 === textos.texto1 && a.texto2 === textos.texto2 && a.texto3 === textos.texto3 && a.texto4 === textos.texto4) return prev;
      return { ...prev, [bloqueId]: textos };
    });
  }, []);
  const historiaVistaPrevia = useMemo<HistoriaDetalle>(
    () => ({ ...historia, bloques: historia.bloques.map((b) => (borradores[b.id] ? { ...b, ...borradores[b.id] } : b)) }),
    [historia, borradores],
  );

  const portada = historia.bloques.find((b) => b.orden === 0) ?? historia.bloques[0];
  const extraBloques = historia.bloques.filter((b) => b.orden !== 0).sort((a, b) => a.orden - b.orden);

  // Si el bloque que estaba abierto ya no existe (se eliminó), se vuelve a la portada.
  const seccionActual: Seccion =
    seccion.startsWith("bloque:") && !extraBloques.some((b) => `bloque:${b.id}` === seccion) ? "portada" : seccion;

  async function handleAddBloque() {
    setAddingBloque(true);
    try {
      let nuevoId: string | null = null;
      const ok = await run(async () => {
        const nuevo = await addHistoriaBloque(historia.id);
        nuevoId = nuevo.id;
      });
      if (ok) {
        onChanged();
        if (nuevoId) setSeccion(`bloque:${nuevoId}`);
      }
    } finally {
      setAddingBloque(false);
    }
  }

  async function handleRemoveBloque(bloqueId: string) {
    if (!confirm("¿Eliminar este bloque?")) return;
    if (await run(() => removeHistoriaBloque(historia.id, bloqueId))) onChanged();
  }

  async function handleMoveBloque(bloqueId: string, direction: "up" | "down") {
    if (await run(() => moveHistoriaBloque(historia.id, bloqueId, direction))) onChanged();
  }

  async function handleTogglePublicada() {
    if (await run(() => updateHistoria(historia.id, { publicada: !historia.publicada }))) onChanged();
  }

  const indice = seccionActual.startsWith("bloque:") ? extraBloques.findIndex((b) => `bloque:${b.id}` === seccionActual) : -1;
  const bloqueActual = indice >= 0 ? extraBloques[indice] : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0, flexWrap: "wrap" }}>
          <button type="button" className="link-button" onClick={() => router.push("/dashboard/historias")}>
            ← Historias
          </button>
          <h1 style={{ margin: 0, fontSize: 18, overflowWrap: "anywhere" }}>{historia.titulo}</h1>
          <span className={`badge${historia.publicada ? "" : " badge-muted"}`}>{historia.publicada ? "Publicada" : "Borrador"}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          <EstadoGuardadoLabel />
          {historia.publicada && (
            <Link href={`/historias/${historia.slug}`} target="_blank" className="action-btn">
              Ver en la web
            </Link>
          )}
          <button type="button" className="button" onClick={handleTogglePublicada}>
            {historia.publicada ? "Pasar a borrador" : "Publicar"}
          </button>
        </div>
      </div>

      <div className="historia-ed">
        <nav className="card historia-ed-side" aria-label="Estructura de la historia">
          <div className="historia-ed-side-title">Estructura</div>
          <ItemLista activo={seccionActual === "datos"} estado="ok" onClick={() => setSeccion("datos")}>
            Datos
          </ItemLista>
          <ItemLista activo={seccionActual === "portada"} estado={estadoBloque(portada)} onClick={() => setSeccion("portada")}>
            Portada
          </ItemLista>
          {extraBloques.map((b, i) => (
            <ItemLista key={b.id} activo={seccionActual === `bloque:${b.id}`} estado={estadoBloque(b)} onClick={() => setSeccion(`bloque:${b.id}`)}>
              Bloque {i + 1}
              {b.texto1?.trim() ? <span className="cell-muted"> · {b.texto1.trim()}</span> : null}
            </ItemLista>
          ))}
          <button type="button" className="historia-ed-add" disabled={addingBloque} onClick={handleAddBloque}>
            + Agregar bloque
          </button>
          <div className="historia-ed-sep" />
          <ItemLista activo={seccionActual === "home"} estado={historia.homeImageUrl ? "ok" : "off"} onClick={() => setSeccion("home")}>
            Imagen del Home
          </ItemLista>
          <ItemLista activo={seccionActual === "sugerencia"} estado={historia.sugerenciaTipo ? "ok" : "off"} onClick={() => setSeccion("sugerencia")}>
            Sugerencia final
          </ItemLista>
          <ItemLista activo={seccionActual === "relacionadas"} estado={historia.relacionadas.length > 0 ? "ok" : "off"} onClick={() => setSeccion("relacionadas")}>
            Relacionadas ({historia.relacionadas.length})
          </ItemLista>
        </nav>

        <div className="historia-ed-main">
          {seccionActual === "datos" && <DatosPanel key={historia.id} historia={historia} onChanged={onChanged} />}

          {seccionActual === "portada" && portada && (
            <div className="card">
              <h2 style={{ margin: "0 0 4px", fontSize: 16 }}>Página principal (portada)</h2>
              <p className="cell-muted" style={{ fontSize: 12, margin: "0 0 16px" }}>
                Es obligatoria y no se puede eliminar — es la portada de la historia.
              </p>
              <HistoriaBloqueEditor
                key={portada.id}
                historiaId={historia.id}
                bloque={portada}
                titulo="Portada"
                esPortada
                canMoveUp={false}
                canMoveDown={false}
                onChanged={onChanged}
                onDraft={handleDraft}
                onRemove={() => {}}
                onMove={() => {}}
              />
            </div>
          )}

          {bloqueActual && (
            <div className="card">
              <h2 style={{ margin: "0 0 4px", fontSize: 16 }}>Bloque {indice + 1}</h2>
              <p className="cell-muted" style={{ fontSize: 12, margin: "0 0 16px" }}>
                Mismos campos que la portada — se muestran en este orden dentro de la historia.
              </p>
              <HistoriaBloqueEditor
                key={bloqueActual.id}
                historiaId={historia.id}
                bloque={bloqueActual}
                titulo={`Bloque ${indice + 1}`}
                esPortada={false}
                canMoveUp={indice > 0}
                canMoveDown={indice < extraBloques.length - 1}
                onChanged={onChanged}
                onDraft={handleDraft}
                onRemove={() => handleRemoveBloque(bloqueActual.id)}
                onMove={(direction) => handleMoveBloque(bloqueActual.id, direction)}
              />
            </div>
          )}

          {seccionActual === "home" && <HistoriaHomeImageEditor historia={historia} onChanged={onChanged} />}
          {seccionActual === "sugerencia" && <HistoriaSugerenciaEditor historia={historia} onChanged={onChanged} />}
          {seccionActual === "relacionadas" && <RelacionadasPanel historia={historia} onChanged={onChanged} />}
        </div>

        <div className="historia-ed-preview">
          <HistoriaVistaPrevia historia={historiaVistaPrevia} />
        </div>
      </div>
    </div>
  );
}

/** Título, dirección y categorías: cada campo se guarda solo al salir de él (las categorías, al marcarlas). */
function DatosPanel({ historia, onChanged }: { historia: HistoriaDetalle; onChanged: () => void }) {
  const { run } = useGuardado();
  const [titulo, setTitulo] = useState(historia.titulo);
  const [slug, setSlug] = useState(historia.slug);
  const [categorias, setCategorias] = useState<HistoriaCategoria[]>(historia.categorias.map((c) => c.categoria));

  async function guardar(patch: Parameters<typeof updateHistoria>[1]) {
    if (await run(() => updateHistoria(historia.id, patch))) onChanged();
  }

  function guardarTitulo() {
    if (!titulo.trim()) {
      setTitulo(historia.titulo);
      return;
    }
    if (titulo !== historia.titulo) void guardar({ titulo });
  }

  function guardarSlug() {
    if (slug === historia.slug) return;
    if (!SLUG_VALIDO.test(slug)) {
      void run(async () => {
        throw new Error("La dirección solo puede tener letras minúsculas, números y guiones (ej: mi-historia).");
      });
      return;
    }
    void guardar({ slug });
  }

  function toggleCategoria(value: HistoriaCategoria) {
    const next = categorias.includes(value) ? categorias.filter((c) => c !== value) : [...categorias, value];
    if (next.length === 0) {
      void run(async () => {
        throw new Error("La historia necesita al menos una categoría.");
      });
      return;
    }
    setCategorias(next);
    void guardar({ categorias: next });
  }

  return (
    <div className="card">
      <h2 style={{ margin: "0 0 16px", fontSize: 16 }}>Datos</h2>
      <div className="form-grid">
        <div>
          <label>Título</label>
          <input className="field" value={titulo} onChange={(e) => setTitulo(e.target.value)} onBlur={guardarTitulo} required />
        </div>
        <div>
          <label>Dirección (slug)</label>
          <input className="field" value={slug} onChange={(e) => setSlug(e.target.value)} onBlur={guardarSlug} required />
          <div className="cell-muted" style={{ fontSize: 12, marginTop: 6 }}>/historias/{slug}</div>
        </div>
        <div>
          <label>Categorías</label>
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
      </div>
    </div>
  );
}

function RelacionadasPanel({ historia, onChanged }: { historia: HistoriaDetalle; onChanged: () => void }) {
  const { run } = useGuardado();
  const [relacionadaSearch, setRelacionadaSearch] = useState("");
  const [todasHistorias, setTodasHistorias] = useState<HistoriaResumen[] | null>(null);
  const [addingRelacionadaId, setAddingRelacionadaId] = useState<string | null>(null);

  useEffect(() => {
    getHistoriasAdmin().then(setTodasHistorias).catch(() => setTodasHistorias([]));
  }, []);

  async function handleAddRelacionada(relacionadaId: string) {
    setAddingRelacionadaId(relacionadaId);
    try {
      if (await run(() => addHistoriaRelacionada(historia.id, relacionadaId))) {
        setRelacionadaSearch("");
        onChanged();
      }
    } finally {
      setAddingRelacionadaId(null);
    }
  }

  async function handleRemoveRelacionada(relacionadaId: string) {
    if (await run(() => removeHistoriaRelacionada(historia.id, relacionadaId))) onChanged();
  }

  const relacionadaIds = useMemo(() => new Set(historia.relacionadas.map((r) => r.historiaB.id)), [historia]);
  const searchResults = useMemo(() => {
    if (!todasHistorias || relacionadaSearch.trim().length < 2) return [];
    const q = relacionadaSearch.trim().toLowerCase();
    return todasHistorias
      .filter((h) => h.id !== historia.id && !relacionadaIds.has(h.id))
      .filter((h) => contieneBusqueda(h.titulo, q))
      .slice(0, 8);
  }, [todasHistorias, relacionadaSearch, relacionadaIds, historia.id]);

  return (
    <div className="card">
      <h2 style={{ margin: "0 0 4px", fontSize: 16 }}>Historias relacionadas</h2>
      <p className="cell-muted" style={{ fontSize: 12, margin: "0 0 16px" }}>
        Manual y recíproco: si agregás una acá, esta historia también aparece como relacionada en esa otra. Sin ninguna, ese bloque no
        se muestra en la página pública.
      </p>

      {historia.relacionadas.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
          {historia.relacionadas.map((r) => (
            <span
              key={r.historiaB.id}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
                padding: "6px 10px",
                borderRadius: 999,
                border: "1px solid var(--line)",
                fontSize: 12.5,
              }}
            >
              {r.historiaB.titulo}
              <button
                type="button"
                className="action-btn danger"
                onClick={() => handleRemoveRelacionada(r.historiaB.id)}
                title="Quitar relación"
                style={{ width: 18, height: 18, padding: 0, fontSize: 11, lineHeight: 1, borderRadius: "50%" }}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}

      <div style={{ position: "relative", maxWidth: 360 }}>
        <input
          className="field"
          value={relacionadaSearch}
          onChange={(e) => setRelacionadaSearch(e.target.value)}
          placeholder="Buscar historia por título..."
        />
        {searchResults.length > 0 && (
          <div
            style={{
              position: "absolute",
              top: "100%",
              left: 0,
              right: 0,
              zIndex: 10,
              background: "var(--surface, #fff)",
              border: "1px solid var(--line)",
              borderRadius: 8,
              marginTop: 4,
              maxHeight: 220,
              overflowY: "auto",
            }}
          >
            {searchResults.map((h) => (
              <button
                key={h.id}
                type="button"
                disabled={addingRelacionadaId === h.id}
                onClick={() => handleAddRelacionada(h.id)}
                style={{
                  display: "block",
                  width: "100%",
                  textAlign: "left",
                  padding: "8px 12px",
                  fontSize: 13,
                  background: "none",
                  border: "none",
                  cursor: "pointer",
                }}
              >
                {h.titulo}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
