"use client";

import { useEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";
import { evaluarMedida, textoMedida, type Medida } from "./medidas";

const TIPOS = "image/jpeg,image/png,image/webp,image/gif";

/** Caja para subir imágenes: clic para elegir o arrastrar archivos encima (varios a la vez si `multiple`). */
export function ZonaSubida({
  onFiles,
  multiple = false,
  disabled = false,
  compact = false,
  children,
}: {
  onFiles: (files: File[]) => void;
  multiple?: boolean;
  disabled?: boolean;
  compact?: boolean;
  children: ReactNode;
}) {
  const [sobre, setSobre] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function esArchivo(e: DragEvent) {
    return Array.from(e.dataTransfer.types).includes("Files");
  }

  function soltar(e: DragEvent) {
    if (!esArchivo(e)) return;
    e.preventDefault();
    setSobre(false);
    if (disabled) return;
    const archivos = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/"));
    if (archivos.length > 0) onFiles(multiple ? archivos : archivos.slice(0, 1));
  }

  return (
    <div
      className={`gi-drop${sobre ? " is-over" : ""}${compact ? " gi-drop--compact" : ""}`}
      onDragOver={(e) => {
        if (!esArchivo(e)) return;
        e.preventDefault();
        setSobre(true);
      }}
      onDragLeave={() => setSobre(false)}
      onDrop={soltar}
    >
      <button type="button" className="gi-drop-btn" disabled={disabled} onClick={() => inputRef.current?.click()}>
        {children}
      </button>
      <input
        ref={inputRef}
        type="file"
        accept={TIPOS}
        multiple={multiple}
        hidden
        disabled={disabled}
        onChange={(e) => {
          const archivos = Array.from(e.target.files ?? []);
          if (archivos.length > 0) onFiles(archivos);
          e.target.value = "";
        }}
      />
    </div>
  );
}

/** Miniatura que mide la imagen real al cargarla y avisa si está por debajo de la medida recomendada. */
export function ImagenConMedida({
  src,
  alt,
  medida,
  style,
}: {
  src: string;
  alt: string;
  medida: Medida;
  style?: CSSProperties;
}) {
  const [dim, setDim] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => setDim(null), [src]);
  const ev = dim ? evaluarMedida(dim.w, dim.h, medida) : null;
  return (
    <div className="gi-thumb-wrap">
      <div className="gi-thumb" style={style}>
        <img src={src} alt={alt} onLoad={(e) => setDim({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />
      </div>
      <span className={`gi-medida${ev ? ` gi-medida--${ev.nivel}` : ""}`} title={`Recomendado: ${textoMedida(medida)} o más`}>
        {ev ? `${ev.nivel === "ok" ? "✓" : "⚠"} ${ev.texto}` : "…"}
      </span>
    </div>
  );
}
