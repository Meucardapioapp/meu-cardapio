import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { erroInterno, getEquipeAutenticada, naoAutenticado } from "@/lib/server/auth";
import { limitar } from "@/lib/server/rate-limit";
import {
  cotarEntrega,
  solicitarEntregador,
  rastrearEntrega,
  cancelarEntrega,
  motivosCancelamento,
  entregaIfoodAtiva,
  type DadosEntrega,
} from "@/lib/server/ifood-entrega";

export const dynamic = "force-dynamic";

/**
 * Entrega sob demanda do iFood (entregador parceiro) para pedidos do nosso
 * próprio canal. Ações:
 *   { acao: "cotar",     pedidoId }  -> consulta disponibilidade + preço do frete
 *   { acao: "solicitar", pedidoId }  -> chama o entregador do iFood
 *   { acao: "rastrear",  pedidoId }  -> status/posição da entrega
 *   { acao: "cancelar",  pedidoId }  -> cancela a entrega iFood
 *
 * Enquanto o módulo Shipping não estiver homologado pelo iFood, a função
 * fica desligada por IFOOD_ENTREGA_ATIVA (retorna "indisponível").
 */
export async function POST(req: NextRequest) {
  try {
    const dono = await getEquipeAutenticada(req);
    if (!dono) return naoAutenticado();

    // Evita spam de chamadas à API externa do iFood.
    if (!(await limitar(req, "painel-ifood-entrega", 60, 60))) {
      return NextResponse.json({ success: false, error: "Muitas tentativas. Aguarde um pouco." }, { status: 429 });
    }

    if (!entregaIfoodAtiva()) {
      return NextResponse.json(
        { success: false, indisponivel: true, error: "Entrega pelo iFood ainda não liberada (em homologação)." },
        { status: 200 }
      );
    }

    const { acao, pedidoId, cancelCodigo, cancelDescricao } = await req.json();
    const restauranteId = dono.restaurante.id;

    const { data: pedido } = await supabaseAdmin
      .from("pedidos")
      .select("*")
      .eq("id", pedidoId)
      .eq("restaurante_id", restauranteId)
      .maybeSingle();

    if (!pedido) return NextResponse.json({ success: false, error: "Pedido não encontrado." }, { status: 404 });

    const p: any = pedido;
    const endereco = {
      cep: p.cep ?? p.endereco_cep ?? undefined,
      rua: p.rua ?? undefined,
      numero: p.numero ?? undefined,
      bairro: p.bairro ?? undefined,
      cidade: p.cidade ?? undefined,
      estado: p.estado ?? p.uf ?? undefined,
      complemento: p.complemento ?? undefined,
      referencia: p.referencia ?? undefined,
      latitude: typeof p.latitude === "number" ? p.latitude : undefined,
      longitude: typeof p.longitude === "number" ? p.longitude : undefined,
    };

    if (acao === "cotar") {
      const cot = await cotarEntrega(restauranteId, endereco);
      return NextResponse.json({ success: true, cotacao: cot });
    }

    if (acao === "solicitar") {
      const dados: DadosEntrega = {
        referenciaPedido: String(p.numero_pedido ?? p.id),
        clienteNome: p.nome ?? p.cliente ?? "Cliente",
        clienteTelefone: p.telefone ?? "",
        endereco,
        valorPedido: Number(p.total ?? 0),
      };
      const res = await solicitarEntregador(restauranteId, dados);
      // guarda o id e o pickupCode da entrega iFood no pedido para rastrear/cancelar depois
      await supabaseAdmin
        .from("pedidos")
        .update({
          entrega_ifood_id: res.orderId,
          entrega_ifood_status: "solicitada",
          entrega_ifood_pickup_code: res.pickupCode,
        })
        .eq("id", pedidoId)
        .eq("restaurante_id", restauranteId);
      return NextResponse.json({ success: true, entrega: { orderId: res.orderId, pickupCode: res.pickupCode } });
    }

    if (acao === "motivos") {
      const orderId = p.entrega_ifood_id;
      if (!orderId) return NextResponse.json({ success: false, error: "Este pedido não tem entrega iFood." }, { status: 400 });
      const motivos = await motivosCancelamento(restauranteId, String(orderId));
      return NextResponse.json({ success: true, motivos });
    }

    if (acao === "rastrear") {
      const orderId = p.entrega_ifood_id;
      if (!orderId) return NextResponse.json({ success: false, error: "Este pedido não tem entrega iFood." }, { status: 400 });
      const r = await rastrearEntrega(restauranteId, String(orderId));
      return NextResponse.json({ success: true, rastreio: r });
    }

    if (acao === "cancelar") {
      const orderId = p.entrega_ifood_id;
      if (!orderId) return NextResponse.json({ success: false, error: "Este pedido não tem entrega iFood." }, { status: 400 });
      await cancelarEntrega(restauranteId, String(orderId), { codigo: cancelCodigo, descricao: cancelDescricao });
      await supabaseAdmin
        .from("pedidos")
        .update({ entrega_ifood_status: "cancelada" })
        .eq("id", pedidoId)
        .eq("restaurante_id", restauranteId);
      return NextResponse.json({ success: true });
    }

    return NextResponse.json({ success: false, error: "Ação inválida." }, { status: 400 });
  } catch (error) {
    return erroInterno("painel/ifood/entrega", error);
  }
}
