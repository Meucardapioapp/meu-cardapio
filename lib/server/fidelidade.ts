import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import { calcularCashback, textoDoPremio, type ProgramaFidelidade } from "@/lib/fidelidade";

/** Programa de fidelidade do restaurante (null = não existe ou está desligado). */
export async function getProgramaFidelidade(
  restauranteId: string,
  { mesmoDesligado = false } = {}
): Promise<ProgramaFidelidade | null> {
  let { data, error } = await supabaseAdmin
    .from("fidelidade")
    .select("*")
    .eq("restaurante_id", restauranteId)
    .order("updated_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    // Tabela antiga sem updated_at (SQL 04 ainda não rodado).
    ({ data, error } = await supabaseAdmin
      .from("fidelidade")
      .select("*")
      .eq("restaurante_id", restauranteId)
      .limit(1)
      .maybeSingle());
  }

  if (error) throw error;
  if (!data) return null;
  // Programa existe se selos OU cashback estiverem ligados.
  if (!data.ativo && !data.cashback_ativo && !mesmoDesligado) return null;

  const programa: ProgramaFidelidade = {
    ativo: Boolean(data.ativo),
    pedidosNecessarios: Math.max(1, Number(data.pedidos_necessarios || 10)),
    tipoPremio: data.tipo_premio === "produto" ? "produto" : "dinheiro",
    valorDesconto: Number(data.valor_desconto || 0),
    premioDescricao: String(data.premio_descricao || "").trim(),
    textoPremio: "",
    cashbackAtivo: Boolean(data.cashback_ativo),
    cashbackTipo: data.cashback_tipo === "valor" ? "valor" : "percentual",
    cashbackPercentual: Number(data.cashback_percentual ?? 5),
    cashbackValor: Number(data.cashback_valor ?? 0),
    cashbackExpiraDias: Math.max(0, Number(data.cashback_expira_dias ?? 60)),
    cashbackMinResgate: Math.max(0, Number(data.cashback_min_resgate ?? 0)),
  };

  programa.textoPremio = textoDoPremio(programa);

  return programa;
}

/** Selos do cliente neste restaurante. */
export async function getSelosCliente(clienteId: string, restauranteId: string) {
  const { data } = await supabaseAdmin
    .from("cliente_fidelidade")
    .select("selos, desconto_disponivel")
    .eq("cliente_id", clienteId)
    .eq("restaurante_id", restauranteId)
    .order("id", { ascending: true })
    .limit(1)
    .maybeSingle();

  return {
    selos: Number(data?.selos || 0),
    descontoDisponivel: Boolean(data?.desconto_disponivel),
  };
}

/**
 * Conta (entrar = true) ou desconta (entrar = false) o pedido no
 * histórico do cliente, nos selos e no uso do cupom.
 * Cada pedido conta uma única vez (controle feito no banco).
 */
export async function contabilizarPedido(
  pedidoId: string | number,
  entrar: boolean,
  { pedidoNovo = false } = {}
) {
  const { error } = await supabaseAdmin.rpc("contabilizar_pedido", {
    p_pedido: pedidoId,
    p_entrar: entrar,
  });

  if (!error) return;

  console.error("[fidelidade] contabilizar_pedido", error.message);

  // Reserva enquanto o SQL 04 não foi rodado: soma só no histórico,
  // e só uma vez (na criação do pedido ou no Pix pago).
  if (!entrar || !pedidoNovo) return;

  const { data: pedido } = await supabaseAdmin
    .from("pedidos")
    .select("cliente_id, total")
    .eq("id", pedidoId)
    .maybeSingle();

  if (!pedido?.cliente_id) return;

  const { data: cliente } = await supabaseAdmin
    .from("clientes")
    .select("total_pedidos, total_gasto")
    .eq("id", pedido.cliente_id)
    .maybeSingle();

  await supabaseAdmin
    .from("clientes")
    .update({
      total_pedidos: (cliente?.total_pedidos ?? 0) + 1,
      total_gasto: (cliente?.total_gasto ?? 0) + Number(pedido.total || 0),
      ultimo_pedido: new Date(),
    })
    .eq("id", pedido.cliente_id);
}

// =====================================================================
// CASHBACK
// =====================================================================

/** Saldo de cashback do cliente (0 se expirado). */
export async function getCashbackCliente(
  clienteId: string,
  restauranteId: string
): Promise<{ saldo: number; expiraEm: string | null }> {
  const { data } = await supabaseAdmin
    .from("cliente_fidelidade")
    .select("cashback_saldo, cashback_expira_em")
    .eq("cliente_id", clienteId)
    .eq("restaurante_id", restauranteId)
    .limit(1)
    .maybeSingle();

  const expiraEm: string | null = data?.cashback_expira_em ?? null;
  let saldo = Number(data?.cashback_saldo || 0);
  // Expirou: trata como zero.
  if (expiraEm && new Date(expiraEm).getTime() < Date.now()) saldo = 0;

  return { saldo: Math.round(Math.max(saldo, 0) * 100) / 100, expiraEm };
}

/** Garante uma linha em cliente_fidelidade para o cliente/restaurante. */
async function garantirLinhaFidelidade(clienteId: string, restauranteId: string) {
  const { data } = await supabaseAdmin
    .from("cliente_fidelidade")
    .select("id")
    .eq("cliente_id", clienteId)
    .eq("restaurante_id", restauranteId)
    .limit(1)
    .maybeSingle();
  if (data?.id) return data.id as string | number;

  const { data: nova } = await supabaseAdmin
    .from("cliente_fidelidade")
    .insert({ cliente_id: clienteId, restaurante_id: restauranteId })
    .select("id")
    .single();
  return nova?.id as string | number;
}

/**
 * Debita (usa) cashback do cliente. Devolve quanto foi realmente debitado
 * (nunca mais que o saldo válido). Usado ao criar o pedido.
 */
export async function debitarCashback(
  clienteId: string,
  restauranteId: string,
  valor: number
): Promise<number> {
  if (!valor || valor <= 0) return 0;
  const { saldo } = await getCashbackCliente(clienteId, restauranteId);
  const usar = Math.round(Math.min(valor, saldo) * 100) / 100;
  if (usar <= 0) return 0;

  const id = await garantirLinhaFidelidade(clienteId, restauranteId);
  await supabaseAdmin
    .from("cliente_fidelidade")
    .update({ cashback_saldo: Math.round((saldo - usar) * 100) / 100 })
    .eq("id", id);
  return usar;
}

/** Debita, do saldo do cliente, o cashback que o pedido usou (desconto_cashback). */
export async function debitarCashbackDoPedido(pedidoId: string | number) {
  const { data: pedido } = await supabaseAdmin
    .from("pedidos")
    .select("cliente_id, restaurante_id, desconto_cashback")
    .eq("id", pedidoId)
    .maybeSingle();
  if (!pedido?.cliente_id) return;
  const usado = Number(pedido.desconto_cashback || 0);
  if (usado > 0) await debitarCashback(pedido.cliente_id, pedido.restaurante_id, usado);
}

/**
 * Credita o cashback ganho num pedido pago. Idempotente: usa a flag
 * cashback_creditado no pedido para não creditar duas vezes.
 */
export async function creditarCashback(pedidoId: string | number) {
  const { data: pedido } = await supabaseAdmin
    .from("pedidos")
    .select("id, cliente_id, restaurante_id, subtotal, cashback_creditado")
    .eq("id", pedidoId)
    .maybeSingle();

  if (!pedido?.cliente_id || pedido.cashback_creditado) return;

  const programa = await getProgramaFidelidade(pedido.restaurante_id);
  if (!programa?.cashbackAtivo) return;

  const ganho = calcularCashback(programa, Number(pedido.subtotal || 0));
  if (ganho <= 0) {
    await supabaseAdmin.from("pedidos").update({ cashback_creditado: true }).eq("id", pedido.id);
    return;
  }

  const { saldo } = await getCashbackCliente(pedido.cliente_id, pedido.restaurante_id);
  const expiraEm =
    programa.cashbackExpiraDias > 0
      ? new Date(Date.now() + programa.cashbackExpiraDias * 24 * 60 * 60 * 1000).toISOString()
      : null;

  const id = await garantirLinhaFidelidade(pedido.cliente_id, pedido.restaurante_id);
  await supabaseAdmin
    .from("cliente_fidelidade")
    .update({
      cashback_saldo: Math.round((saldo + ganho) * 100) / 100,
      cashback_expira_em: expiraEm,
    })
    .eq("id", id);

  await supabaseAdmin
    .from("pedidos")
    .update({ cashback_creditado: true, cashback_ganho: ganho })
    .eq("id", pedido.id);
}
