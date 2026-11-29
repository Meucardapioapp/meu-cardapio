// =====================================================================
// iFood · Traduz um pedido do iFood para o formato do nosso sistema
// e grava na tabela `pedidos` (origem = 'ifood').
// =====================================================================

import { supabaseAdmin } from "@/lib/supabase-admin";
import { proximoNumeroPedido } from "@/lib/server/pedido";

function num(v: any): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** Converte um item do iFood para o formato que o painel já sabe exibir. */
function mapearItens(itens: any[]): any[] {
  if (!Array.isArray(itens)) return [];
  return itens.map((i) => {
    const adicionais = Array.isArray(i?.options)
      ? i.options.map((o: any) => ({ nome: String(o?.name ?? ""), qtd: num(o?.quantity) || 1 }))
      : [];
    return {
      nome: String(i?.name ?? "Item"),
      quantity: num(i?.quantity) || 1,
      preco: num(i?.unitPrice ?? i?.price),
      observacao: String(i?.observations ?? "") || undefined,
      adicionaisSelecionados: adicionais,
    };
  });
}

type PedidoMapeado = {
  nome: string;
  telefone: string;
  tipo_pedido: "entrega" | "retirada";
  endereco: string;
  bairro: string;
  rua: string;
  numero: string;
  complemento: string;
  referencia: string;
  observacoes: string;
  itens: any[];
  subtotal: number;
  taxa_entrega: number;
  total: number;
  payment_method: string;
};

/** Pega os campos que interessam do pedido do iFood. */
export function mapearPedidoIfood(order: any): PedidoMapeado {
  const tipo = String(order?.orderType ?? "DELIVERY").toUpperCase();
  const ehEntrega = tipo === "DELIVERY";

  const end = order?.delivery?.deliveryAddress ?? {};
  const total = order?.total ?? {};

  const cliente = order?.customer ?? {};
  const telefone = String(cliente?.phone?.number ?? cliente?.phone ?? "").replace(/\D/g, "");

  return {
    nome: String(cliente?.name ?? "Cliente iFood"),
    telefone,
    tipo_pedido: ehEntrega ? "entrega" : "retirada",
    endereco: ehEntrega
      ? [end?.streetName, end?.streetNumber].filter(Boolean).join(", ")
      : "Retirada no local",
    bairro: ehEntrega ? String(end?.neighborhood ?? "") : "",
    rua: ehEntrega ? String(end?.streetName ?? "") : "",
    numero: ehEntrega ? String(end?.streetNumber ?? "") : "",
    complemento: ehEntrega ? String(end?.complement ?? "") : "",
    referencia: ehEntrega ? String(end?.reference ?? "") : "",
    observacoes:
      typeof order?.observations === "string"
        ? order.observations
        : typeof order?.additionalInfo === "string"
        ? order.additionalInfo
        : "",
    itens: mapearItens(order?.items ?? []),
    subtotal: num(total?.subTotal),
    taxa_entrega: num(total?.deliveryFee),
    total: num(total?.orderAmount ?? total?.total),
    payment_method: "ifood",
  };
}

/** Acha ou cria o cliente (por telefone) para pendurar o pedido. */
async function acharOuCriarCliente(restauranteId: string | number, nome: string, telefone: string) {
  if (telefone) {
    const { data } = await supabaseAdmin
      .from("clientes")
      .select("id")
      .eq("restaurante_id", restauranteId)
      .eq("telefone", telefone)
      .maybeSingle();
    if ((data as any)?.id) return (data as any).id;
  }
  const { data: novo, error } = await supabaseAdmin
    .from("clientes")
    .insert({
      restaurante_id: restauranteId,
      nome,
      telefone: telefone || "",
      email: null,
      total_pedidos: 0,
      total_gasto: 0,
      ultimo_acesso: new Date(),
    })
    .select("id")
    .single();
  if (error) throw error;
  return (novo as any).id;
}

/**
 * Grava um pedido do iFood como pedido nativo. Idempotente: se já existe
 * (mesma origem_id), não duplica. Retorna o id do pedido ou null se já existia.
 */
export async function ingerirPedidoIfood(
  restauranteId: string | number,
  order: any
): Promise<number | null> {
  const orderId = String(order?.id ?? order?.orderId ?? "");
  if (!orderId) return null;

  // Já existe?
  const { data: existente } = await supabaseAdmin
    .from("pedidos")
    .select("id")
    .eq("origem", "ifood")
    .eq("origem_id", orderId)
    .maybeSingle();
  if ((existente as any)?.id) return null;

  const m = mapearPedidoIfood(order);
  const clienteId = await acharOuCriarCliente(restauranteId, m.nome, m.telefone);
  const numeroPedido = await proximoNumeroPedido(String(restauranteId));

  const { data: pedido, error } = await supabaseAdmin
    .from("pedidos")
    .insert({
      restaurante_id: restauranteId,
      cliente_id: clienteId,
      numero_pedido: numeroPedido,
      cliente: m.nome,
      nome: m.nome,
      telefone: m.telefone,
      tipo_pedido: m.tipo_pedido,
      endereco: m.endereco,
      bairro: m.bairro,
      rua: m.rua,
      numero: m.numero,
      complemento: m.complemento,
      referencia: m.referencia,
      observacoes: m.observacoes,
      itens: m.itens,
      subtotal: m.subtotal,
      taxa_entrega: m.taxa_entrega,
      taxa_operacional: 0,
      total: m.total,
      total_pago: m.total,
      payment_method: m.payment_method,
      // "approved" = pago/confirmado. É o status que a tela de pedidos exibe
      // (pedido do iFood já vem pago).
      payment_status: "approved",
      status: "pendente",
      confirmado: true,
      // origem externa
      origem: "ifood",
      origem_id: orderId,
      origem_dados: order,
    })
    .select("id")
    .single();

  if (error) throw error;
  return (pedido as any).id;
}
