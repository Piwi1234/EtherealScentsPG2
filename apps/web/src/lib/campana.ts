"use client";

import { useEffect, useState } from "react";
import { getCampanaActiva } from "./api";
import type { TemaCampana } from "./types";

/** Campaña activa ahora mismo en la tienda (ej. Black Friday): su nombre y sus fechas. */
export type CampanaActiva = { nombre: string; descripcion: string | null; tema: TemaCampana; envoltorioRegalo: boolean; inicio: string; fin: string };

/** Los temas que se pueden elegir al crear o editar una campaña. */
export const TEMAS_CAMPANA: { valor: TemaCampana; nombre: string; detalle: string }[] = [
  { valor: "ESTANDAR", nombre: "Estándar", detalle: "Oscuro y dorado de siempre" },
  { valor: "NOCHE_DE_INVIERNO", nombre: "Noche de invierno", detalle: "Navidad: azul marino, nieve y estrella" },
  { valor: "ANO_NUEVO", nombre: "Año Nuevo", detalle: "Medianoche dorada: fuegos artificiales y confeti" },
  { valor: "DIA_DE_LA_MADRE", nombre: "Día de la Madre", detalle: "Jardín de peonías: pétalos y flores" },
  { valor: "SAN_VALENTIN", nombre: "San Valentín", detalle: "Terciopelo rojo: corazones que suben" },
  { valor: "DIA_DE_LA_MUJER", nombre: "Día de la Mujer", detalle: "Lila violeta: mariposas" },
  { valor: "DIA_DEL_PADRE", nombre: "Día del Padre", detalle: "Noche de cuero: humo y cobre" },
  { valor: "BLACK_FRIDAY", nombre: "Black Friday", detalle: "Neón nocturno: luces fucsia y cian" },
  { valor: "HALLOWEEN", nombre: "Halloween", detalle: "Bruma y ámbar: luna y murciélagos" },
  { valor: "CARNAVAL", nombre: "Carnaval", detalle: "Máscaras, confeti y serpentinas" },
];

/** Clase que le da a una sección de la tienda los colores y adornos del tema de la campaña ("" = el estándar). */
export const claseTemaCampana = (c: Pick<CampanaActiva, "tema"> | null | undefined): string => (c ? (CLASE_TEMA[c.tema] ?? "") : "");

const CLASE_TEMA: Record<TemaCampana, string> = {
  ESTANDAR: "",
  NOCHE_DE_INVIERNO: "campana-tema--invierno",
  ANO_NUEVO: "campana-tx campana-tx--ano-nuevo",
  DIA_DE_LA_MADRE: "campana-tx campana-tx--madre campana-tx--claro",
  SAN_VALENTIN: "campana-tx campana-tx--valentin",
  DIA_DE_LA_MUJER: "campana-tx campana-tx--mujer campana-tx--claro",
  DIA_DEL_PADRE: "campana-tx campana-tx--padre",
  BLACK_FRIDAY: "campana-tx campana-tx--bf",
  HALLOWEEN: "campana-tx campana-tx--halloween",
  CARNAVAL: "campana-tx campana-tx--carnaval",
};

/** ¿La campaña tiene tema (adornos propios)? false = el estándar. */
export const campanaConTema = (c: Pick<CampanaActiva, "tema"> | null | undefined): boolean => Boolean(c) && c!.tema !== "ESTANDAR";

/** El texto de la campaña en la tienda: el que se le puso o, si no, el de siempre. */
export const DESCRIPCION_CAMPANA_POR_DEFECTO = "Las mejores ofertas del año, hasta agotar stock.";
export const descripcionCampana = (c: Pick<CampanaActiva, "descripcion">): string => c.descripcion?.trim() || DESCRIPCION_CAMPANA_POR_DEFECTO;

const TTL_MS = 30_000;
let cache: { at: number; valor: CampanaActiva | null } | null = null;
let pendiente: Promise<CampanaActiva | null> | null = null;

/** Una sola consulta compartida por todos los componentes que piden la campaña (navbar y home), con un caché corto. */
function cargar(): Promise<CampanaActiva | null> {
  if (cache && Date.now() - cache.at < TTL_MS) return Promise.resolve(cache.valor);
  if (!pendiente) {
    pendiente = getCampanaActiva()
      .then((r) => (r.activa ? { nombre: r.nombre, descripcion: r.descripcion, tema: r.tema ?? "ESTANDAR", envoltorioRegalo: Boolean(r.envoltorioRegalo), inicio: r.inicio, fin: r.fin } : null))
      .catch(() => null)
      .then((valor) => {
        cache = { at: Date.now(), valor };
        pendiente = null;
        return valor;
      });
  }
  return pendiente;
}

/** La campaña activa (o null). Se apaga sola cuando llega su fin, sin recargar la página. */
export function useCampana(): CampanaActiva | null {
  const [campana, setCampana] = useState<CampanaActiva | null>(null);

  useEffect(() => {
    let vivo = true;
    cargar().then((valor) => vivo && setCampana(valor));
    return () => {
      vivo = false;
    };
  }, []);

  useEffect(() => {
    if (!campana) return;
    const falta = new Date(campana.fin).getTime() - Date.now();
    if (falta <= 0) {
      setCampana(null);
      return;
    }
    const t = setTimeout(() => {
      cache = null;
      setCampana(null);
    }, Math.min(falta, 2 ** 31 - 1));
    return () => clearTimeout(t);
  }, [campana]);

  return campana;
}

/** «16 al 30 de noviembre» (o «30 de noviembre al 2 de diciembre»), en la hora de la tienda. */
export function rangoCampana(inicio: string, fin: string): string {
  const fmt = (d: Date, mes: boolean) => d.toLocaleDateString("es-BO", { timeZone: "America/La_Paz", day: "numeric", ...(mes ? { month: "long" as const } : {}) });
  const i = new Date(inicio);
  const f = new Date(fin);
  const mismoMes = i.toLocaleDateString("es-BO", { timeZone: "America/La_Paz", month: "long", year: "numeric" }) === f.toLocaleDateString("es-BO", { timeZone: "America/La_Paz", month: "long", year: "numeric" });
  return mismoMes ? `${fmt(i, false)} al ${fmt(f, true)}` : `${fmt(i, true)} al ${fmt(f, true)}`;
}
