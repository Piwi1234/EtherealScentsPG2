"use client";

import { useEffect, useMemo, useState } from "react";
import { contieneBusqueda } from "../../../lib/busqueda";
import Link from "next/link";
import {
  API_ORIGIN,
  ApiError,
  clearHistoriaDestacada,
  deleteHistoria,
  getHistoriaDestacada,
  getHistoriasAdmin,
  moveHistoria,
  setHistoriaDestacada,
  updateHistoria,
} from "../../../lib/api";
import type { HistoriaResumen } from "../../../lib/types";

const CATEGORIA_LABELS: Record<string, string> = {
  CASAS: "Casas",
  PERFUMISTAS: "Perfumistas",
  INGREDIENTES: "Ingredientes",
  FRAGANCIAS: "Fragancias",
  APRENDE: "Aprende",
};

function imgSrc(url: string | null): string | null {
  if (!url) return null;
  return url.startsWith("http") ? url : `${API_ORIGIN}${url}`;
}

export default function HistoriasPage() {
  const [historias, setHistorias] = useState<HistoriaResumen[] | null>(null);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [filtroEstado, setFiltroEstado] = useState<"todas" | "publicadas" | "borradores">("todas");
  // Null = ninguna marcada a mano (ambas pantallas públicas caen a la más reciente publicada) — no
  // hay forma de leerlo desde /historias/admin, así que se pide aparte a /historias/destacada.
  const [destacadaId, setDestacadaId] = useState<string | null | undefined>(undefined);

  function load() {
    setError("");
    Promise.all([getHistoriasAdmin(), getHistoriaDestacada()])
      .then(([list, destacada]) => {
        setHistorias(list);
        setDestacadaId(destacada?.id ?? null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }

  useEffect(load, []);

  async function handleDelete(historia: HistoriaResumen) {
    if (!confirm(`¿Eliminar la historia "${historia.titulo}"? Se borran también sus bloques e imágenes.`)) return;
    setBusyId(historia.id);
    try {
      await deleteHistoria(historia.id);
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  async function handleTogglePublicada(historia: HistoriaResumen) {
    setBusyId(historia.id);
    setError("");
    try {
      await updateHistoria(historia.id, { publicada: !historia.publicada });
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  async function handleMove(historia: HistoriaResumen, direction: "up" | "down") {
    setBusyId(historia.id);
    try {
      await moveHistoria(historia.id, direction);
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleDestacada(historia: HistoriaResumen) {
    setBusyId(historia.id);
    try {
      if (destacadaId === historia.id) {
        await clearHistoriaDestacada();
      } else {
        await setHistoriaDestacada(historia.id);
      }
      load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  }

  // Con búsqueda o filtro activo el orden manual no se puede tocar: las flechas moverían respecto de una lista parcial.
  const filtrando = busqueda.trim() !== "" || filtroEstado !== "todas";
  const visibles = useMemo(() => {
    if (!historias) return [];
    return historias.filter(
      (h) =>
        (filtroEstado === "todas" || (filtroEstado === "publicadas" ? h.publicada : !h.publicada)) &&
        (busqueda.trim() === "" || contieneBusqueda(h.titulo, busqueda.trim().toLowerCase())),
    );
  }, [historias, busqueda, filtroEstado]);

  return (
    <div className="card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 20 }}>Historias</h1>
          <p className="cell-muted" style={{ fontSize: 12.5, margin: "4px 0 0" }}>
            Alimenta /historias y el bloque &quot;Última historia&quot; del home. La destacada (★) se
            marca a mano; sin ninguna marcada, se usa la publicada más reciente.
          </p>
        </div>
        <Link href="/dashboard/historias/new" className="btn-cta">
          <span className="btn-cta-icon">+</span> Nueva historia
        </Link>
      </div>

      {error && <p className="error-text" role="alert">{error}</p>}
      {!historias && !error && <p>Cargando...</p>}
      {historias && historias.length === 0 && <p>No hay historias todavía.</p>}

      {historias && historias.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", marginBottom: 14 }}>
          <input
            className="field"
            style={{ maxWidth: 280 }}
            value={busqueda}
            onChange={(e) => setBusqueda(e.target.value)}
            placeholder="Buscar por título..."
            aria-label="Buscar historia por título"
          />
          <div role="group" aria-label="Filtrar por estado" style={{ display: "inline-flex", border: "1px solid var(--line, #3a3e55)", borderRadius: 8, overflow: "hidden" }}>
            {(["todas", "publicadas", "borradores"] as const).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filtroEstado === f}
                onClick={() => setFiltroEstado(f)}
                style={{
                  padding: "7px 12px",
                  fontSize: 12.5,
                  fontFamily: "inherit",
                  border: "none",
                  cursor: "pointer",
                  color: filtroEstado === f ? "#13112a" : "inherit",
                  background: filtroEstado === f ? "var(--color-accent, #9184d9)" : "transparent",
                  fontWeight: filtroEstado === f ? 600 : 400,
                }}
              >
                {f === "todas" ? "Todas" : f === "publicadas" ? "Publicadas" : "Borradores"}
              </button>
            ))}
          </div>
          {filtrando && <span className="cell-muted" style={{ fontSize: 12.5 }}>{visibles.length} de {historias.length} · el orden se cambia sin filtros</span>}
        </div>
      )}
      {historias && historias.length > 0 && visibles.length === 0 && <p className="cell-muted">Ninguna historia coincide.</p>}

      {historias && visibles.length > 0 && (
        <table className="table table-minimal table-compact">
          <thead>
            <tr>
              <th></th>
              <th>Título</th>
              <th>Categorías</th>
              <th>Estado</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {visibles.map((historia, index) => {
              const portada = historia.bloques[0];
              const src = imgSrc(portada?.imageUrl ?? null);
              const busy = busyId === historia.id;
              return (
                <tr key={historia.id}>
                  <td style={{ width: 56 }}>
                    <div
                      style={{
                        width: 44,
                        height: 44,
                        borderRadius: 8,
                        overflow: "hidden",
                        background: "var(--es-navy-100, #e8ecf4)",
                      }}
                    >
                      {src && <img src={src} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />}
                    </div>
                  </td>
                  <td className="cell-primary">
                    {historia.titulo}
                    {destacadaId === historia.id && (
                      <span className="cell-muted" style={{ marginLeft: 8, fontSize: 11 }}>★ Destacada</span>
                    )}
                  </td>
                  <td className="cell-muted">
                    {historia.categorias.map((c) => CATEGORIA_LABELS[c.categoria]).join(" · ") || "—"}
                  </td>
                  <td>
                    <span className={`badge${historia.publicada ? "" : " badge-muted"}`}>
                      {historia.publicada ? "Publicada" : "Borrador"}
                    </span>
                  </td>
                  <td>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="action-btn"
                        disabled={busy || filtrando || index === 0}
                        onClick={() => handleMove(historia, "up")}
                        aria-label="Mover antes"
                        title="Mover antes"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        className="action-btn"
                        disabled={busy || filtrando || index === historias.length - 1}
                        onClick={() => handleMove(historia, "down")}
                        aria-label="Mover después"
                        title="Mover después"
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        className="action-btn"
                        disabled={busy}
                        onClick={() => handleToggleDestacada(historia)}
                        title={destacadaId === historia.id ? "Quitar como destacada" : "Marcar como destacada"}
                      >
                        {destacadaId === historia.id ? "★" : "☆"}
                      </button>
                      <button type="button" className="action-btn" disabled={busy} onClick={() => handleTogglePublicada(historia)}>
                        {historia.publicada ? "Pasar a borrador" : "Publicar"}
                      </button>
                      <Link href={`/dashboard/historias/${historia.id}/edit`} className="action-btn">
                        Editar
                      </Link>
                      <button type="button" className="action-btn danger" disabled={busy} onClick={() => handleDelete(historia)}>
                        Eliminar
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
