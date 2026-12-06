"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ApiError, apiPost } from "../../lib/api";
import { saveSession, type AuthUser } from "../../lib/auth";

function UserIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20c0-4.4 3.6-8 8-8s8 3.6 8 8" />
    </svg>
  );
}

function EyeIcon({ off }: { off: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" />
      <circle cx="12" cy="12" r="3" />
      {off && <path d="M3 3l18 18" />}
    </svg>
  );
}

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [verPassword, setVerPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  async function submit() {
    setLoading(true);
    setError("");
    try {
      const res = await apiPost<{ accessToken: string; refreshToken: string; usuario: AuthUser }>("/auth/login", { email, password });
      saveSession(res.accessToken, res.refreshToken, res.usuario);
      router.push("/dashboard");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setError("Credenciales inválidas.");
      } else {
        const message = e instanceof Error ? e.message : String(e);
        setError(`Error de conexión: ${message}`);
      }
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="login-page">
      <aside className="login-aside">
        <div className="login-brand">
          <img className="login-logo" src="/logo-e.png" alt="Ethereal Scents" />
          <span className="login-brand-name">Ethereal Scents</span>
        </div>
        <div className="login-aside-copy">
          <h2 className="login-aside-title">Panel de gestión</h2>
          <p className="login-aside-text">Inventario, ventas, compras y catálogo de la tienda, en un solo lugar.</p>
        </div>
        <div className="login-aside-foot">Acceso solo para el equipo</div>
      </aside>

      <main className="login-main">
        {/* <form> real + name/autocomplete: sin esto el llavero de iOS (y los gestores de contraseñas) no ofrecen guardar ni autocompletar. */}
        <form
          className="login-card"
          method="post"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <span className="login-eyebrow">Bienvenido</span>
          <h1 className="login-title">Iniciar sesión</h1>

          <div className="login-field">
            <label htmlFor="login-email" className="login-label">Email</label>
            <div className="login-control">
              <input
                id="login-email"
                name="email"
                type="email"
                autoComplete="username"
                inputMode="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="tu@correo.com"
              />
              <span className="login-field-icon">
                <UserIcon />
              </span>
            </div>
          </div>

          <div className="login-field">
            <label htmlFor="login-pass" className="login-label">Contraseña</label>
            <div className="login-control">
              <input
                id="login-pass"
                name="password"
                type={verPassword ? "text" : "password"}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Tu contraseña"
              />
              <button
                type="button"
                className="login-field-icon login-field-toggle"
                onClick={() => setVerPassword((v) => !v)}
                aria-label={verPassword ? "Ocultar contraseña" : "Mostrar contraseña"}
                aria-pressed={verPassword}
              >
                <EyeIcon off={verPassword} />
              </button>
            </div>
          </div>

          {error && <p className="login-error">{error}</p>}

          <button className="login-submit" type="submit" disabled={loading}>
            {loading ? "Ingresando..." : "Ingresar"}
          </button>
          <Link href="/" className="login-back">
            ← Volver a la tienda
          </Link>
        </form>
      </main>
    </div>
  );
}
