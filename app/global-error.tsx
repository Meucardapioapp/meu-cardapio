"use client";

// Captura erros graves que quebram a tela inteira, manda pro Sentry e mostra
// uma mensagem amigável em vez de uma tela em branco.
import * as Sentry from "@sentry/nextjs";
import { useEffect } from "react";

export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <html lang="pt-BR">
      <body
        style={{
          fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif",
          display: "grid",
          placeItems: "center",
          minHeight: "100vh",
          margin: 0,
          padding: "24px",
          textAlign: "center",
          background: "#faf7f6",
          color: "#241a1c",
        }}
      >
        <div style={{ maxWidth: "360px" }}>
          <h1 style={{ fontSize: "1.3rem", margin: "0 0 8px" }}>Algo deu errado</h1>
          <p style={{ color: "#6c5b5f", margin: "0 0 20px", lineHeight: 1.5 }}>
            Tivemos um problema inesperado. O erro já foi registrado. Tente recarregar a página.
          </p>
          <button
            onClick={() => window.location.reload()}
            style={{
              padding: "11px 20px",
              borderRadius: "12px",
              border: "none",
              background: "#4E0E20",
              color: "#fff",
              fontWeight: 600,
              fontSize: "0.95rem",
              cursor: "pointer",
            }}
          >
            Recarregar
          </button>
        </div>
      </body>
    </html>
  );
}
