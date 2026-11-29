// =====================================================================
// iFood · Conexão (OAuth de aplicativo DISTRIBUÍDO)
//
// Cada restaurante autoriza o nosso app a acessar a loja iFood dele.
// Fluxo (confirmado na doc oficial do iFood):
//   1) solicitarUserCode()  -> gera um código curto que o restaurante
//      digita no portal do iFood (portal.ifood.com.br/apps/code) e autoriza.
//   2) obterTokenPorAutorizacao(code, verifier) -> troca por accessToken +
//      refreshToken (accessToken dura 6h).
//   3) renovarToken(refreshToken) -> renova quando está perto de vencer.
//
// Os tokens de cada restaurante ficam em public.marketplace_contas
// (RLS ligado, só o servidor/service_role lê). NUNCA vão para o navegador.
//
// Variáveis de ambiente necessárias (Vercel):
//   IFOOD_CLIENT_ID      -> clientId do app distribuído
//   IFOOD_CLIENT_SECRET  -> clientSecret do app distribuído
// =====================================================================

import { supabaseAdmin } from "@/lib/supabase-admin";

const IFOOD_BASE = "https://merchant-api.ifood.com.br";
const AUTH = `${IFOOD_BASE}/authentication/v1.0/oauth`;

const CLIENT_ID = process.env.IFOOD_CLIENT_ID || "";
const CLIENT_SECRET = process.env.IFOOD_CLIENT_SECRET || "";

export class IfoodError extends Error {
  status: number;
  corpo: unknown;
  constructor(mensagem: string, status = 0, corpo: unknown = null) {
    super(mensagem);
    this.name = "IfoodError";
    this.status = status;
    this.corpo = corpo;
  }
}

type RespostaUserCode = {
  userCode: string;
  verifier: string;
  urlAutorizacao: string;
  expiraEmSeg: number;
};

type Token = {
  accessToken: string;
  refreshToken: string;
  expiraEm: string; // ISO
};

// --------- helper de chamada (form-urlencoded, como o iFood espera) -------
async function postForm(url: string, dados: Record<string, string>): Promise<any> {
  let resposta: Response;
  try {
    resposta = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
      },
      body: new URLSearchParams(dados).toString(),
    });
  } catch (e) {
    throw new IfoodError(`Falha de rede ao falar com o iFood: ${(e as Error).message}`);
  }

  const texto = await resposta.text().catch(() => "");
  let json: any = {};
  try {
    json = texto ? JSON.parse(texto) : {};
  } catch {
    json = {};
  }

  if (!resposta.ok) {
    const msg =
      json?.error?.message ||
      json?.message ||
      json?.error ||
      `iFood respondeu ${resposta.status}`;
    throw new IfoodError(String(msg), resposta.status, json);
  }
  return json;
}

function garantirCredenciais() {
  if (!CLIENT_ID || !CLIENT_SECRET) {
    throw new IfoodError(
      "Credenciais do iFood não configuradas (defina IFOOD_CLIENT_ID e IFOOD_CLIENT_SECRET)."
    );
  }
}

function montarToken(d: any): Token {
  const seg = Number(d?.expiresIn ?? 0);
  const validadeSeg = seg > 0 ? seg : 6 * 3600; // iFood: 6 horas por padrão
  return {
    accessToken: String(d?.accessToken ?? ""),
    refreshToken: String(d?.refreshToken ?? ""),
    expiraEm: new Date(Date.now() + validadeSeg * 1000).toISOString(),
  };
}

// --------- 1) Passo 1 da conexão: gerar o código para o restaurante -------
export async function solicitarUserCode(): Promise<RespostaUserCode> {
  garantirCredenciais();
  const d = await postForm(`${AUTH}/userCode`, { clientId: CLIENT_ID });
  return {
    userCode: String(d?.userCode ?? ""),
    verifier: String(d?.authorizationCodeVerifier ?? ""),
    urlAutorizacao: String(d?.verificationUrlComplete || d?.verificationUrl || ""),
    expiraEmSeg: Number(d?.expiresIn ?? 600),
  };
}

// --------- 2) Passo 2: trocar o código autorizado por tokens --------------
export async function obterTokenPorAutorizacao(
  authorizationCode: string,
  authorizationCodeVerifier?: string
): Promise<Token> {
  garantirCredenciais();
  const dados: Record<string, string> = {
    grantType: "authorization_code",
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    authorizationCode,
  };
  // O verifier só existe no fluxo em que NÓS geramos o userCode. Quando o
  // lojista cola um código que o iFood deu a ele, não há verifier.
  if (authorizationCodeVerifier) dados.authorizationCodeVerifier = authorizationCodeVerifier;
  const d = await postForm(`${AUTH}/token`, dados);
  return montarToken(d);
}

// --------- 3) Renovar o accessToken com o refreshToken --------------------
export async function renovarToken(refreshToken: string): Promise<Token> {
  garantirCredenciais();
  const d = await postForm(`${AUTH}/token`, {
    grantType: "refresh_token",
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    refreshToken,
  });
  const t = montarToken(d);
  // Alguns refresh não devolvem um novo refreshToken: mantém o atual.
  if (!t.refreshToken) t.refreshToken = refreshToken;
  return t;
}

// =====================================================================
// Persistência por restaurante (tabela marketplace_contas)
// =====================================================================

/** Salva/atualiza a conexão iFood de um restaurante. */
export async function salvarConexaoIfood(
  restauranteId: string | number,
  token: Token,
  merchantId?: string | null
): Promise<void> {
  const { error } = await supabaseAdmin.from("marketplace_contas").upsert(
    {
      restaurante_id: restauranteId,
      plataforma: "ifood",
      credenciais: {
        accessToken: token.accessToken,
        refreshToken: token.refreshToken,
        expiraEm: token.expiraEm,
      },
      ...(merchantId ? { loja_externa_id: merchantId } : {}),
      ativo: true,
      atualizado_em: new Date().toISOString(),
    },
    { onConflict: "restaurante_id,plataforma" }
  );
  if (error) throw new IfoodError(`Não foi possível salvar a conexão iFood: ${error.message}`);
}

type ConexaoAtiva = { accessToken: string; merchantId: string | null };

/**
 * Devolve um accessToken válido do restaurante, renovando sozinho quando
 * falta menos de 10 min para vencer. Retorna null se o restaurante ainda
 * não conectou o iFood.
 */
export async function tokenIfoodValido(
  restauranteId: string | number
): Promise<ConexaoAtiva | null> {
  const { data } = await supabaseAdmin
    .from("marketplace_contas")
    .select("credenciais, loja_externa_id")
    .eq("restaurante_id", restauranteId)
    .eq("plataforma", "ifood")
    .maybeSingle();

  const cred = (data as any)?.credenciais;
  if (!cred?.accessToken) return null;

  const merchantId = (data as any)?.loja_externa_id ?? null;
  const venceEm = new Date(cred.expiraEm ?? 0).getTime();
  const faltaPouco = venceEm - Date.now() < 10 * 60 * 1000;

  if (!faltaPouco) {
    return { accessToken: cred.accessToken, merchantId };
  }

  // Perto de vencer: renova e salva.
  if (!cred.refreshToken) return { accessToken: cred.accessToken, merchantId };
  const novo = await renovarToken(cred.refreshToken);
  await supabaseAdmin
    .from("marketplace_contas")
    .update({
      credenciais: {
        accessToken: novo.accessToken,
        refreshToken: novo.refreshToken,
        expiraEm: novo.expiraEm,
      },
      atualizado_em: new Date().toISOString(),
    })
    .eq("restaurante_id", restauranteId)
    .eq("plataforma", "ifood");

  return { accessToken: novo.accessToken, merchantId };
}

// --------- Lojas (merchants) que autorizaram o app ------------------------
export async function listarMerchants(
  accessToken: string
): Promise<Array<{ id: string; nome: string }>> {
  let resposta: Response;
  try {
    resposta = await fetch(`${IFOOD_BASE}/merchant/v1.0/merchants`, {
      headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    });
  } catch (e) {
    throw new IfoodError(`Falha de rede ao listar lojas do iFood: ${(e as Error).message}`);
  }
  const texto = await resposta.text().catch(() => "");
  let json: any = [];
  try {
    json = texto ? JSON.parse(texto) : [];
  } catch {
    json = [];
  }
  if (!resposta.ok) {
    throw new IfoodError(json?.message || `iFood merchants ${resposta.status}`, resposta.status, json);
  }
  const lista: any[] = Array.isArray(json) ? json : json?.merchants ?? [];
  return lista
    .map((m) => ({
      id: String(m?.id ?? m?.merchantId ?? ""),
      nome: String(m?.name ?? m?.corporateName ?? ""),
    }))
    .filter((m) => m.id);
}

// =====================================================================
// Conexão pendente (entre "gerar código" e "restaurante autorizou")
// =====================================================================

export async function salvarPendenteIfood(
  restauranteId: string | number,
  userCode: string,
  verifier: string,
  expiraEmSeg: number
): Promise<void> {
  const { error } = await supabaseAdmin.from("marketplace_contas").upsert(
    {
      restaurante_id: restauranteId,
      plataforma: "ifood",
      credenciais: {
        pendente: {
          userCode,
          verifier,
          expiraEm: new Date(Date.now() + expiraEmSeg * 1000).toISOString(),
        },
      },
      ativo: false,
      atualizado_em: new Date().toISOString(),
    },
    { onConflict: "restaurante_id,plataforma" }
  );
  if (error) throw new IfoodError(`Não foi possível iniciar a conexão: ${error.message}`);
}

export async function lerPendenteIfood(
  restauranteId: string | number
): Promise<{ userCode: string; verifier: string; expiraEm: string } | null> {
  const { data } = await supabaseAdmin
    .from("marketplace_contas")
    .select("credenciais")
    .eq("restaurante_id", restauranteId)
    .eq("plataforma", "ifood")
    .maybeSingle();
  const p = (data as any)?.credenciais?.pendente;
  return p?.userCode && p?.verifier ? p : null;
}

export type StatusIfood = {
  conectado: boolean;
  merchantId: string | null;
  pendente: { userCode: string; expiraEm: string } | null;
};

export async function statusConexaoIfood(
  restauranteId: string | number
): Promise<StatusIfood> {
  const { data } = await supabaseAdmin
    .from("marketplace_contas")
    .select("credenciais, loja_externa_id, ativo")
    .eq("restaurante_id", restauranteId)
    .eq("plataforma", "ifood")
    .maybeSingle();

  const cred = (data as any)?.credenciais;
  return {
    conectado: Boolean((data as any)?.ativo && cred?.accessToken),
    merchantId: (data as any)?.loja_externa_id ?? null,
    pendente: cred?.pendente?.userCode
      ? { userCode: cred.pendente.userCode, expiraEm: cred.pendente.expiraEm }
      : null,
  };
}

export async function desconectarIfood(restauranteId: string | number): Promise<void> {
  await supabaseAdmin
    .from("marketplace_contas")
    .update({ ativo: false, credenciais: {}, atualizado_em: new Date().toISOString() })
    .eq("restaurante_id", restauranteId)
    .eq("plataforma", "ifood");
}

// =====================================================================
// Recebimento de pedidos (Events + Order)
// =====================================================================

const ORDER = `${IFOOD_BASE}/order/v1.0`;
const EVENTS = `${IFOOD_BASE}/events/v1.0`;

// Token de aplicativo (client_credentials) — usado no ambiente de teste e
// para escutar os eventos. Fica em memória com validade.
let tokenAppCache: { token: string; expiraEm: number } | null = null;

export async function tokenAppIfood(): Promise<string> {
  garantirCredenciais();
  if (tokenAppCache && tokenAppCache.expiraEm - Date.now() > 60_000) {
    return tokenAppCache.token;
  }
  const d = await postForm(`${AUTH}/token`, {
    grantType: "client_credentials",
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
  });
  const seg = Number(d?.expiresIn ?? 0);
  tokenAppCache = {
    token: String(d?.accessToken ?? ""),
    expiraEm: Date.now() + (seg > 0 ? seg : 6 * 3600) * 1000,
  };
  return tokenAppCache.token;
}

async function getJson(url: string, token: string, headers: Record<string, string> = {}): Promise<any> {
  let r: Response;
  try {
    r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...headers } });
  } catch (e) {
    throw new IfoodError(`Falha de rede: ${(e as Error).message}`);
  }
  const txt = await r.text().catch(() => "");
  let json: any = null;
  try {
    json = txt ? JSON.parse(txt) : null;
  } catch {
    json = null;
  }
  // 204 (sem eventos) devolve corpo vazio: tratamos como lista vazia.
  if (r.status === 204) return [];
  if (!r.ok) throw new IfoodError(json?.message || `iFood ${r.status}`, r.status, json);
  return json;
}

export type EventoIfood = {
  id: string;
  code: string;
  orderId: string;
  merchantId: string;
};

/** Busca novos eventos (pedidos novos, mudanças de status etc.). */
export async function pollingEventos(token: string): Promise<EventoIfood[]> {
  // API de Eventos (merchant-api .../events/v1.0/events:polling).
  const json = await getJson(`${EVENTS}/events:polling`, token);
  const lista: any[] = Array.isArray(json)
    ? json
    : Array.isArray(json?.events)
    ? json.events
    : [];
  return lista.map((e) => ({
    id: String(e?.id ?? ""),
    code: String(e?.code ?? e?.fullCode ?? ""),
    orderId: String(e?.orderId ?? ""),
    merchantId: String(e?.merchantId ?? ""),
  }));
}

/** Confirma o recebimento dos eventos (tira da fila). */
export async function reconhecerEventos(token: string, eventos: Array<{ id: string }>): Promise<void> {
  if (!eventos.length) return;
  let r: Response;
  try {
    r = await fetch(`${EVENTS}/events/acknowledgment`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(eventos.map((e) => ({ id: e.id }))),
    });
  } catch (e) {
    throw new IfoodError(`Falha de rede no acknowledgment: ${(e as Error).message}`);
  }
  if (!r.ok && r.status !== 202) {
    const t = await r.text().catch(() => "");
    throw new IfoodError(`iFood acknowledgment ${r.status}: ${t}`, r.status);
  }
}

/** Detalhes completos de um pedido. */
export async function detalhesPedido(token: string, orderId: string): Promise<any> {
  return getJson(`${ORDER}/orders/${encodeURIComponent(orderId)}`, token);
}

// --------- Mudança de status (avisa o iFood) ------------------------------
/** Dispara uma ação de status no pedido (confirm, readyToPickup, dispatch…). */
export async function acaoPedidoIfood(token: string, orderId: string, acao: string): Promise<void> {
  let r: Response;
  try {
    r = await fetch(`${ORDER}/orders/${encodeURIComponent(orderId)}/${acao}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    });
  } catch (e) {
    throw new IfoodError(`Falha de rede (${acao}): ${(e as Error).message}`);
  }
  if (!r.ok && r.status !== 202) {
    const t = await r.text().catch(() => "");
    throw new IfoodError(`iFood ${acao} ${r.status}: ${t}`, r.status);
  }
}

// --------- Cancelamento ---------------------------------------------------
/** Motivos de cancelamento disponíveis para o pedido. */
export async function motivosCancelamentoIfood(
  token: string,
  orderId: string
): Promise<Array<{ codigo: string; descricao: string }>> {
  const json = await getJson(
    `${ORDER}/orders/${encodeURIComponent(orderId)}/cancellationReasons`,
    token
  );
  const lista: any[] = Array.isArray(json) ? json : [];
  return lista
    .map((r) => ({
      codigo: String(r?.cancelCodeId ?? r?.code ?? r?.cancellationCode ?? ""),
      descricao: String(r?.description ?? r?.reason ?? ""),
    }))
    .filter((r) => r.codigo);
}

/** Solicita o cancelamento do pedido. */
export async function cancelarPedidoIfood(
  token: string,
  orderId: string,
  cancellationCode: string,
  reason: string
): Promise<void> {
  let r: Response;
  try {
    r = await fetch(`${ORDER}/orders/${encodeURIComponent(orderId)}/requestCancellation`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ reason: reason || "Cancelado pela loja", cancellationCode }),
    });
  } catch (e) {
    throw new IfoodError(`Falha de rede (cancelamento): ${(e as Error).message}`);
  }
  if (!r.ok && r.status !== 202) {
    const t = await r.text().catch(() => "");
    throw new IfoodError(`iFood cancelamento ${r.status}: ${t}`, r.status);
  }
}

/**
 * Traduz a mudança de status do nosso sistema para o iFood.
 *  aceito              -> confirm
 *  entrega             -> readyToPickup + dispatch (saiu p/ entrega)
 *  recusado/cancelado  -> consulta motivos e solicita cancelamento
 */
export async function sincronizarStatusIfood(
  restauranteId: string | number,
  orderId: string | null | undefined,
  statusInterno: string
): Promise<void> {
  if (!orderId) return;
  const conexao = await tokenIfoodValido(restauranteId);
  if (!conexao) return;
  const token = conexao.accessToken;

  if (statusInterno === "aceito") {
    await acaoPedidoIfood(token, orderId, "confirm");
  } else if (statusInterno === "entrega") {
    // Para entrega própria: avisa pronto e depois despacha.
    await acaoPedidoIfood(token, orderId, "readyToPickup").catch(() => {});
    await acaoPedidoIfood(token, orderId, "dispatch").catch(() => {});
  } else if (statusInterno === "recusado" || statusInterno === "cancelado") {
    const motivos = await motivosCancelamentoIfood(token, orderId).catch(() => []);
    const motivo = motivos[0];
    if (motivo) {
      await cancelarPedidoIfood(token, orderId, motivo.codigo, motivo.descricao).catch(() => {});
    }
  }
}
