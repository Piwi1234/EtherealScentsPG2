"use client";
import { contieneBusqueda } from "../../../../../lib/busqueda";

import { use, useCallback, useEffect, useMemo, useRef, useState } from "react";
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

type Arrastre = {
  encima: boolean;
  onStart: () => void;
  onOver: () => void;
  onDrop: () => void;
  onEnd: () => void;
};

function ItemLista({
  activo,
  estado,
  onClick,
  children,
  arrastre,
}: {
  activo: boolean;
  estado: Estado;
  onClick: () => void;
  children: React.ReactNode;
  /** Si viene, el ítem se puede arrastrar para cambiar el orden. */
  arrastre?: Arrastre;
}) {
  const boton = (
    <button type="button" className={`historia-ed-item${activo ? " is-active" : ""}`} aria-current={activo ? "true" : undefined} onClick={onClick}>
      {arrastre && <span className="historia-ed-handle" aria-hidden="true">⋮⋮</span>}
      <span className={`historia-ed-dot historia-ed-dot-${estado}`} aria-hidden="true" />
      <span className="historia-ed-item-label">{children}</span>
    </button>
  );
  if (!arrastre) return boton;
  return (
    <div
      className={`historia-ed-row${arrastre.encima ? " is-over" : ""}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        e.dataTransfer.setData("text/plain", "bloque");
        arrastre.onStart();
      }}
      onDragOver={(e) => {
        e.preventDefault();
        arrastre.onOver();
      }}
      onDrop={(e) => {
        e.preventDefault();
        arrastre.onDrop();
      }}
      onDragEnd={arrastre.onEnd}
    >
      {boton}
    </div>
  );
}

/** Lo que conviene revisar antes de publicar. Son avisos: no impiden publicar. */
function Checklist({ historia, onIr }: { historia: HistoriaDetalle; onIr: (s: Seccion) => void }) {
  const portada = historia.bloques.find((b) => b.orden === 0) ?? historia.bloques[0];
  const extra = historia.bloques.filter((b) => b.orden !== 0).sort((a, b) => a.orden - b.orden);
  const items: { ok: boolean; texto: string; ir?: Seccion }[] = [
    { ok: true, texto: "Título y categorías" },
    { ok: Boolean((portada?.texto1 ?? "").trim() || (portada?.texto4 ?? "").trim()), texto: "Portada con texto", ir: "portada" },
    { ok: Boolean(portada?.imageUrl), texto: "Portada con imagen", ir: "portada" },
    ...extra.map((b, i) => ({ ok: estadoBloque(b) === "ok", texto: `Bloque ${i + 1} con texto e imagen`, ir: `bloque:${b.id}` as Seccion })),
    { ok: Boolean(historia.homeImageUrl), texto: "Imagen propia para el Home (opcional)", ir: "home" },
  ];
  const listos = items.filter((i) => i.ok).length;

  return (
    <div className="card" style={{ padding: 14 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
        <h2 style={{ margin: 0, fontSize: 14 }}>Antes de publicar</h2>
        <span className={`badge${listos === items.length ? "" : " badge-muted"}`}>
          {listos} de {items.length}
        </span>
      </div>
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8, fontSize: 12.5 }}>
        {items.map((it, i) => (
          <li key={i} style={{ display: "flex", gap: 8 }}>
            <span aria-hidden="true" style={{ color: it.ok ? "#7fd8a6" : "#e8b866", width: 12 }}>{it.ok ? "✓" : "!"}</span>
            <span>
              <span className="sr-only">{it.ok ? "Listo: " : "Falta: "}</span>
              {it.texto}
              {!it.ok && it.ir && (
                <>
                  {" "}
                  <button type="button" className="link-button" style={{ fontSize: 12.5 }} onClick={() => onIr(it.ir!)}>
                    Ir
                  </button>
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
      <p className="cell-muted" style={{ fontSize: 11.5, margin: "10px 0 0" }}>Son avisos, no impiden publicar.</p>
    </div>
  );
}

function HistoriaEditor({ historia, onChanged }: { historia: HistoriaDetalle; onChanged: () => void }) {
  const router = useRouter();
  const { run } = useGuardado();

  const [seccion, setSeccion] = useState<Seccion>("portada");
  const [addingBloque, setAddingBloque] = useState(false);
  const [arrastrando, setArrastrando] = useState<string | null>(null);
  const origenArrastre = useRef<string | null>(null);
  const [encima, setEncima] = useState<string | null>(null);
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

  /** Sube o baja un bloque varias posiciones (el API mueve de a una). */
  async function moverBloque(bloqueId: string, direction: "up" | "down", pasos: number) {
    for (let i = 0; i < pasos; i++) await moveHistoriaBloque(historia.id, bloqueId, direction);
  }

  /** Arrastrar un bloque sobre otro lo deja en la posición de ese. */
  async function handleSoltar(destinoId: string) {
    const origenId = origenArrastre.current;
    origenArrastre.current = null;
    setArrastrando(null);
    setEncima(null);
    if (!origenId || origenId === destinoId) return;
    const desde = extraBloques.findIndex((b) => b.id === origenId);
    const hasta = extraBloques.findIndex((b) => b.id === destinoId);
    if (desde < 0 || hasta < 0) return;
    if (await run(() => moverBloque(origenId, hasta < desde ? "up" : "down", Math.abs(hasta - desde)))) onChanged();
  }

  /** Copia los textos del bloque en uno nuevo, justo debajo del original. Las imágenes no se copian. */
  async function handleDuplicarBloque(bloque: HistoriaBloque, posicion: number) {
    let nuevoId: string | null = null;
    const ok = await run(async () => {
      const nuevo = await addHistoriaBloque(historia.id, {
        texto1: bloque.texto1 ?? undefined,
        texto2: bloque.texto2 ?? undefined,
        texto3: bloque.texto3 ?? undefined,
        texto4: bloque.texto4 ?? undefined,
      });
      nuevoId = nuevo.id;
      // Se crea al final: se sube hasta quedar justo después del original.
      await moverBloque(nuevo.id, "up", extraBloques.length - (posicion + 1));
    });
    if (ok) {
      onChanged();
      if (nuevoId) setSeccion(`bloque:${nuevoId}`);
    }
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
        <div className="historia-ed-side">
        <nav className="card historia-ed-nav" aria-label="Estructura de la historia">
          <div className="historia-ed-side-title">Estructura</div>
          <ItemLista activo={seccionActual === "datos"} estado="ok" onClick={() => setSeccion("datos")}>
            Datos
          </ItemLista>
          <ItemLista activo={seccionActual === "portada"} estado={estadoBloque(portada)} onClick={() => setSeccion("portada")}>
            Portada
          </ItemLista>
          {extraBloques.map((b, i) => (
            <ItemLista
              key={b.id}
              activo={seccionActual === `bloque:${b.id}`}
              estado={estadoBloque(b)}
              onClick={() => setSeccion(`bloque:${b.id}`)}
              arrastre={{
                encima: encima === b.id && arrastrando !== null && arrastrando !== b.id,
                onStart: () => {
                  origenArrastre.current = b.id;
                  setArrastrando(b.id);
                },
                onOver: () => setEncima(b.id),
                onDrop: () => void handleSoltar(b.id),
                onEnd: () => {
                  setArrastrando(null);
                  setEncima(null);
                },
              }}
            >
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
        <Checklist historia={historia} onIr={setSeccion} />
        </div>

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
                onDuplicate={() => void handleDuplicarBloque(bloqueActual, indice)}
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
