import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase-admin";
import {
  tokenIfoodValido,
  pollingEventos,
  reconhecerEventos,
  detalhesPedido,
} from "@/lib/server/ifood";
import { ingerirPedidoIfood } from "@/lib/server/ifood-pedidos";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const CODIGOS_PEDIDO_NOVO = new Set(["PLC", "PLACED", "ORDER_PLACED"]);

/**
 * Robô que busca os pedidos do iFood de TODAS as lojas conectadas, sozinho.
 * Chamado periodicamente pelo Cron da Vercel (ver vercel.json).
 *
 * Proteção: se CRON_SECRET estiver setado, só aceita a chamada com o header
 * Authorization: Bearer <CRON_SECRET> (a Vercel manda isso automaticamente).
 */
export async function GET(req: NextRequest) {
  const segredo = process.env.CRON_SECRET;
  if (!segredo) {
    // Fail-closed: sem o segredo configurado, em produção a rota recusa TUDO
    // (nunca fica aberta). A Vercel manda o Bearer sozinha quando CRON_SECRET
    // está setado nas variáveis de ambiente. Em desenvolvimento local, segue.
    if (process.env.NODE_ENV === "production") {
      console.warn("[cron iFood] recusado: configure CRON_SECRET na Vercel para o robô funcionar.");
      return NextResponse.json({ success: false, error: "não autorizado" }, { status: 401 });
    }
  } else {
    const auth = req.headers.get("authorization") || "";
    if (auth !== `Bearer ${segredo}`) {
      return NextResponse.json({ success: false, error: "não autorizado" }, { status: 401 });
    }
  }

  const { data: contas } = await supabaseAdmin
    .from("marketplace_contas")
    .select("restaurante_id")
    .eq("plataforma", "ifood")
    .eq("ativo", true);

  let recebidos = 0;
  let lojas = 0;

  for (const c of ((contas as any[]) ?? [])) {
    const restauranteId = c.restaurante_id;
    try {
      const conexao = await tokenIfoodValido(restauranteId);
      if (!conexao) continue;
      lojas++;
      const token = conexao.accessToken;
      const merchantId = conexao.merchantId;

      const eventos = await pollingEventos(token);
      if (!eventos.length) continue;

      // Só os eventos desta loja (evita misturar quando há várias).
      const meus = eventos.filter(
        (e) => !merchantId || !e.merchantId || e.merchantId === merchantId
      );

      for (const ev of meus) {
        if (!ev.orderId || !CODIGOS_PEDIDO_NOVO.has(ev.code.toUpperCase())) continue;
        try {
          const order = await detalhesPedido(token, ev.orderId);
          const id = await ingerirPedidoIfood(restauranteId, order);
          if (id) recebidos++;
        } catch (e) {
          console.error("cron iFood: falha ao ingerir", ev.orderId, e);
        }
      }

      // Confirma só os eventos desta loja.
      await reconhecerEventos(token, meus).catch(() => {});
    } catch (e) {
      console.error("cron iFood: falha na loja", restauranteId, e);
    }
  }

  return NextResponse.json({ success: true, lojas, recebidos });
}
