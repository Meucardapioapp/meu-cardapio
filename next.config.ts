import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs/config";

// A Content-Security-Policy (CSP) é gerada no proxy.ts, com um nonce novo a
// cada acesso (bem mais forte que uma CSP fixa). Aqui ficam só os cabeçalhos
// fixos de segurança — NÃO duplicar a CSP aqui, para não conflitar com a do
// proxy.ts (que é a que vale nas páginas).
const cabecalhosSeguranca = [
  // Força HTTPS por 2 anos
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  // Impede outro site de exibir o painel dentro de um iframe (clickjacking)
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(self), payment=(self), usb=(), interest-cohort=()" },
  // Outra aba aberta por link não consegue controlar o painel
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "X-Permitted-Cross-Domain-Policies", value: "none" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: cabecalhosSeguranca },
      // Painel e APIs nunca ficam em cache compartilhado
      {
        source: "/api/:path*",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
    ];
  },
};

// Envolve o config com o Sentry (monitor de erros). O upload dos mapas de
// código só acontece se SENTRY_AUTH_TOKEN existir — sem ele, o build segue
// normal e os erros continuam sendo capturados (a DSN é lida em runtime).
export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: !process.env.CI,
  widenClientFileUpload: true,
});
