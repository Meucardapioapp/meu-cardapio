"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Bike, MapPin, X, Loader2 } from "lucide-react";
import { apiFetch } from "@/utils/apiFetch";

/**
 * Entrega sob demanda do iFood (entregador parceiro) na tela de pedidos.
 * Fluxo: Cotar -> Confirmar (solicita entregador) -> acompanhar/cancelar.
 *
 * Cenários de homologação cobertos aqui:
 *  - Cenário 3 (pedido externo): cotação + criação do pedido + pickupCode
 *  - Cenário 5 (cancelamento): lista dinâmica de motivos + seleção + cancel
 *
 * Enquanto o módulo não estiver homologado/ligado (IFOOD_ENTREGA_ATIVA),
 * a API responde { indisponivel:true } e a seção mostra o aviso.
 */

export type PedidoEntrega = {
  id: number;
  entrega_ifood_id?: string | null;
  entrega_ifood_status?: string | null;
  entrega_ifood_pickup_code?: string | null;
};

type Cotacao = { disponivel: boolean; valorFrete: number | null; tempoEstimadoMin: number | null; motivoIndisponivel?: string };
type Motivo = { codigo: string; descricao: string };

const reais = (v: number | null | undefined) =>
  v == null ? "—" : v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export default function EntregaIfood({
  pedido,
  onAtualizar,
}: {
  pedido: PedidoEntrega;
  onAtualizar?: (campos: Partial<PedidoEntrega>) => void;
}) {
  const [carregando, setCarregando] = useState<string | null>(null);
  const [cotacao, setCotacao] = useState<Cotacao | null>(null);
  const [indisponivel, setIndisponivel] = useState(false);

  // cancelamento
  const [modalCancelar, setModalCancelar] = useState(false);
  const [motivos, setMotivos] = useState<Motivo[]>([]);
  const [motivoSel, setMotivoSel] = useState<string>("");

  const jaSolicitada = Boolean(pedido.entrega_ifood_id) && pedido.entrega_ifood_status !== "cancelada";
  const cancelada = pedido.entrega_ifood_status === "cancelada";

  async function chamar(acao: string, extra: Record<string, unknown> = {}) {
    const r = await apiFetch("/api/painel/ifood/entrega", {
      method: "POST",
      body: JSON.stringify({ acao, pedidoId: pedido.id, ...extra }),
    });
    const d = await r.json().catch(() => ({}));
    if (d?.indisponivel) {
      setIndisponivel(true);
      return null;
    }
    if (!r.ok || d?.success === false) {
      throw new Error(d?.error || "Não foi possível completar a ação.");
    }
    return d;
  }

  async function cotar() {
    setCarregando("cotar");
    try {
      const d = await chamar("cotar");
      if (d) {
        const cot = d.cotacao;
        // Em homologação (iFood ainda não liberou): mostra "em breve", sem erro.
        if (cot && !cot.disponivel && /homologa|breve/i.test(cot.motivoIndisponivel || "")) {
          setIndisponivel(true);
          return;
        }
        setCotacao(cot);
        if (!cot?.disponivel) {
          toast.error(cot?.motivoIndisponivel || "Sem entregador iFood para este endereço.");
        }
      }
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setCarregando(null);
    }
  }

  async function solicitar() {
    setCarregando("solicitar");
    try {
      const d = await chamar("solicitar");
      if (d) {
        toast.success("Entregador iFood chamado!");
        onAtualizar?.({
          entrega_ifood_id: d.entrega?.orderId,
          entrega_ifood_status: "solicitada",
          entrega_ifood_pickup_code: d.entrega?.pickupCode ?? null,
        });
        setCotacao(null);
      }
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setCarregando(null);
    }
  }

  async function abrirCancelar() {
    setModalCancelar(true);
    setMotivos([]);
    setMotivoSel("");
    setCarregando("motivos");
    try {
      const d = await chamar("motivos");
      if (d) {
        setMotivos(d.motivos || []);
        if (d.motivos?.[0]) setMotivoSel(d.motivos[0].codigo);
      }
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setCarregando(null);
    }
  }

  async function confirmarCancelamento() {
    const m = motivos.find((x) => x.codigo === motivoSel);
    setCarregando("cancelar");
    try {
      const d = await chamar("cancelar", { cancelCodigo: m?.codigo, cancelDescricao: m?.descricao });
      if (d) {
        toast.success("Entrega iFood cancelada.");
        onAtualizar?.({ entrega_ifood_status: "cancelada" });
        setModalCancelar(false);
      }
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setCarregando(null);
    }
  }

  return (
    <section className="bg-white rounded-2xl border p-4">
      <p className="text-xs uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
        <Bike size={14} className="text-[#EA1D2C]" /> Entrega iFood
      </p>

      {/* Já solicitada: mostra status + pickupCode + ações */}
      {jaSolicitada ? (
        <div className="mt-2">
          <p className="font-bold text-lg">🛵 Entregador iFood a caminho</p>
          <p className="text-sm text-zinc-500">Status: {pedido.entrega_ifood_status}</p>
          {pedido.entrega_ifood_pickup_code && (
            <div className="mt-2 inline-flex items-center gap-2 rounded-xl bg-amber-50 border border-amber-200 px-3 py-2">
              <span className="text-xs text-amber-700 uppercase tracking-wide">Código de retirada</span>
              <span className="font-mono font-bold text-lg text-amber-900">{pedido.entrega_ifood_pickup_code}</span>
            </div>
          )}
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              disabled={!!carregando}
              onClick={abrirCancelar}
              className="h-11 rounded-xl border border-red-300 text-red-700 font-semibold text-sm disabled:opacity-60"
            >
              Cancelar entrega
            </button>
          </div>
        </div>
      ) : cancelada ? (
        <p className="text-sm text-zinc-500 mt-2">Entrega iFood cancelada para este pedido.</p>
      ) : indisponivel ? (
        <div className="mt-2 rounded-xl bg-zinc-50 border border-zinc-200 px-3 py-2.5">
          <p className="text-sm font-semibold text-zinc-700">🛵 Em breve estará disponível</p>
          <p className="text-xs text-zinc-500 mt-0.5">A Entrega pelo iFood está sendo liberada e logo você poderá chamar um entregador parceiro por aqui.</p>
        </div>
      ) : cotacao ? (
        /* Cotação feita: mostra preço e confirma */
        <div className="mt-2">
          {cotacao.disponivel ? (
            <>
              <p className="text-sm text-zinc-600">
                Frete iFood: <span className="font-bold text-zinc-900">{reais(cotacao.valorFrete)}</span>
                {cotacao.tempoEstimadoMin ? ` · ~${cotacao.tempoEstimadoMin} min` : ""}
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button
                  disabled={!!carregando}
                  onClick={() => setCotacao(null)}
                  className="h-11 rounded-xl border font-semibold text-sm disabled:opacity-60"
                >
                  Voltar
                </button>
                <button
                  disabled={!!carregando}
                  onClick={solicitar}
                  className="h-11 rounded-xl bg-[#EA1D2C] text-white font-bold text-sm flex items-center justify-center gap-1.5 disabled:opacity-60"
                >
                  {carregando === "solicitar" ? <Loader2 size={16} className="animate-spin" /> : <Bike size={16} />}
                  Confirmar entregador
                </button>
              </div>
            </>
          ) : (
            <div className="mt-2">
              <p className="text-sm text-zinc-500">{cotacao.motivoIndisponivel || "Sem entregador iFood para este endereço."}</p>
              <button onClick={() => setCotacao(null)} className="mt-2 text-sm font-semibold text-[#6D1F2F] underline">
                Tentar de novo
              </button>
            </div>
          )}
        </div>
      ) : (
        /* Estado inicial: botão de cotar */
        <button
          disabled={!!carregando}
          onClick={cotar}
          className="mt-2 w-full h-12 rounded-xl bg-[#EA1D2C] text-white font-bold flex items-center justify-center gap-2 disabled:opacity-60"
        >
          {carregando === "cotar" ? <Loader2 size={18} className="animate-spin" /> : <Bike size={18} />}
          Chamar entregador iFood
        </button>
      )}

      {/* Modal de cancelamento com lista dinâmica de motivos */}
      {modalCancelar && (
        <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4" onClick={() => !carregando && setModalCancelar(false)}>
          <div className="bg-white rounded-2xl w-full max-w-md p-5" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold text-lg">Cancelar entrega iFood</h3>
              <button onClick={() => !carregando && setModalCancelar(false)} className="text-zinc-400">
                <X size={20} />
              </button>
            </div>

            {carregando === "motivos" ? (
              <div className="py-8 flex items-center justify-center text-zinc-500">
                <Loader2 size={20} className="animate-spin mr-2" /> Carregando motivos...
              </div>
            ) : motivos.length === 0 ? (
              <p className="text-sm text-zinc-500 py-4">Nenhum motivo de cancelamento disponível no momento.</p>
            ) : (
              <>
                <p className="text-sm text-zinc-500 mb-2">Escolha o motivo do cancelamento:</p>
                <div className="space-y-1.5 max-h-64 overflow-y-auto">
                  {motivos.map((m) => (
                    <label
                      key={m.codigo}
                      className={`flex items-start gap-2 rounded-xl border p-3 cursor-pointer ${
                        motivoSel === m.codigo ? "border-[#EA1D2C] bg-red-50" : "border-zinc-200"
                      }`}
                    >
                      <input
                        type="radio"
                        name="motivo-cancel"
                        checked={motivoSel === m.codigo}
                        onChange={() => setMotivoSel(m.codigo)}
                        className="mt-0.5 accent-[#EA1D2C]"
                      />
                      <span className="text-sm">{m.descricao}</span>
                    </label>
                  ))}
                </div>
                <button
                  disabled={!motivoSel || !!carregando}
                  onClick={confirmarCancelamento}
                  className="mt-4 w-full h-12 rounded-xl bg-[#EA1D2C] text-white font-bold flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  {carregando === "cancelar" ? <Loader2 size={18} className="animate-spin" /> : null}
                  Confirmar cancelamento
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
