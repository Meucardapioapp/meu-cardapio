import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getDonoAutenticado, naoAutenticado, erroInterno } from "@/lib/server/auth";
import { limitar } from "@/lib/server/rate-limit";
import {
  IfoodError,
  solicitarUserCode,
  obterTokenPorAutorizacao,
  salvarPendenteIfood,
  lerPendenteIfood,
  salvarConexaoIfood,
  listarMerchants,
  statusConexaoIfood,
  desconectarIfood,
} from "@/lib/server/ifood";

/** Estado da conexão iFood do restaurante logado. */
export async function GET(req: NextRequest) {
  try {
    const dono = await getDonoAutenticado(req);
    if (!dono) return naoAutenticado();
    const status = await statusConexaoIfood(dono.restaurante.id);
    return NextResponse.json({ success: true, ...status });
  } catch (error) {
    return erroInterno("painel/ifood GET", error);
  }
}

const esquema = z.object({
  acao: z.enum(["iniciar", "concluir", "desconectar"]),
  // Código que o iFood deu ao lojista (fluxo "Ativar integração por código").
  codigo: z.string().max(40).optional(),
});

export async function POST(req: NextRequest) {
  try {
    if (!(await limitar(req, "painel-ifood", 20, 60))) {
      return NextResponse.json(
        { success: false, error: "Muitas tentativas. Aguarde um pouco." },
        { status: 429 }
      );
    }

    const dono = await getDonoAutenticado(req);
    if (!dono) return naoAutenticado();

    const validacao = esquema.safeParse(await req.json().catch(() => null));
    if (!validacao.success) {
      return NextResponse.json({ success: false, error: "Dados inválidos." }, { status: 400 });
    }

    const restauranteId = dono.restaurante.id;
    const { acao } = validacao.data;

    // ----- Passo 1: gerar o código para o restaurante autorizar -----
    if (acao === "iniciar") {
      const uc = await solicitarUserCode();
      await salvarPendenteIfood(restauranteId, uc.userCode, uc.verifier, uc.expiraEmSeg);
      return NextResponse.json({
        success: true,
        userCode: uc.userCode,
        url: uc.urlAutorizacao,
        expiraEmSeg: uc.expiraEmSeg,
      });
    }

    // ----- Passo 2: depois que o restaurante autorizou, trocar por token -----
    if (acao === "concluir") {
      const codigoManual = (validacao.data.codigo || "").trim().toUpperCase();

      // O verifier SEMPRE vem do userCode que nós geramos (fica no pendente).
      // O iFood, ao autorizar, devolve ao lojista um código de troca; esse
      // código é trocado JUNTO com o nosso verifier.
      const pend = await lerPendenteIfood(restauranteId);
      let codigoParaTrocar: string;
      let verifier: string | undefined;
      if (codigoManual) {
        codigoParaTrocar = codigoManual;
        verifier = pend?.verifier; // pareia o código do iFood com o nosso verifier
      } else {
        if (!pend) {
          return NextResponse.json(
            { success: false, error: "Gere o código de novo e autorize no iFood." },
            { status: 400 }
          );
        }
        codigoParaTrocar = pend.userCode;
        verifier = pend.verifier;
      }

      let token;
      try {
        token = await obterTokenPorAutorizacao(codigoParaTrocar, verifier);
      } catch (e) {
        // Mostra a causa real do iFood (status + mensagem) para depurar.
        if (e instanceof IfoodError) {
          return NextResponse.json({
            success: false,
            pendente: true,
            error: `iFood ${e.status || ""}: ${e.message}`.trim(),
          });
        }
        throw e;
      }

      // Descobre a loja (merchant) que autorizou, para dar baixa nos pedidos depois.
      let merchantId: string | null = null;
      try {
        const lojas = await listarMerchants(token.accessToken);
        merchantId = lojas[0]?.id ?? null;
      } catch {
        // segue sem o merchant; dá para resolver depois
      }

      await salvarConexaoIfood(restauranteId, token, merchantId);
      return NextResponse.json({ success: true, conectado: true, merchantId });
    }

    // ----- Desconectar -----
    await desconectarIfood(restauranteId);
    return NextResponse.json({ success: true, conectado: false });
  } catch (error) {
    return erroInterno("painel/ifood POST", error);
  }
}
