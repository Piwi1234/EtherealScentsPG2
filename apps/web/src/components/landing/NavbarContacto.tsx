"use client";

import { useEffect, useRef, useState } from "react";
import { API_ORIGIN, apiGet } from "../../lib/api";
import { productImageSrc } from "../../lib/catalog-display";
import type { ContactoInfo, RedSocial } from "../../lib/types";

function redLogoSrc(logoUrl: string | null): string | null {
  if (!logoUrl) return null;
  return logoUrl.startsWith("http") ? logoUrl : `${API_ORIGIN}${logoUrl}`;
}

function waLink(tel: string): string {
  return `https://wa.me/${tel.replace(/\D/g, "")}`;
}

/** Redes y teléfonos del sitio (mismos endpoints que el footer). */
export function useNavbarContacto() {
  const [redes, setRedes] = useState<RedSocial[]>([]);
  const [contacto, setContacto] = useState<ContactoInfo | null>(null);
  useEffect(() => {
    apiGet<RedSocial[]>("/redes-sociales").then(setRedes).catch(() => {});
    apiGet<ContactoInfo>("/settings/contacto-info").then(setContacto).catch(() => {});
  }, []);
  return {
    redes: redes.filter((r) => redLogoSrc(r.logoUrl)),
    telefonos: (contacto?.telefonos ?? []).map((tel, i) => ({ tel, nombre: contacto?.telefonoNombres?.[i]?.trim() || tel })),
    whatsappLogo: productImageSrc(contacto?.whatsappLogoUrl ?? null),
  };
}

type Datos = ReturnType<typeof useNavbarContacto>;

function IconoWhatsapp({ logo }: { logo: string | null }) {
  if (logo) return <img className="navbar-wa-logo" src={logo} alt="" decoding="async" />;
  return (
    <svg className="navbar-wa-logo" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3a9 9 0 0 0-7.7 13.6L3 21l4.5-1.2A9 9 0 1 0 12 3z" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <path d="M9 8.5c.3 2.7 2.8 5.2 5.7 6.2l1.3-1.4-2-1-1 .8c-.9-.4-1.7-1.2-2.1-2.1l.8-1-1-2z" fill="currentColor" />
    </svg>
  );
}

function Redes({ redes, grande }: { redes: Datos["redes"]; grande?: boolean }) {
  return (
    <>
      {redes.map((red) => (
        <a
          key={red.id}
          className={`navbar-red${grande ? " navbar-red--grande" : ""}`}
          href={red.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={red.nombre}
          title={red.nombre}
        >
          <img src={redLogoSrc(red.logoUrl)!} alt="" loading="lazy" decoding="async" />
        </a>
      ))}
    </>
  );
}

function Numeros({ telefonos, logo }: { telefonos: Datos["telefonos"]; logo: string | null }) {
  return (
    <>
      {telefonos.map(({ tel, nombre }) => (
        <a key={tel} className="navbar-wa-fila" href={waLink(tel)} target="_blank" rel="noopener noreferrer">
          <span className="navbar-wa-fila-icono"><IconoWhatsapp logo={logo} /></span>
          <span className="navbar-wa-fila-numero">{nombre}</span>
          <span className="navbar-wa-fila-accion">Chatear →</span>
        </a>
      ))}
    </>
  );
}

/** Desktop: íconos de redes + botón de WhatsApp con desplegable. Con un solo número va directo al chat. */
export function NavbarContactoDesktop({ datos }: { datos: Datos }) {
  const { redes, telefonos, whatsappLogo } = datos;
  const [abierto, setAbierto] = useState(false);
  const raiz = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!abierto) return;
    function fuera(e: MouseEvent) {
      if (raiz.current && !raiz.current.contains(e.target as Node)) setAbierto(false);
    }
    function tecla(e: KeyboardEvent) {
      if (e.key === "Escape") setAbierto(false);
    }
    document.addEventListener("mousedown", fuera);
    document.addEventListener("keydown", tecla);
    return () => {
      document.removeEventListener("mousedown", fuera);
      document.removeEventListener("keydown", tecla);
    };
  }, [abierto]);

  if (redes.length === 0 && telefonos.length === 0) return null;

  return (
    <div className="navbar-contacto">
      <Redes redes={redes} />
      {redes.length > 0 && telefonos.length > 0 && <span className="navbar-contacto-sep" />}
      {telefonos.length === 1 && (
        <a className="navbar-wa-boton" href={waLink(telefonos[0].tel)} target="_blank" rel="noopener noreferrer" aria-label={`WhatsApp ${telefonos[0].nombre}`}>
          <IconoWhatsapp logo={whatsappLogo} />
          <span>WhatsApp</span>
        </a>
      )}
      {telefonos.length > 1 && (
        <div className="navbar-wa" ref={raiz}>
          <button
            type="button"
            className="navbar-wa-boton"
            aria-haspopup="true"
            aria-expanded={abierto}
            onClick={() => setAbierto((v) => !v)}
          >
            <IconoWhatsapp logo={whatsappLogo} />
            <span>WhatsApp</span>
            <svg className={`navbar-wa-flecha${abierto ? " navbar-wa-flecha--abierta" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          {abierto && (
            <div className="navbar-wa-menu" role="menu">
              <p className="navbar-wa-menu-titulo">Escríbenos por WhatsApp</p>
              <Numeros telefonos={telefonos} logo={whatsappLogo} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Menú mobile: acordeón de WhatsApp + redes al pie. */
export function NavbarContactoMobile({ datos }: { datos: Datos }) {
  const { redes, telefonos, whatsappLogo } = datos;
  const [abierto, setAbierto] = useState(false);
  if (redes.length === 0 && telefonos.length === 0) return null;
  return (
    <div className="navbar-contacto-mobile">
      {telefonos.length === 1 && (
        <a className="navbar-wa-fila" href={waLink(telefonos[0].tel)} target="_blank" rel="noopener noreferrer">
          <span className="navbar-wa-fila-icono"><IconoWhatsapp logo={whatsappLogo} /></span>
          <span className="navbar-wa-fila-numero">{telefonos[0].nombre}</span>
          <span className="navbar-wa-fila-accion">Chatear →</span>
        </a>
      )}
      {telefonos.length > 1 && (
        <>
          <button type="button" className="navbar-wa-acordeon" aria-expanded={abierto} onClick={() => setAbierto((v) => !v)}>
            <IconoWhatsapp logo={whatsappLogo} />
            <span>Escríbenos por WhatsApp</span>
            <svg className={`navbar-wa-flecha${abierto ? " navbar-wa-flecha--abierta" : ""}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="m6 9 6 6 6-6" />
            </svg>
          </button>
          {abierto && <div className="navbar-wa-lista"><Numeros telefonos={telefonos} logo={whatsappLogo} /></div>}
        </>
      )}
      {redes.length > 0 && (
        <div className="navbar-redes-mobile">
          <Redes redes={redes} grande />
        </div>
      )}
    </div>
  );
}
