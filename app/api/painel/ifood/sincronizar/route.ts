import { NextRequest, NextResponse } from "next/server";
import { getDonoAutenticado, naoAutenticado, erroInterno } from "@/lib/server/auth";
import { limitar } from "@/lib/server/rate-limit";
import {
  IfoodError,
  tokenIfoodValido,
  pollingEventos,
  reconhecerEventos,
  detalhesPedido,
} from "@/lib/server/ifood";
import { ingerirPedidoIfood } from "@/lib/server/ifood-pedidos";

// Códigos de evento que representam um PEDIDO NOVO colocado pelo cliente.
const CODIGOS_PEDIDO_NOVO = new Set(["PLC", "PLACED", "ORDER_PLACED"]);

/**
 * Busca os pedidos novos do iFood e grava no sistema.
 *
 * TESTE/SANDBOX: feito para a loja de teste (um merchant só). Em produção,
 * o certo é um "poller" único (cron) que escuta todos os merchants e roteia
 * cada pedido para o restaurante dono daquela loja — isto aqui é a base disso.
 */
export async function POST(req: NextRequest) {
  try {
    if (!(await limitar(req, "painel-ifood-sync", 30, 60))) {
      return NextResponse.json(
        { success: false, error: "Muitas tentativas. Aguarde um pouco." },
        { status: 429 }
      );
    }

    const dono = await getDonoAutenticado(req);
    if (!dono) return naoAutenticado();
    const restauranteId = dono.restaurante.id;

    // App distribuído: precisa do token autorizado pela loja (via "Conectar iFood").
    const conexao = await tokenIfoodValido(restauranteId);
    if (!conexao) {
      return NextResponse.json({
        success: false,
        error: "Conecte o iFood primeiro: clique em “Conectar iFood”, autorize o código na loja e toque em “Já autorizei”.",
      });
    }
    const token = conexao.accessToken;
    const eventos = await pollingEventos(token);

    let recebidos = 0;
    for (const ev of eventos) {
      if (!ev.orderId || !CODIGOS_PEDIDO_NOVO.has(ev.code.toUpperCase())) continue;
      try {
        const order = await detalhesPedido(token, ev.orderId);
        const id = await ingerirPedidoIfood(restauranteId, order);
        if (id) recebidos++;
      } catch (e) {
        console.error("Falha ao ingerir pedido iFood", ev.orderId, e);
      }
    }

    // Confirma o recebimento (tira da fila do iFood).
    if (eventos.length) {
      try {
        await reconhecerEventos(token, eventos);
      } catch (e) {
        console.error("Falha no acknowledgment iFood", e);
      }
    }

    return NextResponse.json({ success: true, recebidos, eventos: eventos.length });
  } catch (error: any) {
    // DEPURAÇÃO: mostra a causa real na tela (qualquer erro), para acharmos o problema.
    const status = error instanceof IfoodError ? error.status : undefined;
    erroInterno("painel/ifood/sincronizar", error); // mantém o log no terminal
    return NextResponse.json({
      success: false,
      error: `Falhou${status ? ` (${status})` : ""}: ${error?.message || String(error)}`,
    });
  }
}
