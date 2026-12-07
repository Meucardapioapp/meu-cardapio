// Configuração do Sentry no runtime "edge" (o proxy.ts e rotas que rodam no edge).
import * as Sentry from "@sentry/nextjs";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  // Só ativa quando a DSN estiver configurada. Até lá fica inerte e não quebra nada.
  enabled: !!process.env.NEXT_PUBLIC_SENTRY_DSN,
  tracesSampleRate: 0.1,
  sendDefaultPii: false,
});
