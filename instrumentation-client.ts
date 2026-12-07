// Configuração do Sentry no navegador (painel do dono e cardápio do cliente).
import * as Sentry from "@sentry/nextjs";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  // Só ativa quando a DSN estiver configurada. Até lá fica inerte e não quebra nada.
  enabled: !!process.env.NEXT_PUBLIC_SENTRY_DSN,
  tracesSampleRate: 0.1,
  sendDefaultPii: false,
});

// Permite ao Sentry acompanhar as trocas de página do App Router.
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
