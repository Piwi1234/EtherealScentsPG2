"use client";

import { useEffect } from "react";

/** Registra el service worker que hace instalable la app. Solo en producción, para no interferir con el desarrollo. */
export function RegistrarServiceWorker() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  return null;
}
