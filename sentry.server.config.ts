// Configuração do Sentry no servidor (rotas de API e server components).
// Captura os erros do back-end e manda pro painel do Sentry.
import * as Sentry from "@sentry/nextjs";

Sentry.init({
  dsn: process.env.NEXT_PUBLIC_SENTRY_DSN,
  // Só ativa quando a DSN estiver configurada. Até lá fica inerte e não quebra nada.
  enabled: !!process.env.NEXT_PUBLIC_SENTRY_DSN,
  // Amostra 10% das requisições para performance; o foco são os erros.
  tracesSampleRate: 0.1,
  // Não envia dados pessoais (IP, cookies, corpo das requisições) para o Sentry.
  sendDefaultPii: false,
});
