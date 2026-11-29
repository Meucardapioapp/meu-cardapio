"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { apiFetch } from "@/utils/apiFetch";

type StatusIfood = {
  conectado: boolean;
  merchantId: string | null;
  pendente: { userCode: string; expiraEm: string } | null;
};

export default function IntegracoesPage() {
  const [pixelId, setPixelId] = useState("");
  const [restauranteId, setRestauranteId] = useState("");
  const [carregando, setCarregando] = useState(true);
  const [salvando, setSalvando] = useState(false);

  // iFood
  const [ifoodCarregando, setIfoodCarregando] = useState(true);
  const [ifood, setIfood] = useState<StatusIfood>({ conectado: false, merchantId: null, pendente: null });
  const [codigo, setCodigo] = useState<{ userCode: string; url: string } | null>(null);
  const [ifoodBusy, setIfoodBusy] = useState<"" | "iniciar" | "concluir" | "desconectar">("");
  const [ifoodMsg, setIfoodMsg] = useState("");
  const [sincronizando, setSincronizando] = useState(false);
  const [syncMsg, setSyncMsg] = useState("");
  const [codigoManual, setCodigoManual] = useState("");

  useEffect(() => {
    carregarPixel();
    carregarIfood();
  }, []);

  async function carregarPixel() {
    try {
      setCarregando(true);
      const id = localStorage.getItem("restaurante_id") || "";
      if (!id) {
        console.error("Restaurante não encontrado no localStorage.");
        return;
      }
      setRestauranteId(id);
      const { data: restaurante, error } = await supabase
        .from("restaurantes")
        .select("id, meta_pixel_id")
        .eq("id", id)
        .single();
      if (error) {
        console.error("Erro ao buscar restaurante:", error);
        return;
      }
      if (restaurante) setPixelId(restaurante.meta_pixel_id || "");
    } catch (error) {
      console.error("Erro ao carregar Pixel:", error);
    } finally {
      setCarregando(false);
    }
  }

  async function salvarPixel() {
    try {
      if (!restauranteId) {
        alert("Restaurante não encontrado.");
        return;
      }
      const pixelLimpo = pixelId.replace(/\D/g, "");
      if (pixelId && !pixelLimpo) {
        alert("Digite um ID de Pixel válido.");
        return;
      }
      setSalvando(true);
      const { error } = await supabase
        .from("restaurantes")
        .update({ meta_pixel_id: pixelLimpo || null })
        .eq("id", restauranteId);
      if (error) {
        console.error("Erro ao salvar Pixel:", error);
        alert("Erro ao salvar o Meta Pixel.");
        return;
      }
      setPixelId(pixelLimpo);
      alert("Meta Pixel salvo com sucesso!");
    } catch (error) {
      console.error("Erro:", error);
      alert("Erro ao salvar o Meta Pixel.");
    } finally {
      setSalvando(false);
    }
  }

  // ---------------- iFood ----------------
  async function carregarIfood() {
    try {
      setIfoodCarregando(true);
      const r = await apiFetch("/api/painel/ifood");
      const d = await r.json().catch(() => null);
      if (d?.success) {
        setIfood({ conectado: !!d.conectado, merchantId: d.merchantId ?? null, pendente: d.pendente ?? null });
        // Se havia uma conexão pendente, deixa o código à mão de novo.
        if (!d.conectado && d.pendente?.userCode) {
          setCodigo({ userCode: d.pendente.userCode, url: "https://portal.ifood.com.br/apps/code" });
        }
      }
    } catch {
      // silencioso: mostra como desconectado
    } finally {
      setIfoodCarregando(false);
    }
  }

  async function conectarIfood() {
    try {
      setIfoodBusy("iniciar");
      setIfoodMsg("");
      const r = await apiFetch("/api/painel/ifood", {
        method: "POST",
        body: JSON.stringify({ acao: "iniciar" }),
      });
      const d = await r.json().catch(() => null);
      if (d?.success && d.userCode) {
        setCodigo({ userCode: d.userCode, url: d.url || "https://portal.ifood.com.br/apps/code" });
      } else {
        setIfoodMsg(d?.error || "Não foi possível gerar o código. Tente de novo.");
      }
    } catch {
      setIfoodMsg("Falha de conexão. Tente de novo.");
    } finally {
      setIfoodBusy("");
    }
  }

  async function jaAutorizei() {
    try {
      setIfoodBusy("concluir");
      setIfoodMsg("");
      const r = await apiFetch("/api/painel/ifood", {
        method: "POST",
        body: JSON.stringify({ acao: "concluir" }),
      });
      const d = await r.json().catch(() => null);
      if (d?.success && d.conectado) {
        setCodigo(null);
        setIfood({ conectado: true, merchantId: d.merchantId ?? null, pendente: null });
        setIfoodMsg("");
      } else {
        setIfoodMsg(
          d?.error || "Ainda não confirmamos. Autorize o código no iFood e tente de novo."
        );
      }
    } catch {
      setIfoodMsg("Falha de conexão. Tente de novo.");
    } finally {
      setIfoodBusy("");
    }
  }

  async function confirmarCodigoManual() {
    const codigo = codigoManual.trim();
    if (!codigo) return;
    try {
      setIfoodBusy("concluir");
      setIfoodMsg("");
      const r = await apiFetch("/api/painel/ifood", {
        method: "POST",
        body: JSON.stringify({ acao: "concluir", codigo }),
      });
      const d = await r.json().catch(() => null);
      if (d?.success && d.conectado) {
        setCodigo(null);
        setCodigoManual("");
        setIfood({ conectado: true, merchantId: d.merchantId ?? null, pendente: null });
      } else {
        setIfoodMsg(d?.error || "Não foi possível confirmar esse código.");
      }
    } catch {
      setIfoodMsg("Falha de conexão. Tente de novo.");
    } finally {
      setIfoodBusy("");
    }
  }

  async function sincronizarIfood() {
    try {
      setSincronizando(true);
      setSyncMsg("");
      const r = await apiFetch("/api/painel/ifood/sincronizar", {
        method: "POST",
        body: JSON.stringify({}),
      });
      const d = await r.json().catch(() => null);
      if (d?.success) {
        setSyncMsg(
          d.recebidos > 0
            ? `${d.recebidos} pedido(s) recebido(s)! Veja em Pedidos.`
            : "Nenhum pedido novo no iFood agora."
        );
      } else {
        setSyncMsg(d?.error || "Não foi possível verificar agora.");
      }
    } catch {
      setSyncMsg("Falha de conexão.");
    } finally {
      setSincronizando(false);
    }
  }

  async function desconectarIfood() {
    if (!confirm("Desconectar a loja do iFood deste restaurante?")) return;
    try {
      setIfoodBusy("desconectar");
      await apiFetch("/api/painel/ifood", {
        method: "POST",
        body: JSON.stringify({ acao: "desconectar" }),
      });
      setIfood({ conectado: false, merchantId: null, pendente: null });
      setCodigo(null);
      setIfoodMsg("");
    } catch {
      setIfoodMsg("Falha ao desconectar. Tente de novo.");
    } finally {
      setIfoodBusy("");
    }
  }

  return (
    <div className="min-h-screen bg-[#F8F6F4] p-6 md:p-10">
      <div className="mx-auto max-w-4xl">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900">Integrações</h1>
          <p className="mt-2 text-gray-500">Conecte ferramentas externas ao seu cardápio.</p>
        </div>

        {/* ---------------- iFood ---------------- */}
        <div className="mb-6 rounded-3xl border border-gray-200 bg-white p-6 shadow-sm md:p-8">
          <div className="mb-4 flex items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-bold text-gray-900">iFood</h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-gray-500">
                Conecte a loja do iFood para os pedidos caírem direto aqui no seu sistema.
              </p>
            </div>
            {ifood.conectado && (
              <span className="shrink-0 rounded-full bg-green-100 px-3 py-1 text-xs font-bold text-green-700">
                Conectado
              </span>
            )}
          </div>

          {ifoodCarregando ? (
            <p className="text-sm text-gray-500">Carregando…</p>
          ) : ifood.conectado ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-gray-700">
                Loja conectada{ifood.merchantId ? ` · ID ${ifood.merchantId}` : ""}.
              </p>
              <button
                type="button"
                onClick={desconectarIfood}
                disabled={ifoodBusy !== ""}
                className="rounded-xl border border-gray-300 px-5 py-2.5 text-sm font-semibold text-gray-700 transition hover:bg-gray-50 disabled:opacity-60"
              >
                {ifoodBusy === "desconectar" ? "Desconectando…" : "Desconectar"}
              </button>
            </div>
          ) : codigo ? (
            <div className="rounded-2xl bg-[#F8F6F4] p-5">
              <p className="text-sm text-gray-700">Para conectar, faça isto:</p>
              <ol className="mt-3 space-y-2 text-sm text-gray-700">
                <li>
                  1. Abra{" "}
                  <a
                    href={codigo.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-[#6D1F2F] underline"
                  >
                    portal.ifood.com.br/apps/code
                  </a>{" "}
                  e entre com a conta iFood da sua loja.
                </li>
                <li>2. Digite o código abaixo e confirme a autorização.</li>
                <li>3. Volte aqui e toque em “Já autorizei”.</li>
              </ol>

              <div className="my-4 flex items-center justify-center rounded-xl border-2 border-dashed border-[#6D1F2F]/40 bg-white py-4">
                <span className="text-3xl font-black tracking-[0.3em] text-[#6D1F2F]">
                  {codigo.userCode}
                </span>
              </div>

              {ifoodMsg && <p className="mb-3 text-sm font-medium text-amber-700">{ifoodMsg}</p>}

              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  onClick={jaAutorizei}
                  disabled={ifoodBusy !== ""}
                  className="rounded-xl bg-[#6D1F2F] px-6 py-3 font-semibold text-white transition hover:bg-[#531723] disabled:opacity-60"
                >
                  {ifoodBusy === "concluir" ? "Confirmando…" : "Já autorizei"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCodigo(null);
                    setIfoodMsg("");
                  }}
                  disabled={ifoodBusy !== ""}
                  className="rounded-xl border border-gray-300 px-6 py-3 font-semibold text-gray-700 transition hover:bg-gray-50 disabled:opacity-60"
                >
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            <div>
              {ifoodMsg && <p className="mb-3 text-sm font-medium text-amber-700">{ifoodMsg}</p>}
              <button
                type="button"
                onClick={conectarIfood}
                disabled={ifoodBusy !== ""}
                className="rounded-xl bg-[#6D1F2F] px-6 py-3 font-semibold text-white transition hover:bg-[#531723] disabled:opacity-60"
              >
                {ifoodBusy === "iniciar" ? "Gerando código…" : "Conectar iFood"}
              </button>
            </div>
          )}

          {!ifoodCarregando && !ifood.conectado && (
            <div className="mt-5 border-t border-gray-100 pt-4">
              <p className="text-sm font-semibold text-gray-900">
                Já tem um código do iFood?
              </p>
              <p className="mt-1 text-xs text-gray-500">
                Se o iFood te deu um código ao autorizar, cole aqui.
              </p>
              <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={codigoManual}
                  onChange={(e) => setCodigoManual(e.target.value.toUpperCase())}
                  placeholder="Ex: NVFT-KJZN"
                  className="flex-1 rounded-xl border border-gray-300 px-4 py-2.5 outline-none transition focus:border-[#6D1F2F] focus:ring-1 focus:ring-[#6D1F2F]"
                />
                <button
                  type="button"
                  onClick={confirmarCodigoManual}
                  disabled={ifoodBusy !== "" || !codigoManual.trim()}
                  className="rounded-xl bg-[#6D1F2F] px-5 py-2.5 font-semibold text-white transition hover:bg-[#531723] disabled:opacity-60"
                >
                  {ifoodBusy === "concluir" ? "Confirmando…" : "Confirmar código"}
                </button>
              </div>
            </div>
          )}

          <div className="mt-5 border-t border-gray-100 pt-4">
            <button
              type="button"
              onClick={sincronizarIfood}
              disabled={sincronizando}
              className="text-sm font-semibold text-[#6D1F2F] hover:underline disabled:opacity-60"
            >
              {sincronizando ? "Verificando…" : "Verificar pedidos do iFood agora (teste)"}
            </button>
            {syncMsg && <p className="mt-2 text-sm text-gray-600">{syncMsg}</p>}
          </div>
        </div>

        {/* ---------------- Meta Pixel ---------------- */}
        <div className="rounded-3xl border border-gray-200 bg-white p-6 shadow-sm md:p-8">
          <div className="mb-6">
            <h2 className="text-xl font-bold text-gray-900">Meta Pixel</h2>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-gray-500">
              Adicione o ID do seu Meta Pixel para acompanhar ações realizadas pelos clientes no seu
              cardápio e medir os resultados das campanhas do Facebook e Instagram.
            </p>
          </div>

          <div className="mb-6">
            <label className="mb-2 block text-sm font-semibold text-gray-900">ID do Pixel</label>
            <input
              type="text"
              inputMode="numeric"
              value={pixelId}
              onChange={(e) => setPixelId(e.target.value.replace(/\D/g, ""))}
              disabled={carregando}
              placeholder="Ex: 123456789012345"
              className="w-full rounded-xl border border-gray-300 px-4 py-3 outline-none transition focus:border-[#6D1F2F] focus:ring-1 focus:ring-[#6D1F2F]"
            />
            <p className="mt-2 text-xs text-gray-500">
              Você encontra esse número no Gerenciador de Eventos da Meta.
            </p>
          </div>

          <button
            type="button"
            onClick={salvarPixel}
            disabled={salvando || carregando}
            className="rounded-xl bg-[#6D1F2F] px-6 py-3 font-semibold text-white transition hover:bg-[#531723] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {carregando ? "Carregando..." : salvando ? "Salvando..." : "Salvar integração"}
          </button>
        </div>
      </div>
    </div>
  );
}
