// =====================================================================
// iFood · Entrega Sob Demanda (módulo Shipping)
// ---------------------------------------------------------------------
// Permite pedir um ENTREGADOR PARCEIRO do iFood para entregar um pedido
// que entrou pelos nossos próprios canais (cardápio, WhatsApp, telefone)
// — ou seja, "Off Platform".  Base: https://merchant-api.ifood.com.br/shipping/v1.0
//
// Fluxo:
//   1. cotarEntrega()        -> GET  /merchants/{merchantId}/deliveryAvailabilities
//   2. solicitarEntregador() -> POST /merchants/{merchantId}/orders
//   3. rastrearEntrega()     -> GET  /orders/{orderId}/tracking
//   4. cancelarEntrega()     -> GET  /orders/{orderId}/cancellationReasons
//                               POST /orders/{orderId}/cancel
//
// IMPORTANTE: este módulo exige a homologação do Shipping pelo iFood
// (via ticket) e que a loja esteja numa cidade com operação logística
// iFood. Enquanto não homologado, as chamadas retornam erro do iFood —
// por isso o uso fica atrás da flag IFOOD_ENTREGA_ATIVA (ver route/UI).
// Os campos de payload abaixo seguem o modelo de pedido do iFood e são
// confirmados nos testes de homologação com a loja de teste.
// =====================================================================

import { tokenIfoodValido } from "@/lib/server/ifood";

const IFOOD_BASE = "https://merchant-api.ifood.com.br";
const SHIPPING = `${IFOOD_BASE}/shipping/v1.0`;

type ConexaoIfood = { accessToken: string; merchantId: string | null };

function headersAuth(token: string, comBody = false): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    Accept: "application/json",
    ...(comBody ? { "Content-Type": "application/json" } : {}),
  };
}

/** Garante conexão + merchantId. Lança erro claro se a loja não está conectada. */
async function conexao(restauranteId: string | number): Promise<ConexaoIfood> {
  const c = await tokenIfoodValido(restauranteId);
  if (!c) throw new Error("Loja não conectada ao iFood.");
  if (!c.merchantId) throw new Error("merchantId da loja não encontrado. Reconecte a loja ao iFood.");
  return c;
}

async function lerErro(r: Response): Promise<string> {
  try {
    const j = await r.json();
    return (j?.message || j?.error?.message || j?.error || JSON.stringify(j)).toString();
  } catch {
    return (await r.text().catch(() => "")) || `HTTP ${r.status}`;
  }
}

// ---------------------------------------------------------------------
// Tipos do nosso lado (o que o painel passa)
// ---------------------------------------------------------------------
export type EnderecoEntrega = {
  cep?: string;
  rua?: string;
  numero?: string;
  bairro?: string;
  cidade?: string;
  estado?: string;
  complemento?: string;
  referencia?: string;
  latitude?: number;
  longitude?: number;
};

export type DadosEntrega = {
  referenciaPedido: string; // nosso número/id do pedido (para rastrear depois)
  clienteNome: string;
  clienteTelefone: string;
  clienteCpf?: string;
  endereco: EnderecoEntrega;
  valorPedido: number; // valor dos itens (para seguro/validação do iFood)
};

export type CotacaoEntrega = {
  disponivel: boolean;
  valorFrete: number | null; // em reais; null quando indisponível
  tempoEstimadoMin: number | null;
  motivoIndisponivel?: string;
  bruto?: any; // resposta original do iFood (para depuração/campos extras)
};

// ---------------------------------------------------------------------
// 1) COTAÇÃO / DISPONIBILIDADE
//    GET /merchants/{merchantId}/deliveryAvailabilities
//    Retorna se há entregador disponível para aquele endereço e o preço.
// ---------------------------------------------------------------------
export async function cotarEntrega(
  restauranteId: string | number,
  endereco: EnderecoEntrega
): Promise<CotacaoEntrega> {
  const { accessToken, merchantId } = await conexao(restauranteId);

  const q = new URLSearchParams();
  if (endereco.cep) q.set("postalCode", endereco.cep.replace(/\D/g, ""));
  if (typeof endereco.latitude === "number") q.set("latitude", String(endereco.latitude));
  if (typeof endereco.longitude === "number") q.set("longitude", String(endereco.longitude));

  const url = `${SHIPPING}/merchants/${merchantId}/deliveryAvailabilities?${q.toString()}`;
  const r = await fetch(url, { headers: headersAuth(accessToken) });

  if (r.status === 403) {
    // Shipping ainda não liberado pelo iFood para esta loja (em homologação).
    return { disponivel: false, valorFrete: null, tempoEstimadoMin: null, motivoIndisponivel: "Entrega iFood ainda em homologação para esta loja." };
  }
  if (r.status === 404 || r.status === 422) {
    // iFood sem cobertura/entregador para o endereço
    return { disponivel: false, valorFrete: null, tempoEstimadoMin: null, motivoIndisponivel: "Sem entregador iFood disponível para este endereço." };
  }
  if (!r.ok) throw new Error(`Cotação iFood falhou: ${await lerErro(r)}`);

  const dados: any = await r.json().catch(() => ({}));
  // A resposta traz a(s) disponibilidade(s). Pegamos a 1ª elegível.
  const lista: any[] = Array.isArray(dados) ? dados : dados?.deliveryAvailabilities ?? dados?.availabilities ?? [];
  const opcao = lista.find((o) => o?.available !== false) ?? lista[0];

  if (!opcao) {
    return { disponivel: false, valorFrete: null, tempoEstimadoMin: null, motivoIndisponivel: "Sem entregador iFood disponível para este endereço.", bruto: dados };
  }

  const centavos = opcao?.price?.value ?? opcao?.deliveryFee?.value ?? opcao?.amount;
  const valorFrete = typeof centavos === "number" ? centavos / 100 : (typeof opcao?.price === "number" ? opcao.price : null);
  const tempo = opcao?.estimatedDeliveryTime ?? opcao?.deliveryTime ?? opcao?.eta ?? null;

  return {
    disponivel: true,
    valorFrete,
    tempoEstimadoMin: typeof tempo === "number" ? tempo : null,
    bruto: opcao,
  };
}

// ---------------------------------------------------------------------
// 2) SOLICITAR ENTREGADOR (pedido externo)
//    POST /merchants/{merchantId}/orders
//    Envia o pedido ao iFood e pede um entregador parceiro.
//    Retorna o orderId do iFood (usado para rastrear/cancelar).
// ---------------------------------------------------------------------
export type EntregaSolicitada = { orderId: string; pickupCode: string | null; bruto: any };

export async function solicitarEntregador(
  restauranteId: string | number,
  dados: DadosEntrega
): Promise<EntregaSolicitada> {
  const { accessToken, merchantId } = await conexao(restauranteId);

  const e = dados.endereco;
  const corpo = {
    // referência do nosso pedido (o iFood devolve nos eventos/rastreio)
    externalReference: dados.referenciaPedido,
    displayId: dados.referenciaPedido,
    customer: {
      name: dados.clienteNome,
      phone: { number: (dados.clienteTelefone || "").replace(/\D/g, "") },
      ...(dados.clienteCpf ? { documentNumber: dados.clienteCpf.replace(/\D/g, "") } : {}),
    },
    deliveryAddress: {
      streetName: e.rua || "",
      streetNumber: e.numero || "",
      neighborhood: e.bairro || "",
      city: e.cidade || "",
      state: e.estado || "",
      postalCode: (e.cep || "").replace(/\D/g, ""),
      complement: e.complemento || "",
      reference: e.referencia || "",
      ...(typeof e.latitude === "number" && typeof e.longitude === "number"
        ? { coordinates: { latitude: e.latitude, longitude: e.longitude } }
        : {}),
    },
    // valor para seguro/validação (em centavos, padrão iFood)
    total: { orderAmount: Math.round((dados.valorPedido || 0) * 100) },
  };

  const url = `${SHIPPING}/merchants/${merchantId}/orders`;
  const r = await fetch(url, { method: "POST", headers: headersAuth(accessToken, true), body: JSON.stringify(corpo) });
  if (!r.ok) throw new Error(`Solicitar entregador iFood falhou: ${await lerErro(r)}`);

  const resp: any = await r.json().catch(() => ({}));
  const orderId = String(resp?.id ?? resp?.orderId ?? resp?.order?.id ?? "");
  if (!orderId) throw new Error("iFood não retornou o id da entrega.");
  // pickupCode: código que o entregador informa ao retirar o pedido na loja.
  // O checklist de homologação exige demonstrá-lo nos detalhes do pedido.
  const pickupCode = extrairPickupCode(resp);
  return { orderId, pickupCode, bruto: resp };
}

/** Procura o pickupCode em vários formatos possíveis da resposta do iFood. */
function extrairPickupCode(resp: any): string | null {
  const v =
    resp?.pickupCode ??
    resp?.pickup?.code ??
    resp?.delivery?.pickupCode ??
    resp?.order?.pickupCode ??
    resp?.logistics?.pickupCode ??
    null;
  return v != null ? String(v) : null;
}

// ---------------------------------------------------------------------
// 3) RASTREAR
//    GET /orders/{orderId}/tracking
// ---------------------------------------------------------------------
export type Rastreio = {
  status: string | null;
  entregador?: { nome?: string; telefone?: string; latitude?: number; longitude?: number };
  bruto: any;
};

export async function rastrearEntrega(restauranteId: string | number, orderId: string): Promise<Rastreio> {
  const { accessToken } = await conexao(restauranteId);
  const r = await fetch(`${SHIPPING}/orders/${orderId}/tracking`, { headers: headersAuth(accessToken) });
  if (!r.ok) throw new Error(`Rastreio iFood falhou: ${await lerErro(r)}`);
  const d: any = await r.json().catch(() => ({}));
  return {
    status: d?.status ?? d?.trackingStatus ?? null,
    entregador: d?.driver
      ? { nome: d.driver?.name, telefone: d.driver?.phone, latitude: d.driver?.coordinates?.latitude, longitude: d.driver?.coordinates?.longitude }
      : undefined,
    bruto: d,
  };
}

// ---------------------------------------------------------------------
// 4) MOTIVOS DE CANCELAMENTO (lista dinâmica)
//    GET /orders/{orderId}/cancellationReasons
//    O checklist exige exibir a lista dinâmica e deixar o usuário escolher.
// ---------------------------------------------------------------------
export type MotivoCancelamento = { codigo: string; descricao: string };

export async function motivosCancelamento(
  restauranteId: string | number,
  orderId: string
): Promise<MotivoCancelamento[]> {
  const { accessToken } = await conexao(restauranteId);
  const r = await fetch(`${SHIPPING}/orders/${orderId}/cancellationReasons`, { headers: headersAuth(accessToken) });
  if (!r.ok) throw new Error(`Consultar motivos de cancelamento falhou: ${await lerErro(r)}`);

  const dados: any = await r.json().catch(() => []);
  const lista: any[] = Array.isArray(dados) ? dados : dados?.cancellationReasons ?? dados?.reasons ?? [];
  return lista
    .map((m) => ({
      codigo: String(m?.cancelCodeId ?? m?.code ?? m?.id ?? ""),
      descricao: String(m?.description ?? m?.reason ?? m?.label ?? ""),
    }))
    .filter((m) => m.codigo && m.descricao);
}

// ---------------------------------------------------------------------
// 5) CANCELAR
//    POST /orders/{orderId}/cancel
//    Recebe o motivo ESCOLHIDO pelo usuário (código + descrição). Se não
//    vier nenhum, busca a lista e usa o primeiro como fallback.
// ---------------------------------------------------------------------
export async function cancelarEntrega(
  restauranteId: string | number,
  orderId: string,
  escolha?: { codigo?: string; descricao?: string }
): Promise<void> {
  const { accessToken } = await conexao(restauranteId);

  let cancellationCode = escolha?.codigo;
  let reason = escolha?.descricao || "Cancelado pela loja";

  // Fallback: se o usuário não escolheu, pega o primeiro motivo válido.
  if (!cancellationCode) {
    try {
      const motivos = await motivosCancelamento(restauranteId, orderId);
      if (motivos[0]) {
        cancellationCode = motivos[0].codigo;
        reason = motivos[0].descricao;
      }
    } catch {
      /* segue sem código específico */
    }
  }

  const r = await fetch(`${SHIPPING}/orders/${orderId}/cancel`, {
    method: "POST",
    headers: headersAuth(accessToken, true),
    body: JSON.stringify(cancellationCode ? { reason, cancellationCode } : { reason }),
  });
  if (!r.ok) throw new Error(`Cancelar entrega iFood falhou: ${await lerErro(r)}`);
}

// ---------------------------------------------------------------------
// 6) CENÁRIO 2 — PEDIDO ORIGINADO DENTRO DA PLATAFORMA iFOOD
//    Para um pedido que entrou pelo próprio iFood (entrega própria da loja),
//    pedir um entregador parceiro iFood usando os endpoints por ORDER:
//      GET  /orders/{orderId}/deliveryAvailabilities
//      POST /orders/{orderId}/requestDriver
// ---------------------------------------------------------------------
export async function cotarEntregaPedidoIfood(
  restauranteId: string | number,
  orderId: string
): Promise<CotacaoEntrega> {
  const { accessToken } = await conexao(restauranteId);
  const r = await fetch(`${SHIPPING}/orders/${orderId}/deliveryAvailabilities`, { headers: headersAuth(accessToken) });
  if (r.status === 403) {
    return { disponivel: false, valorFrete: null, tempoEstimadoMin: null, motivoIndisponivel: "Entrega iFood ainda em homologação para esta loja." };
  }
  if (r.status === 404 || r.status === 422) {
    return { disponivel: false, valorFrete: null, tempoEstimadoMin: null, motivoIndisponivel: "Sem entregador iFood disponível para este pedido." };
  }
  if (!r.ok) throw new Error(`Cotação (pedido iFood) falhou: ${await lerErro(r)}`);
  const dados: any = await r.json().catch(() => ({}));
  const lista: any[] = Array.isArray(dados) ? dados : dados?.deliveryAvailabilities ?? dados?.availabilities ?? [];
  const opcao = lista.find((o) => o?.available !== false) ?? lista[0];
  if (!opcao) {
    return { disponivel: false, valorFrete: null, tempoEstimadoMin: null, motivoIndisponivel: "Sem entregador iFood disponível para este pedido.", bruto: dados };
  }
  const centavos = opcao?.price?.value ?? opcao?.deliveryFee?.value ?? opcao?.amount;
  const valorFrete = typeof centavos === "number" ? centavos / 100 : (typeof opcao?.price === "number" ? opcao.price : null);
  const tempo = opcao?.estimatedDeliveryTime ?? opcao?.deliveryTime ?? opcao?.eta ?? null;
  return { disponivel: true, valorFrete, tempoEstimadoMin: typeof tempo === "number" ? tempo : null, bruto: opcao };
}

export async function solicitarEntregadorPedidoIfood(
  restauranteId: string | number,
  orderId: string
): Promise<EntregaSolicitada> {
  const { accessToken } = await conexao(restauranteId);
  const r = await fetch(`${SHIPPING}/orders/${orderId}/requestDriver`, {
    method: "POST",
    headers: headersAuth(accessToken, true),
    body: JSON.stringify({}),
  });
  if (!r.ok) throw new Error(`Solicitar entregador (pedido iFood) falhou: ${await lerErro(r)}`);
  const resp: any = await r.json().catch(() => ({}));
  return { orderId, pickupCode: extrairPickupCode(resp), bruto: resp };
}

/** A Entrega iFood só é oferecida quando a flag estiver ligada (após homologação). */
export function entregaIfoodAtiva(): boolean {
  return process.env.IFOOD_ENTREGA_ATIVA === "true";
}
