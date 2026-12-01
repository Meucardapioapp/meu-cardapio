"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Banknote, Coins, Gift, Loader2, Minus, PartyPopper, Plus, Save, Sparkles } from "lucide-react";
import { apiFetch } from "@/utils/apiFetch";
import { textoDoPremio, type ProgramaFidelidade, type RecompensaModo } from "@/lib/fidelidade";

const COR = "#6D1F2F";

function lerValor(texto: string) {
  const n = Number(texto.replace(/\./g, "").replace(",", "."));
  return Number.isFinite(n) ? n : 0;
}
const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

/** Selo "Recomendada". */
function SeloRecomendada() {
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-800 text-[11px] font-bold px-2 py-0.5">
      <Sparkles size={11} /> Recomendada
    </span>
  );
}

export default function FidelidadePage() {
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);
  const [comPremio, setComPremio] = useState(0);

  // Liga/desliga geral + modo
  const [ligado, setLigado] = useState(false);
  const [modo, setModo] = useState<RecompensaModo>("ambos");

  // Selos
  const [pedidos, setPedidos] = useState(10);
  const [tipo, setTipo] = useState<"dinheiro" | "produto">("dinheiro");
  const [valor, setValor] = useState("10,00");
  const [premio, setPremio] = useState("");

  // Cashback
  const [cbTipo, setCbTipo] = useState<"percentual" | "valor">("percentual");
  const [cbPercentual, setCbPercentual] = useState("5");
  const [cbValor, setCbValor] = useState("2,00");
  const [cbExpira, setCbExpira] = useState(60);
  const [cbMin, setCbMin] = useState("0,00");

  const temSelos = modo === "fidelidade" || modo === "ambos";
  const temCashback = modo === "cashback" || modo === "ambos";

  useEffect(() => {
    apiFetch("/api/painel/fidelidade")
      .then((r) => r.json())
      .then((d) => {
        const p: ProgramaFidelidade | null = d?.programa ?? null;
        if (p) {
          const selosOn = p.ativo;
          const cbOn = p.cashbackAtivo;
          setLigado(selosOn || cbOn);
          setModo(selosOn && cbOn ? "ambos" : cbOn ? "cashback" : "fidelidade");
          setPedidos(p.pedidosNecessarios);
          setTipo(p.tipoPremio);
          if (p.valorDesconto > 0) setValor(p.valorDesconto.toFixed(2).replace(".", ","));
          setPremio(p.premioDescricao);
          setCbTipo(p.cashbackTipo);
          if (p.cashbackPercentual > 0) setCbPercentual(String(p.cashbackPercentual));
          if (p.cashbackValor > 0) setCbValor(p.cashbackValor.toFixed(2).replace(".", ","));
          setCbExpira(p.cashbackExpiraDias);
          if (p.cashbackMinResgate > 0) setCbMin(p.cashbackMinResgate.toFixed(2).replace(".", ","));
        }
        setComPremio(Number(d?.comPremio || 0));
      })
      .catch(() => toast.error("Não foi possível carregar."))
      .finally(() => setCarregando(false));
  }, []);

  async function salvar(novoLigado = ligado, novoModo = modo) {
    const selosOn = novoLigado && (novoModo === "fidelidade" || novoModo === "ambos");
    const cbOn = novoLigado && (novoModo === "cashback" || novoModo === "ambos");
    setSalvando(true);
    try {
      const resposta = await apiFetch("/api/painel/fidelidade", {
        method: "PUT",
        body: JSON.stringify({
          ativo: selosOn,
          pedidosNecessarios: pedidos,
          tipoPremio: tipo,
          valorDesconto: lerValor(valor),
          premioDescricao: premio,
          cashbackAtivo: cbOn,
          cashbackTipo: cbTipo,
          cashbackPercentual: Number(cbPercentual) || 0,
          cashbackValor: lerValor(cbValor),
          cashbackExpiraDias: cbExpira,
          cashbackMinResgate: lerValor(cbMin),
        }),
      });
      const d = await resposta.json();
      if (!d.success) {
        toast.error(d.error || "Não foi possível salvar.");
        return false;
      }
      toast.success(novoLigado ? "Programa ativo no seu cardápio!" : "Programa salvo (desligado).");
      return true;
    } finally {
      setSalvando(false);
    }
  }

  async function alternar() {
    const novo = !ligado;
    if (await salvar(novo)) setLigado(novo);
  }

  const textoPremio = textoDoPremio({
    tipoPremio: tipo,
    valorDesconto: lerValor(valor),
    premioDescricao: premio.trim(),
  });

  // Prévia do cashback: num pedido de R$ 100 de produtos
  const cashbackExemplo =
    cbTipo === "valor" ? lerValor(cbValor) : Math.round(((100 * (Number(cbPercentual) || 0)) / 100) * 100) / 100;

  if (carregando) {
    return (
      <div className="flex justify-center py-24">
        <Loader2 className="h-7 w-7 animate-spin text-zinc-500" />
      </div>
    );
  }

  const cardModo = (
    valorModo: RecompensaModo,
    titulo: string,
    desc: string,
    icone: React.ReactNode,
    recomendada = false
  ) => (
    <button
      type="button"
      onClick={() => setModo(valorModo)}
      className="rounded-2xl border-2 p-4 text-left relative"
      style={{ borderColor: modo === valorModo ? COR : "#E4E4E7" }}
    >
      <div className="flex items-center justify-between">
        {icone}
        {recomendada && <SeloRecomendada />}
      </div>
      <p className="mt-2 font-bold">{titulo}</p>
      <p className="text-sm text-zinc-500">{desc}</p>
    </button>
  );

  return (
    <div className="max-w-5xl mx-auto">
      <h1 className="text-2xl sm:text-3xl font-black text-zinc-900">Fidelidade & Cashback</h1>
      <p className="text-sm text-zinc-500 mt-1">
        Recompense quem pede de novo. Você escolhe entre selos, cashback, ou os dois juntos.
      </p>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_380px]">
        {/* Configuração */}
        <div className="space-y-4">
          <div className="rounded-2xl bg-white border p-5 flex items-center gap-4">
            <div className="flex-1">
              <p className="font-bold text-zinc-900">Mostrar no meu cardápio</p>
              <p className="text-sm text-zinc-500">
                {ligado ? "Ligado: aparece para seus clientes." : "Desligado: não aparece para os clientes."}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={ligado}
              disabled={salvando}
              onClick={alternar}
              className={`relative w-14 h-8 rounded-full transition shrink-0 ${ligado ? "bg-green-500" : "bg-zinc-300"}`}
            >
              <span className={`absolute top-1 w-6 h-6 rounded-full bg-white shadow transition-all ${ligado ? "left-7" : "left-1"}`} />
            </button>
          </div>

          {/* Modo de recompensa */}
          <div className="rounded-2xl bg-white border p-5">
            <p className="font-bold text-zinc-900">O que você quer oferecer?</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              {cardModo("fidelidade", "Selos", "Juntou X pedidos, ganha um prêmio.", <Gift size={22} style={{ color: COR }} />)}
              {cardModo("cashback", "Cashback", "Parte do valor volta para o cliente.", <Coins size={22} style={{ color: COR }} />)}
              {cardModo("ambos", "Os dois", "Selos + cashback juntos.", <PartyPopper size={22} style={{ color: COR }} />, true)}
            </div>
          </div>

          {/* ---------- Config dos SELOS ---------- */}
          {temSelos && (
            <>
              <div className="rounded-2xl bg-white border p-5">
                <p className="font-bold text-zinc-900">A cada quantos pedidos o cliente ganha o prêmio?</p>
                <div className="mt-3 flex items-center gap-3">
                  <button type="button" onClick={() => setPedidos((n) => Math.max(2, n - 1))} className="w-12 h-12 rounded-xl border flex items-center justify-center" aria-label="Menos">
                    <Minus size={18} />
                  </button>
                  <span className="w-16 text-center text-3xl font-black">{pedidos}</span>
                  <button type="button" onClick={() => setPedidos((n) => Math.min(50, n + 1))} className="w-12 h-12 rounded-xl border flex items-center justify-center" aria-label="Mais">
                    <Plus size={18} />
                  </button>
                  <span className="text-zinc-500">pedidos</span>
                </div>
              </div>

              <div className="rounded-2xl bg-white border p-5">
                <p className="font-bold text-zinc-900">Qual é o prêmio?</p>
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <button type="button" onClick={() => setTipo("dinheiro")} className="rounded-2xl border-2 p-4 text-left" style={{ borderColor: tipo === "dinheiro" ? COR : "#E4E4E7" }}>
                    <Banknote size={22} style={{ color: COR }} />
                    <p className="mt-2 font-bold">Desconto em dinheiro</p>
                    <p className="text-sm text-zinc-500">Ex.: R$ 10,00 de desconto no pedido</p>
                  </button>
                  <button type="button" onClick={() => setTipo("produto")} className="rounded-2xl border-2 p-4 text-left" style={{ borderColor: tipo === "produto" ? COR : "#E4E4E7" }}>
                    <Gift size={22} style={{ color: COR }} />
                    <p className="mt-2 font-bold">Um produto de brinde</p>
                    <p className="text-sm text-zinc-500">Ex.: 1 pizza doce, 1 sobremesa</p>
                  </button>
                </div>

                {tipo === "dinheiro" ? (
                  <label className="block mt-4">
                    <span className="text-sm font-semibold text-zinc-700">Valor do desconto</span>
                    <div className="mt-1 flex items-center gap-2 rounded-xl border px-3 h-12">
                      <span className="text-zinc-500">R$</span>
                      <input value={valor} onChange={(e) => setValor(e.target.value.replace(/[^\d,]/g, ""))} inputMode="decimal" className="flex-1 text-base font-semibold outline-none" placeholder="10,00" />
                    </div>
                  </label>
                ) : (
                  <label className="block mt-4">
                    <span className="text-sm font-semibold text-zinc-700">Qual produto o cliente ganha?</span>
                    <input value={premio} onChange={(e) => setPremio(e.target.value.slice(0, 80))} className="mt-1 w-full rounded-xl border px-3 h-12 text-base outline-none" placeholder="1 pizza doce de morango" />
                    <span className="text-xs text-zinc-500">O brinde aparece no pedido e na comanda, com valor R$ 0,00.</span>
                  </label>
                )}
              </div>
            </>
          )}

          {/* ---------- Config do CASHBACK ---------- */}
          {temCashback && (
            <div className="rounded-2xl bg-white border p-5">
              <p className="font-bold text-zinc-900 flex items-center gap-2">
                <Coins size={18} style={{ color: COR }} /> Cashback
              </p>
              <p className="text-sm text-zinc-500">Parte do valor do pedido vira saldo para o cliente usar no próximo.</p>

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <button type="button" onClick={() => setCbTipo("percentual")} className="rounded-2xl border-2 p-4 text-left relative" style={{ borderColor: cbTipo === "percentual" ? COR : "#E4E4E7" }}>
                  <div className="flex items-center justify-between">
                    <span className="font-bold">Percentual (%)</span>
                    <SeloRecomendada />
                  </div>
                  <p className="text-sm text-zinc-500 mt-1">Acompanha o tamanho do pedido. Ex.: 5% de cashback.</p>
                </button>
                <button type="button" onClick={() => setCbTipo("valor")} className="rounded-2xl border-2 p-4 text-left" style={{ borderColor: cbTipo === "valor" ? COR : "#E4E4E7" }}>
                  <span className="font-bold">Valor fixo (R$)</span>
                  <p className="text-sm text-zinc-500 mt-1">O mesmo valor em todo pedido. Ex.: R$ 2,00.</p>
                </button>
              </div>

              {cbTipo === "percentual" ? (
                <label className="block mt-4">
                  <span className="text-sm font-semibold text-zinc-700">Quantos % de cashback?</span>
                  <div className="mt-1 flex items-center gap-2 rounded-xl border px-3 h-12">
                    <input value={cbPercentual} onChange={(e) => setCbPercentual(e.target.value.replace(/[^\d]/g, "").slice(0, 3))} inputMode="numeric" className="flex-1 text-base font-semibold outline-none" placeholder="5" />
                    <span className="text-zinc-500">%</span>
                  </div>
                  <span className="text-xs text-zinc-500">Dica: entre 3% e 7% costuma funcionar bem sem pesar na margem.</span>
                </label>
              ) : (
                <label className="block mt-4">
                  <span className="text-sm font-semibold text-zinc-700">Valor do cashback por pedido</span>
                  <div className="mt-1 flex items-center gap-2 rounded-xl border px-3 h-12">
                    <span className="text-zinc-500">R$</span>
                    <input value={cbValor} onChange={(e) => setCbValor(e.target.value.replace(/[^\d,]/g, ""))} inputMode="decimal" className="flex-1 text-base font-semibold outline-none" placeholder="2,00" />
                  </div>
                </label>
              )}

              <div className="mt-4">
                <span className="text-sm font-semibold text-zinc-700">O cashback expira em quanto tempo?</span>
                <div className="mt-2 flex flex-wrap gap-2">
                  {[
                    { d: 0, label: "Não expira" },
                    { d: 30, label: "30 dias" },
                    { d: 60, label: "60 dias", rec: true },
                    { d: 90, label: "90 dias" },
                  ].map((op) => (
                    <button
                      key={op.d}
                      type="button"
                      onClick={() => setCbExpira(op.d)}
                      className="rounded-xl border-2 px-3 h-11 text-sm font-semibold flex items-center gap-2"
                      style={{ borderColor: cbExpira === op.d ? COR : "#E4E4E7" }}
                    >
                      {op.label}
                      {op.rec && <SeloRecomendada />}
                    </button>
                  ))}
                </div>
                <span className="text-xs text-zinc-500 mt-1 block">Ter prazo faz o cliente voltar mais rápido para não perder o saldo.</span>
              </div>

              <label className="block mt-4">
                <span className="text-sm font-semibold text-zinc-700">Saldo mínimo para o cliente usar (opcional)</span>
                <div className="mt-1 flex items-center gap-2 rounded-xl border px-3 h-12">
                  <span className="text-zinc-500">R$</span>
                  <input value={cbMin} onChange={(e) => setCbMin(e.target.value.replace(/[^\d,]/g, ""))} inputMode="decimal" className="flex-1 text-base font-semibold outline-none" placeholder="0,00" />
                </div>
                <span className="text-xs text-zinc-500">Deixe R$ 0,00 para o cliente poder usar qualquer valor.</span>
              </label>
            </div>
          )}

          <div className="rounded-2xl bg-emerald-50 border border-emerald-100 p-4 text-sm text-emerald-900 leading-6">
            <strong>Todos os pedidos contam:</strong> Pix pago, dinheiro e cartão na entrega. Pedido recusado ou
            cancelado não conta. O cliente escolhe usar ou guardar na hora do pagamento.
            {comPremio > 0 && temSelos && (
              <>
                <br />
                Hoje <strong>{comPremio}</strong> {comPremio === 1 ? "cliente está" : "clientes estão"} com o prêmio liberado.
              </>
            )}
          </div>

          <button onClick={() => salvar()} disabled={salvando} className="w-full sm:w-auto h-12 px-6 rounded-xl bg-[#6D1F2F] text-white font-bold flex items-center justify-center gap-2 disabled:opacity-60">
            {salvando ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />}
            Salvar
          </button>
        </div>

        {/* Prévia */}
        <div className="space-y-4">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-500">Como o cliente vê</p>

          {temSelos && (
            <div className="rounded-2xl bg-white border p-4 text-center">
              <p className="text-sm text-zinc-800">
                Junte <strong>{pedidos} pedidos</strong> e ganhe <strong style={{ color: COR }}>{textoPremio}</strong>!
              </p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                {Array.from({ length: pedidos }).map((_, i) => (
                  <span key={i} className="w-7 h-7 rounded-full border-2 flex items-center justify-center text-[10px] font-bold" style={{ borderColor: COR, backgroundColor: i < 3 ? COR : "transparent", color: i < 3 ? "white" : COR }}>
                    {i + 1}
                  </span>
                ))}
              </div>
              <p className="mt-2 text-xs text-zinc-500">Faltam {Math.max(pedidos - 3, 0)} pedidos para o seu prêmio.</p>
            </div>
          )}

          {temCashback && (
            <div className="rounded-2xl p-5 text-center text-white" style={{ backgroundColor: COR }}>
              <Coins className="mx-auto" size={28} />
              <p className="mt-2 text-sm text-white/90">Num pedido de {reais(100)} em produtos, o cliente ganha</p>
              <p className="mt-1 text-3xl font-black">{reais(cashbackExemplo)}</p>
              <p className="text-white/90 text-sm">de cashback para o próximo pedido</p>
              {cbExpira > 0 && <p className="mt-1 text-xs text-white/70">Válido por {cbExpira} dias</p>}
            </div>
          )}

          <div className="rounded-2xl bg-white border p-4 text-sm">
            <p className="font-bold mb-2">No pagamento</p>
            <div className="flex justify-between text-zinc-700"><span>Produtos</span><span>R$ 100,00</span></div>
            <div className="flex justify-between text-zinc-700"><span>Taxa de entrega</span><span>R$ 15,00</span></div>
            {temSelos && tipo === "dinheiro" && (
              <div className="flex justify-between text-green-700 font-semibold"><span>Cliente fiel</span><span>- {textoPremio.replace(" de desconto", "")}</span></div>
            )}
            {temCashback && (
              <div className="flex justify-between text-green-700 font-semibold"><span>Cashback usado</span><span>- {reais(cashbackExemplo)}</span></div>
            )}
            <div className="mt-2 pt-2 border-t flex justify-between font-black">
              <span>Total</span>
              <span>
                {Math.max(
                  115 -
                    (temSelos && tipo === "dinheiro" ? Math.min(lerValor(valor), 115) : 0) -
                    (temCashback ? cashbackExemplo : 0),
                  0
                ).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
