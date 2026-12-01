"use client";

import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { comprimirImagem } from "@/lib/imagem";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  Copy,
  Library,
  PauseCircle,
  HelpCircle,
  ListChecks,
  Loader2,
  Plus,
  PlusCircle,
  Trash2,
  X,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { apiFetch } from "@/utils/apiFetch";
import { normalizarRegra, type RegraPreco } from "@/lib/precos";
import { precoAPartirDe } from "@/lib/dinheiro";
import { GRUPO_ADICIONAIS, chaveComplemento, chaveDoComplemento } from "@/lib/complementos";

/* ============================================================
   Tipos e utilidades
   ============================================================ */

type Opcao = { chave: string; nome: string; descricao: string; preco: string; naoConta?: boolean };

type Regra = "uma" | "ate" | "livre";

type Grupo = {
  chave: string;
  nome: string;
  regra: Regra;
  maximo: number; // usado quando regra = "ate"
  cobranca: RegraPreco; // como cobrar quando escolhe mais de uma (meio a meio)
  opcoes: Opcao[];
};

type Extra = { chave: string; nome: string; descricao: string; preco: string };

/** Complemento já usado em algum produto do restaurante ("Meus complementos"). */
type Cadastrado = { nome: string; grupo: string; preco: number; descricao: string; pausado: boolean; produtos: string[] };

const novaChave = () => crypto.randomUUID();

/** "1990" → "19,90" enquanto digita (máscara de dinheiro). */
function mascaraDinheiro(valor: string) {
  const digitos = valor.replace(/\D/g, "").replace(/^0+/, "").slice(0, 9);
  if (!digitos) return "";
  const centavos = digitos.padStart(3, "0");
  const inteiro = centavos.slice(0, -2).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${inteiro},${centavos.slice(-2)}`;
}

function paraNumero(valor: string) {
  return Number(String(valor || "0").replace(/\./g, "").replace(",", ".")) || 0;
}

function paraTexto(valor: number | string | null | undefined) {
  const n = Number(valor || 0);
  return n ? mascaraDinheiro(n.toFixed(2).replace(".", "")) : "";
}

const reais = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function regraDoBanco(minimo: number, maximo: number): { regra: Regra; maximo: number } {
  if (maximo >= 999) return { regra: "livre", maximo: 2 };
  if (minimo === 1 && maximo === 1) return { regra: "uma", maximo: 1 };
  return { regra: "ate", maximo: Math.max(2, maximo) };
}

function regraParaBanco(g: Grupo) {
  if (g.regra === "uma") return { minimo: 1, maximo: 1 };
  if (g.regra === "livre") return { minimo: 1, maximo: 999 };
  return { minimo: 1, maximo: Math.max(2, g.maximo) };
}

/** Escolha obrigatória como vem do banco → formato do formulário. */
function grupoDoBanco(g: any): Grupo {
  return {
    chave: novaChave(),
    nome: g.nome,
    ...regraDoBanco(Number(g.minimo ?? 1), Number(g.maximo ?? 1)),
    cobranca: normalizarRegra(g.regra_preco),
    opcoes: [...(g.grupo_obrigatorio_opcoes ?? [])]
      .sort((a: any, b: any) => (a.ordem ?? 0) - (b.ordem ?? 0))
      .map((o: any) => ({
        chave: novaChave(),
        nome: o.nome,
        descricao: o.descricao || "",
        preco: paraTexto(o.preco),
        naoConta: o.nao_conta === true,
      })),
  };
}

/** Adicional como vem do banco → formato do formulário. */
function extraDoBanco(a: any): Extra {
  return { chave: novaChave(), nome: a.nome, descricao: a.descricao || "", preco: paraTexto(a.preco) };
}

function textoRegra(g: Grupo) {
  if (g.regra === "uma") return "Escolha 1 opção";
  if (g.regra === "livre") return "Escolha pelo menos 1";
  return `Escolha de 1 até ${g.maximo}`;
}

const MODELOS = [
  { nome: "Escolha o tamanho", regra: "uma" as Regra, opcoes: ["Pequeno", "Médio", "Grande"] },
  { nome: "Escolha o sabor", regra: "uma" as Regra, opcoes: [] },
  { nome: "Meio a meio: escolha até 2 sabores", regra: "ate" as Regra, opcoes: [], cobranca: "maior" as RegraPreco },
  { nome: "Escolha a borda", regra: "uma" as Regra, opcoes: ["Sem borda", "Catupiry", "Cheddar"] },
  { nome: "Escolha a bebida", regra: "uma" as Regra, opcoes: [] },
  { nome: "Ponto da carne", regra: "uma" as Regra, opcoes: ["Mal passada", "Ao ponto", "Bem passada"] },
];

/* ============================================================
   Página
   ============================================================ */

export default function NovoProdutoPage() {
  return (
    <Suspense fallback={null}>
      <FormularioProduto />
    </Suspense>
  );
}

function FormularioProduto() {
  const produtoId = useSearchParams().get("id");
  const duplicarId = useSearchParams().get("duplicar");
  const idCarregar = produtoId ?? duplicarId;

  const [carregando, setCarregando] = useState(Boolean(idCarregar));
  const [salvando, setSalvando] = useState(false);
  const [limiteModal, setLimiteModal] = useState<{ limite: number; limitePago: number; trial: boolean } | null>(null);

  const [nome, setNome] = useState("");
  const [descricao, setDescricao] = useState("");
  const [categoria, setCategoria] = useState("");
  const [categorias, setCategorias] = useState<string[]>([]);
  const [preco, setPreco] = useState("");
  const [promocao, setPromocao] = useState(false);
  const [precoAntigo, setPrecoAntigo] = useState("");
  // Opções avançadas (ficam fechadas para não confundir)
  const [avancado, setAvancado] = useState(false);
  const [colunasNovas, setColunasNovas] = useState(false);
  const [promoPreco, setPromoPreco] = useState("");
  const [promoDias, setPromoDias] = useState<number[]>([]);
  const [promoInicio, setPromoInicio] = useState("");
  const [promoFim, setPromoFim] = useState("");
  const [controlarEstoque, setControlarEstoque] = useState(false);
  const [estoque, setEstoque] = useState("");
  const [sugerir, setSugerir] = useState(false);
  // Complementos grátis no total (SQL 26): ex.: açaí 300ml com 3 grátis, depois R$ 3,50 cada.
  const [colunaGratis, setColunaGratis] = useState(false);
  const [limitarGratis, setLimitarGratis] = useState(false);
  const [qtdGratis, setQtdGratis] = useState("3");
  const [precoExtra, setPrecoExtra] = useState("");
  const [imagemArquivo, setImagemArquivo] = useState<File | null>(null);
  const [imagemUrl, setImagemUrl] = useState("");
  const [grupos, setGrupos] = useState<Grupo[]>([]);
  const [extras, setExtras] = useState<Extra[]>([]);
  const [ajuda, setAjuda] = useState(false);
  const [copiar, setCopiar] = useState<null | "grupos" | "adicionais">(null);
  const [cadastrados, setCadastrados] = useState<Cadastrado[]>([]);
  // Onde entram os complementos escolhidos: numa escolha (chave do grupo) ou nos adicionais.
  const [usarCadastrados, setUsarCadastrados] = useState<null | { grupo: string } | { adicionais: true }>(null);

  useEffect(() => {
    apiFetch("/api/painel/complementos")
      .then((r) => r.json())
      .then((d) => d?.success && setCadastrados(d.complementos ?? []))
      .catch(() => {});
  }, []);

  // Pausado vale por grupo + nome ("Morango" de Frutas ≠ "Morango" de Cremes).
  const emFalta = useMemo(
    () => new Set(cadastrados.filter((c) => c.pausado).map((c) => chaveDoComplemento(c.grupo, c.nome))),
    [cadastrados]
  );
  const estaEmFalta = (grupo: string, nome: string) => Boolean(nome.trim()) && emFalta.has(chaveDoComplemento(grupo, nome));
  const inputFoto = useRef<HTMLInputElement>(null);

  useEffect(() => {
    async function carregar() {
      const restauranteId = localStorage.getItem("restaurante_id");
      if (!restauranteId) return;

      // Categorias, produto, grupos e adicionais em uma rodada só.
      const [{ data: cats }, produtoRes, gruposRes, adicionaisRes] = await Promise.all([
        supabase
          .from("categorias")
          .select("nome")
          .eq("restaurante_id", restauranteId)
          .order("ordem", { ascending: true }),
        idCarregar
          ? supabase.from("produtos").select("*").eq("id", idCarregar).maybeSingle()
          : Promise.resolve({ data: null }),
        idCarregar
          ? supabase
              .from("grupos_obrigatorios")
              .select("*, grupo_obrigatorio_opcoes(*)")
              .eq("produto_id", idCarregar)
              .order("ordem")
          : Promise.resolve({ data: null }),
        idCarregar
          ? supabase.from("adicionais").select("*").eq("produto_id", idCarregar).order("nome")
          : Promise.resolve({ data: null }),
      ]);
      setCategorias((cats ?? []).map((c: any) => c.nome));

      if (!idCarregar) {
        setCarregando(false);
        return;
      }

      const p: any = produtoRes.data;
      if (!p) {
        toast.error("Produto não encontrado.");
        setCarregando(false);
        return;
      }

      setNome((p.nome || "") + (duplicarId && !produtoId ? " (cópia)" : ""));
      setDescricao(p.descricao || "");
      setCategoria(p.categoria || "");
      setPreco(paraTexto(p.preco));
      setPromocao(Boolean(p.promocao));
      setPrecoAntigo(paraTexto(p.preco_antigo));
      setColunasNovas("promo_preco" in p);
      setPromoPreco(p.promo_preco ? paraTexto(p.promo_preco) : "");
      setPromoDias(Array.isArray(p.promo_dias) ? p.promo_dias.map(Number) : []);
      setPromoInicio(p.promo_inicio ? String(p.promo_inicio).slice(0, 5) : "");
      setPromoFim(p.promo_fim ? String(p.promo_fim).slice(0, 5) : "");
      setControlarEstoque(p.estoque != null);
      setEstoque(p.estoque != null ? String(p.estoque) : "");
      setSugerir(Boolean(p.sugerir_no_carrinho));
      setColunaGratis("complementos_gratis" in p);
      setLimitarGratis(p.complementos_gratis != null);
      setQtdGratis(p.complementos_gratis != null ? String(p.complementos_gratis) : "3");
      setPrecoExtra(p.preco_complemento_extra ? paraTexto(p.preco_complemento_extra) : "");
      if (p.promo_preco || p.estoque != null || p.sugerir_no_carrinho) setAvancado(true);
      setImagemUrl(p.imagem || "");

      const gs: any[] | null = gruposRes.data as any;
      const ads: any[] | null = adicionaisRes.data as any;

      setGrupos((gs ?? []).map(grupoDoBanco));
      setExtras((ads ?? []).map(extraDoBanco));
      setCarregando(false);
    }

    carregar();
  }, [produtoId, duplicarId]);

  const previewFoto = useMemo(
    () => (imagemArquivo ? URL.createObjectURL(imagemArquivo) : imagemUrl),
    [imagemArquivo, imagemUrl]
  );

  /* ---------- grupos ---------- */

  function adicionarGrupo(modelo?: (typeof MODELOS)[number]) {
    setGrupos((g) => [
      ...g,
      {
        chave: novaChave(),
        nome: modelo?.nome ?? "",
        regra: modelo?.regra ?? "uma",
        maximo: 2,
        cobranca: (modelo as any)?.cobranca ?? "soma",
        opcoes: (modelo?.opcoes.length ? modelo.opcoes : ["", ""]).map((nome) => ({
          chave: novaChave(),
          nome,
          descricao: "",
          preco: "",
        })),
      },
    ]);
  }

  function mudarGrupo(chave: string, campo: Partial<Grupo>) {
    setGrupos((g) => g.map((x) => (x.chave === chave ? { ...x, ...campo } : x)));
  }

  function mudarOpcao(grupo: string, opcao: string, campo: Partial<Opcao>) {
    setGrupos((g) =>
      g.map((x) =>
        x.chave === grupo
          ? { ...x, opcoes: x.opcoes.map((o) => (o.chave === opcao ? { ...o, ...campo } : o)) }
          : x
      )
    );
  }

  function adicionarOpcao(grupo: string) {
    setGrupos((g) =>
      g.map((x) =>
        x.chave === grupo
          ? { ...x, opcoes: [...x.opcoes, { chave: novaChave(), nome: "", descricao: "", preco: "" }] }
          : x
      )
    );
  }

  function removerOpcao(grupo: string, opcao: string) {
    setGrupos((g) =>
      g.map((x) => (x.chave === grupo ? { ...x, opcoes: x.opcoes.filter((o) => o.chave !== opcao) } : x))
    );
  }

  /* ---------- usar complementos já cadastrados ---------- */

  function usarEscolhidos(escolhidos: Cadastrado[]) {
    const alvo = usarCadastrados;
    if (!alvo) return;
    const paraTexto2 = (n: number) => (n > 0 ? paraTexto(n) : "");

    if ("grupo" in alvo) {
      setGrupos((gs) =>
        gs.map((g) => {
          if (g.chave !== alvo.grupo) return g;
          const jaTem = new Set(g.opcoes.map((o) => chaveComplemento(o.nome)));
          const novos = escolhidos
            .filter((c) => !jaTem.has(chaveComplemento(c.nome)))
            .map((c) => ({ chave: novaChave(), nome: c.nome, descricao: c.descricao || "", preco: paraTexto2(c.preco) }));
          return { ...g, opcoes: [...g.opcoes.filter((o) => o.nome.trim()), ...novos] };
        })
      );
    } else {
      const jaTem = new Set(extras.map((e) => chaveComplemento(e.nome)));
      const novos = escolhidos
        .filter((c) => !jaTem.has(chaveComplemento(c.nome)))
        .map((c) => ({ chave: novaChave(), nome: c.nome, descricao: c.descricao || "", preco: paraTexto2(c.preco) }));
      setExtras((x) => [...x.filter((e) => e.nome.trim()), ...novos]);
    }

    toast.success(
      escolhidos.length === 1 ? "1 complemento adicionado. Confira o preço e salve." : `${escolhidos.length} complementos adicionados. Confira os preços e salve.`
    );
    setUsarCadastrados(null);
  }

  /* ---------- copiar de outro produto ---------- */

  function copiarDe(produtoNome: string, gs: Grupo[], ads: Extra[]) {
    if (copiar === "grupos") {
      setGrupos((atual) => [...atual, ...gs]);
      toast.success(`${gs.length === 1 ? "1 escolha copiada" : `${gs.length} escolhas copiadas`} de ${produtoNome}. Confira e salve.`);
    } else {
      // Não repete adicional que já está no produto.
      const jaTem = new Set(extras.map((e) => e.nome.trim().toLowerCase()));
      const novos = ads.filter((a) => !jaTem.has(a.nome.trim().toLowerCase()));
      setExtras((atual) => [...atual.filter((e) => e.nome.trim()), ...novos]);
      toast.success(
        novos.length
          ? `${novos.length === 1 ? "1 adicional copiado" : `${novos.length} adicionais copiados`} de ${produtoNome}. Confira e salve.`
          : "Esses adicionais já estão neste produto."
      );
    }
    setCopiar(null);
  }

  /* ---------- foto ---------- */

  function escolherFoto(arquivo: File | undefined) {
    if (!arquivo) return;
    if (!arquivo.type.startsWith("image/")) {
      toast.error("Escolha um arquivo de imagem (JPG, PNG ou WEBP).");
      return;
    }
    if (arquivo.size > 20 * 1024 * 1024) {
      toast.error("A foto pode ter no máximo 20 MB.");
      return;
    }
    setImagemArquivo(arquivo);
  }

  async function enviarFoto(original: File) {
    // Foto leve: o cardápio abre bem mais rápido no 4G.
    const arquivo = await comprimirImagem(original, { maxLado: 1200, qualidade: 0.8, nome: "produto" });
    const extensao = (arquivo.name.split(".").pop() || "jpg").toLowerCase().replace(/[^a-z0-9]/g, "");
    const restauranteId = localStorage.getItem("restaurante_id");
    if (!restauranteId) throw new Error("Entre novamente para enviar fotos.");
    const caminho = `${restauranteId}/${crypto.randomUUID()}.${extensao}`;

    const { error } = await supabase.storage.from("products").upload(caminho, arquivo, {
      contentType: arquivo.type,
      // Nome único por foto: o celular do cliente pode guardar por 1 ano.
      cacheControl: "31536000",
      upsert: false,
    });

    if (error) throw new Error("Não foi possível enviar a foto.");

    return supabase.storage.from("products").getPublicUrl(caminho).data.publicUrl;
  }

  /* ---------- validação e salvar ---------- */

  /** Há alguma escolha obrigatória em que todas as opções têm preço? */
  function precoVemDasEscolhas() {
    return grupos.some((g) => {
      const opcoes = g.opcoes.filter((o) => o.nome.trim());
      return opcoes.length > 0 && opcoes.every((o) => paraNumero(o.preco) > 0);
    });
  }

  function validar(): string | null {
    if (!nome.trim()) return "Dê um nome para o produto (passo 1).";
    if (!categoria) return "Escolha a categoria do produto (passo 1).";
    // Preço R$ 0,00 só quando o valor vem de uma escolha obrigatória em que
    // TODAS as opções têm preço (ex.: tamanho da pizza, acompanhamento).
    // Assim o cliente nunca consegue pedir o produto de graça.
    if (paraNumero(preco) <= 0) {
      if (!precoVemDasEscolhas()) {
        return "Informe o preço do produto (passo 1). Ele só pode ficar em R$ 0,00 se, no passo 2, houver uma escolha obrigatória com preço em todas as opções.";
      }
      if (promocao) return "Com o preço em R$ 0,00, desmarque \"Está em promoção?\" (passo 1).";
    }
    if (paraNumero(promoPreco) > 0 && paraNumero(promoPreco) >= paraNumero(preco)) {
      return "O preço da promoção precisa ser menor que o preço normal.";
    }
    if (promocao && paraNumero(precoAntigo) <= paraNumero(preco)) {
      return "Na promoção, o preço antigo precisa ser maior que o preço atual.";
    }

    if (limitarGratis) {
      const n = Number(qtdGratis);
      if (!grupos.length) return "Para usar \"complementos grátis\", crie no passo 2 as escolhas (ex.: Frutas, Secos).";
      if (!/^\d{1,2}$/.test(qtdGratis.trim()) || !Number.isInteger(n)) return "Diga quantos complementos vêm grátis (ex.: 3) no passo 2.";
      if (paraNumero(precoExtra) <= 0) return "Diga quanto custa cada complemento depois dos grátis (ex.: R$ 3,50) no passo 2.";

      // Só contam as escolhas sem preço que "Somam" e não são "Só 1" (ex.: Frutas,
      // Secos). Se elas não permitirem passar do nº de grátis, o cliente trava
      // antes e o extra nunca é cobrado — a promessa do contador não se cumpre.
      const contando = grupos.filter(
        (g) =>
          g.regra !== "uma" &&
          g.cobranca === "soma" &&
          g.opcoes.some((o) => o.nome.trim() && paraNumero(o.preco) <= 0)
      );
      if (!contando.length) {
        return `Para os "${n} grátis" funcionarem, crie uma escolha de "Quantas quiser" (ou "Até um limite") com opções sem preço — ex.: Frutas, Secos. Escolhas de "Só 1" (ex.: Creme) não contam.`;
      }
      const capacidade = contando.some((g) => g.regra === "livre")
        ? Infinity
        : contando.reduce((soma, g) => soma + g.maximo, 0);
      if (capacidade <= n) {
        return `Os ${n} complementos grátis nunca serão ultrapassados: as escolhas que contam somam no máximo ${capacidade}. Para o cliente poder pagar o extra, deixe uma delas em "Quantas quiser" ou aumente o limite.`;
      }
    }

    for (const [i, g] of grupos.entries()) {
      const opcoesValidas = g.opcoes.filter((o) => o.nome.trim());
      if (!g.nome.trim()) return `Escreva a pergunta da escolha ${i + 1} (ex.: "Escolha o sabor").`;
      if (opcoesValidas.length === 0) return `A escolha "${g.nome}" precisa de pelo menos uma opção.`;
      if (g.regra === "ate" && g.maximo > opcoesValidas.length) {
        return `Em "${g.nome}" o cliente pode escolher até ${g.maximo}, mas só existem ${opcoesValidas.length} opções.`;
      }
    }

    for (const e of extras) {
      if (e.nome.trim() && paraNumero(e.preco) <= 0) return `Informe o preço do adicional "${e.nome}".`;
    }

    return null;
  }

  async function salvar() {
    const problema = validar();
    if (problema) {
      toast.error(problema);
      return;
    }

    const restauranteId = localStorage.getItem("restaurante_id");
    if (!restauranteId) return;

    setSalvando(true);

    try {
      const foto = imagemArquivo ? await enviarFoto(imagemArquivo) : imagemUrl;

      const dados = {
        nome: nome.trim(),
        descricao: descricao.trim(),
        categoria,
        preco: paraNumero(preco),
        preco_antigo: promocao ? paraNumero(precoAntigo) : null,
        promocao,
        imagem: foto || "",
      };

      // Campos novos (SQL 08): só vão quando usados ou quando o banco já tem as colunas.
      const usaNovos = colunasNovas || Boolean(paraNumero(promoPreco)) || controlarEstoque || sugerir;
      if (usaNovos) {
        Object.assign(dados, {
          promo_preco: paraNumero(promoPreco) > 0 ? paraNumero(promoPreco) : null,
          promo_dias: paraNumero(promoPreco) > 0 && promoDias.length ? promoDias : null,
          promo_inicio: paraNumero(promoPreco) > 0 && promoInicio && promoFim ? promoInicio : null,
          promo_fim: paraNumero(promoPreco) > 0 && promoInicio && promoFim ? promoFim : null,
          estoque: controlarEstoque ? Math.max(0, Math.floor(Number(estoque) || 0)) : null,
          sugerir_no_carrinho: sugerir,
        });
      }

      // Complementos grátis no total (SQL 26): só vai quando usado ou quando o banco já tem a coluna.
      if (colunaGratis || limitarGratis) {
        Object.assign(dados, {
          complementos_gratis: limitarGratis ? Math.max(0, Math.floor(Number(qtdGratis) || 0)) : null,
          preco_complemento_extra: limitarGratis ? paraNumero(precoExtra) : null,
        });
      }

      // Tudo é gravado de uma vez pelo servidor ("tudo ou nada"): se algo
      // falhar no meio, nada fica salvo pela metade e a mensagem é verdadeira.
      const corpo = {
        id: produtoId || null,
        produto: dados,
        grupos: grupos.map((g) => ({
          nome: g.nome.trim(),
          ...regraParaBanco(g),
          ...(g.regra !== "uma" && g.cobranca !== "soma" ? { regra_preco: g.cobranca } : {}),
          opcoes: g.opcoes
            .filter((o) => o.nome.trim())
            .map((o) => ({
              nome: o.nome.trim(),
              descricao: o.descricao.trim() || null,
              preco: paraNumero(o.preco),
              ...(o.naoConta ? { nao_conta: true } : {}),
            })),
        })),
        adicionais: extras
          .filter((e) => e.nome.trim())
          .map((e) => ({
            nome: e.nome.trim(),
            preco: paraNumero(e.preco),
            ...(e.descricao.trim() ? { descricao: e.descricao.trim().slice(0, 300) } : {}),
          })),
      };

      // Produto novo: anota os que já existem com o mesmo nome, para saber
      // depois se a gravação chegou ao servidor mesmo que a internet caia.
      const idsAntes = produtoId ? null : await idsComNome(restauranteId, dados.nome);

      await enviarProduto(corpo, restauranteId, dados.nome, idsAntes);

      toast.success(produtoId ? "Produto atualizado!" : "Produto criado! Ele já aparece no cardápio.");
      window.location.href = "/admin/produtos";
    } catch (e: any) {
      console.error(e);
      if (e?.codigo === "LIMITE_PRODUTOS") {
        setLimiteModal({ limite: e.limite, limitePago: e.limitePago, trial: Boolean(e.trial) });
        setSalvando(false);
        return;
      }
      toast.error(e instanceof ErroParaMostrar || e?.message?.startsWith("Não foi") ? e.message : "Não foi possível salvar. Tente de novo.");
      setSalvando(false);
    }
  }

  if (carregando) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="animate-spin text-[#6D1F2F]" />
      </div>
    );
  }

  const precoAtual = paraNumero(preco);
  // Igual ao cardápio: preço base + opção mais barata de cada escolha obrigatória.
  const precoPrevia = precoAPartirDe({
    preco: precoAtual,
    gruposObrigatorios: grupos.map((g) => ({
      ...regraParaBanco(g),
      regra_preco: g.regra === "uma" ? "soma" : g.cobranca,
      grupo_obrigatorio_opcoes: g.opcoes.filter((o) => o.nome.trim()).map((o) => ({ preco: paraNumero(o.preco) })),
    })),
  });

  return (
    <div className="max-w-6xl mx-auto pb-28">
      <Link href="/admin/produtos" className="inline-flex items-center gap-2 text-sm font-semibold text-zinc-600">
        <ArrowLeft size={16} /> Voltar para produtos
      </Link>

      <h1 className="mt-3 text-2xl sm:text-3xl font-black text-zinc-900">
        {produtoId ? "Editar produto" : "Novo produto"}
      </h1>
      <p className="text-sm text-zinc-500 mt-1">Preencha os passos abaixo. Ao lado você vê como o cliente vai ver.</p>

      <div className="mt-5 grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-5 min-w-0">
          {/* PASSO 1 */}
          <section className="rounded-2xl bg-white border p-4 sm:p-6">
            <Passo numero={1} titulo="O básico" subtitulo="Foto, nome, preço e categoria." />

            <div className="mt-4 grid gap-4 sm:grid-cols-[140px_1fr]">
              <button
                type="button"
                onClick={() => inputFoto.current?.click()}
                className="relative w-36 sm:w-[140px] mx-auto sm:mx-0 aspect-square rounded-2xl border-2 border-dashed border-zinc-300 bg-zinc-50 overflow-hidden flex flex-col items-center justify-center text-zinc-500"
              >
                {previewFoto ? (
                  <>
                    <img src={previewFoto} alt="" className="absolute inset-0 w-full h-full object-cover" />
                    <span className="absolute bottom-2 left-2 right-2 rounded-lg bg-black/60 text-white text-xs py-1">
                      Trocar foto
                    </span>
                  </>
                ) : (
                  <>
                    <Camera size={28} />
                    <span className="mt-1 text-xs font-semibold">Adicionar foto</span>
                  </>
                )}
              </button>
              <input
                ref={inputFoto}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => escolherFoto(e.target.files?.[0])}
              />

              <div className="space-y-3 min-w-0">
                <Campo rotulo="Nome do produto">
                  <input
                    value={nome}
                    onChange={(e) => setNome(e.target.value.slice(0, 80))}
                    placeholder="Ex.: Pizza de Calabresa"
                    className="campo"
                  />
                </Campo>
                <Campo rotulo="Descrição (opcional)" dica="Ingredientes ou detalhes que ajudam o cliente a decidir.">
                  <textarea
                    value={descricao}
                    onChange={(e) => setDescricao(e.target.value.slice(0, 300))}
                    placeholder="Ex.: Molho de tomate, mussarela, calabresa e cebola"
                    rows={2}
                    className="campo resize-none"
                  />
                </Campo>
              </div>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <Campo rotulo="Categoria">
                {categorias.length ? (
                  <select value={categoria} onChange={(e) => setCategoria(e.target.value)} className="campo">
                    <option value="">Escolha…</option>
                    {categorias.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                ) : (
                  <Link href="/admin/categorias" className="campo flex items-center text-[#6D1F2F] font-semibold">
                    + Criar categorias primeiro
                  </Link>
                )}
              </Campo>
              <Campo rotulo="Preço" dica="Se o valor vem das escolhas (ex.: tamanho), deixe R$ 0,00 ou em branco.">
                <Dinheiro valor={preco} aoMudar={setPreco} />
              </Campo>
            </div>

            <label className="mt-4 flex items-center gap-3 rounded-xl bg-zinc-50 p-3 cursor-pointer">
              <input type="checkbox" checked={promocao} onChange={(e) => setPromocao(e.target.checked)} className="w-5 h-5" />
              <span className="text-sm">
                <strong>Está em promoção?</strong> Mostra o preço antigo riscado.
              </span>
            </label>
            {promocao && (
              <div className="mt-3 max-w-xs">
                <Campo rotulo="Preço antigo (riscado)">
                  <Dinheiro valor={precoAntigo} aoMudar={setPrecoAntigo} />
                </Campo>
              </div>
            )}
          </section>

          {/* OPÇÕES AVANÇADAS */}
          <section className="rounded-2xl bg-white border">
            <button
              type="button"
              onClick={() => setAvancado((v) => !v)}
              className="w-full flex items-center justify-between p-4 sm:px-6 text-left"
            >
              <span>
                <span className="block font-bold text-zinc-900">Mais opções (opcional)</span>
                <span className="block text-sm text-zinc-500">Promoção por dia e horário, estoque e “Peça também”.</span>
              </span>
              <span className="text-2xl text-zinc-400">{avancado ? "−" : "+"}</span>
            </button>

            {avancado && (
              <div className="px-4 pb-5 sm:px-6 space-y-5">
                <div>
                  <p className="font-semibold text-zinc-900">Promoção por dia e horário</p>
                  <p className="text-sm text-zinc-500">Ex.: terça da pizza, happy hour. Fora do dia/horário, volta ao preço normal sozinho.</p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-3">
                    <Campo rotulo="Preço na promoção">
                      <Dinheiro valor={promoPreco} aoMudar={setPromoPreco} />
                    </Campo>
                    <Campo rotulo="Das (opcional)">
                      <input type="time" value={promoInicio} onChange={(e) => setPromoInicio(e.target.value)} className="campo" />
                    </Campo>
                    <Campo rotulo="Até (opcional)">
                      <input type="time" value={promoFim} onChange={(e) => setPromoFim(e.target.value)} className="campo" />
                    </Campo>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"].map((d, i) => {
                      const ativo = promoDias.includes(i);
                      return (
                        <button
                          key={d}
                          type="button"
                          onClick={() => setPromoDias((l) => (ativo ? l.filter((x) => x !== i) : [...l, i].sort()))}
                          className={`h-10 px-3 rounded-full border-2 text-sm font-semibold ${
                            ativo ? "border-[#6D1F2F] bg-[#6D1F2F] text-white" : "border-zinc-200"
                          }`}
                        >
                          {d}
                        </button>
                      );
                    })}
                  </div>
                  <p className="mt-1 text-xs text-zinc-500">Sem dia marcado = vale todos os dias.</p>
                </div>

                <label className="flex items-start gap-3 rounded-xl bg-zinc-50 p-3 cursor-pointer">
                  <input type="checkbox" checked={controlarEstoque} onChange={(e) => setControlarEstoque(e.target.checked)} className="w-5 h-5 mt-0.5" />
                  <span className="flex-1 text-sm">
                    <strong>Controlar estoque</strong>
                    <span className="block text-zinc-500">Cada pedido desconta. Quando zerar, o produto some do cardápio sozinho.</span>
                    {controlarEstoque && (
                      <input
                        value={estoque}
                        onChange={(e) => setEstoque(e.target.value.replace(/\D/g, "").slice(0, 5))}
                        inputMode="numeric"
                        placeholder="Quantidade disponível"
                        className="campo mt-2 max-w-[220px] bg-white"
                      />
                    )}
                  </span>
                </label>

                <label className="flex items-start gap-3 rounded-xl bg-zinc-50 p-3 cursor-pointer">
                  <input type="checkbox" checked={sugerir} onChange={(e) => setSugerir(e.target.checked)} className="w-5 h-5 mt-0.5" />
                  <span className="text-sm">
                    <strong>Sugerir no carrinho (“Peça também”)</strong>
                    <span className="block text-zinc-500">Bom para bebidas e sobremesas: aparece no carrinho para o cliente adicionar com um toque.</span>
                  </span>
                </label>
              </div>
            )}
          </section>

          {/* PASSO 2 */}
          <section className="rounded-2xl bg-white border p-4 sm:p-6">
            <Passo
              numero={2}
              titulo="O cliente precisa escolher algo?"
              subtitulo="Use quando o produto só pode ser pedido depois de uma escolha. Se não precisa, pule este passo."
            />

            <button
              type="button"
              onClick={() => setAjuda((v) => !v)}
              className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-[#6D1F2F]"
            >
              <HelpCircle size={16} /> {ajuda ? "Esconder exemplos" : "Ver exemplos"}
            </button>

            {ajuda && (
              <div className="mt-3 rounded-xl bg-blue-50 border border-blue-100 p-4 text-sm text-blue-900 space-y-1.5">
                <p><strong>Pizza:</strong> “Escolha o tamanho” (Broto, Média, Grande) e “Escolha a borda”.</p>
                <p><strong>Açaí:</strong> “Escolha até 3 complementos” (Granola, Leite em pó, Banana…).</p>
                <p><strong>Combo:</strong> “Escolha a bebida” (Coca, Guaraná, Suco).</p>
                <p>Se a opção não muda o preço, deixe o valor em branco. Se custa mais, coloque quanto a mais (ex.: Borda de Catupiry + R$ 8,00).</p>
              </div>
            )}

            <div className="mt-4 space-y-4">
              {grupos.map((g, i) => (
                <div key={g.chave} className="rounded-2xl border-2 border-zinc-200 p-3 sm:p-4">
                  <div className="flex items-start gap-2">
                    <span className="mt-2.5 text-xs font-black text-zinc-400 w-5 shrink-0">{i + 1}.</span>
                    <div className="flex-1 min-w-0">
                      <Campo rotulo="Pergunta para o cliente">
                        <input
                          value={g.nome}
                          onChange={(e) => mudarGrupo(g.chave, { nome: e.target.value.slice(0, 60) })}
                          placeholder='Ex.: "Escolha o sabor"'
                          className="campo"
                        />
                      </Campo>
                    </div>
                    <button
                      type="button"
                      onClick={() => setGrupos((x) => x.filter((y) => y.chave !== g.chave))}
                      aria-label="Remover esta escolha"
                      className="mt-6 w-10 h-10 shrink-0 rounded-lg text-red-600 hover:bg-red-50 flex items-center justify-center"
                    >
                      <Trash2 size={18} />
                    </button>
                  </div>

                  <p className="mt-3 text-xs font-semibold text-zinc-600">Quantas opções o cliente escolhe?</p>
                  <div className="mt-1 grid gap-2 sm:grid-cols-3">
                    {(
                      [
                        ["uma", "Só 1", "Ex.: tamanho"],
                        ["ate", "Até um limite", "Ex.: até 2 sabores"],
                        ["livre", "Quantas quiser", "Ex.: complementos"],
                      ] as [Regra, string, string][]
                    ).map(([valor, titulo, exemplo]) => (
                      <button
                        key={valor}
                        type="button"
                        onClick={() => mudarGrupo(g.chave, { regra: valor })}
                        className={`rounded-xl border-2 px-3 py-2 text-left ${
                          g.regra === valor ? "border-[#6D1F2F] bg-[#6D1F2F]/5" : "border-zinc-200"
                        }`}
                      >
                        <span className="block text-sm font-bold">{titulo}</span>
                        <span className="block text-xs text-zinc-500">{exemplo}</span>
                      </button>
                    ))}
                  </div>

                  {g.regra === "ate" && (
                    <div className="mt-2 flex items-center gap-2 text-sm">
                      Até
                      <select
                        value={g.maximo}
                        onChange={(e) => mudarGrupo(g.chave, { maximo: Number(e.target.value) })}
                        className="h-10 rounded-lg border px-2"
                      >
                        {[2, 3, 4, 5, 6, 8, 10].map((n) => (
                          <option key={n} value={n}>{n}</option>
                        ))}
                      </select>
                      opções
                    </div>
                  )}

                  {g.regra !== "uma" && (
                    <div className="mt-3">
                      <p className="text-xs font-semibold text-zinc-600">Quando escolher mais de uma, como cobrar?</p>
                      <div className="mt-1 grid gap-2 sm:grid-cols-3">
                        {(
                          [
                            ["soma", "Somar tudo", "Ex.: complementos"],
                            ["maior", "Pela mais cara", "Ex.: pizza meio a meio"],
                            ["media", "Pela média", "Ex.: meio a meio pela média"],
                          ] as [RegraPreco, string, string][]
                        ).map(([valor, titulo, exemplo]) => (
                          <button
                            key={valor}
                            type="button"
                            onClick={() => mudarGrupo(g.chave, { cobranca: valor })}
                            className={`rounded-xl border-2 px-3 py-2 text-left ${
                              g.cobranca === valor ? "border-[#6D1F2F] bg-[#6D1F2F]/5" : "border-zinc-200"
                            }`}
                          >
                            <span className="block text-sm font-bold">{titulo}</span>
                            <span className="block text-xs text-zinc-500">{exemplo}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {g.regra !== "uma" && g.cobranca === "soma" && (
                    <p className="mt-3 rounded-xl bg-zinc-50 px-3 py-2 text-xs text-zinc-600">
                      O cliente pode escolher a mesma opção mais de uma vez (ex.: 3x bolacha) usando − 1 +. Cada vez conta no limite
                      {g.regra === "ate" ? ` de ${g.maximo}` : ""} e o preço soma no item.
                    </p>
                  )}

                  <p className="mt-4 text-xs font-semibold text-zinc-600">Opções</p>
                  <div className="mt-1 space-y-2">
                    {g.opcoes.map((o) => (
                      <div key={o.chave} className={`grid grid-cols-[1fr_auto] gap-2 rounded-xl p-2 ${estaEmFalta(g.nome, o.nome) ? "bg-amber-50 ring-1 ring-amber-200" : "bg-zinc-50"}`}>
                        <div className="grid gap-2 sm:grid-cols-[1fr_130px] min-w-0">
                          <input
                            value={o.nome}
                            onChange={(e) => mudarOpcao(g.chave, o.chave, { nome: e.target.value.slice(0, 60) })}
                            placeholder="Nome da opção"
                            className="campo bg-white"
                          />
                          <div className="flex items-center gap-1">
                            <span className="text-xs text-zinc-500 shrink-0">+ R$</span>
                            <input
                              value={o.preco}
                              onChange={(e) => mudarOpcao(g.chave, o.chave, { preco: mascaraDinheiro(e.target.value) })}
                              inputMode="numeric"
                              placeholder="0,00"
                              className="campo bg-white"
                            />
                          </div>
                          <input
                            value={o.descricao}
                            onChange={(e) => mudarOpcao(g.chave, o.chave, { descricao: e.target.value.slice(0, 300) })}
                            placeholder="Ingredientes (opcional) — Ex.: massa, molho, muçarela, calabresa e cebola"
                            className="campo bg-white text-sm sm:col-span-2"
                          />
                          {limitarGratis && (
                            <label className="sm:col-span-2 flex items-center gap-2 text-xs text-zinc-600 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(o.naoConta)}
                                onChange={(e) => mudarOpcao(g.chave, o.chave, { naoConta: e.target.checked })}
                                className="h-4 w-4 accent-[#6D1F2F]"
                              />
                              É a opção “Não quero / não precisa” (não gasta os complementos grátis)
                            </label>
                          )}
                          {estaEmFalta(g.nome, o.nome) && (
                            <div className="sm:col-span-2">
                              <AvisoEmFalta />
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => removerOpcao(g.chave, o.chave)}
                          aria-label="Remover opção"
                          className="w-10 h-10 rounded-lg text-zinc-500 hover:bg-white flex items-center justify-center"
                        >
                          <X size={18} />
                        </button>
                      </div>
                    ))}
                  </div>

                  <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
                    <button
                      type="button"
                      onClick={() => adicionarOpcao(g.chave)}
                      className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#6D1F2F]"
                    >
                      <Plus size={16} /> Adicionar opção
                    </button>
                    {cadastrados.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setUsarCadastrados({ grupo: g.chave })}
                        className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#6D1F2F]"
                      >
                        <Library size={16} /> Usar complementos já cadastrados
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {grupos.length > 0 && (
              <div className={`mt-4 rounded-2xl border-2 p-3 sm:p-4 ${limitarGratis ? "border-[#6D1F2F] bg-[#6D1F2F]/5" : "border-zinc-200"}`}>
                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={limitarGratis}
                    onChange={(e) => setLimitarGratis(e.target.checked)}
                    className="mt-1 h-5 w-5 accent-[#6D1F2F]"
                  />
                  <span>
                    <strong className="block text-sm">Complementos grátis no total</strong>
                    <span className="block text-xs text-zinc-500">
                      Ex.: açaí 300ml com 3 complementos grátis, somando todas as escolhas acima. Depois disso, cada um é cobrado à parte.
                    </span>
                  </span>
                </label>

                {limitarGratis && (
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <Campo rotulo="Quantos complementos vêm grátis?">
                      <input
                        value={qtdGratis}
                        onChange={(e) => setQtdGratis(e.target.value.replace(/\D/g, "").slice(0, 2))}
                        inputMode="numeric"
                        placeholder="Ex.: 3"
                        className="campo bg-white"
                      />
                    </Campo>
                    <Campo rotulo="Depois disso, cada um custa">
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-zinc-500 shrink-0">R$</span>
                        <input
                          value={precoExtra}
                          onChange={(e) => setPrecoExtra(mascaraDinheiro(e.target.value))}
                          inputMode="numeric"
                          placeholder="3,50"
                          className="campo bg-white"
                        />
                      </div>
                    </Campo>
                    <p className="text-xs text-zinc-500 sm:col-span-2">
                      Contam só as opções sem preço (R$ 0,00). Opção com preço próprio (ex.: Nutella + R$ 5,00) é cobrada normalmente e não gasta os grátis.
                      Cada escolha continua com o seu limite (ex.: Cremes, escolha 1). Para o cliente poder pular uma escolha (ex.: “Não quero creme”), crie essa opção e marque “Não quero / não precisa” nela.
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="mt-4">
              <button
                type="button"
                onClick={() => adicionarGrupo()}
                className="w-full h-12 rounded-xl border-2 border-dashed border-[#6D1F2F]/40 text-[#6D1F2F] font-bold flex items-center justify-center gap-2"
              >
                <ListChecks size={18} /> {grupos.length ? "Adicionar outra escolha" : "Sim, o cliente precisa escolher algo"}
              </button>

              <div className="mt-3 flex flex-wrap gap-2">
                <span className="text-xs text-zinc-500 self-center">Atalhos:</span>
                {MODELOS.map((m) => (
                  <button
                    key={m.nome}
                    type="button"
                    onClick={() => adicionarGrupo(m)}
                    className="h-8 px-3 rounded-full bg-zinc-100 text-xs font-semibold"
                  >
                    {m.nome}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setCopiar("grupos")}
                className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-[#6D1F2F]"
              >
                <Copy size={16} /> Copiar escolhas de outro produto
              </button>
            </div>
          </section>

          {/* PASSO 3 */}
          <section className="rounded-2xl bg-white border p-4 sm:p-6">
            <Passo
              numero={3}
              titulo="Adicionais (opcional)"
              subtitulo="Extras que o cliente pode colocar pagando a mais, se quiser. Ex.: Bacon + R$ 4,00."
            />

            <div className="mt-4 space-y-2">
              {extras.map((e) => (
                <div key={e.chave} className={`rounded-xl p-2 space-y-2 ${estaEmFalta(GRUPO_ADICIONAIS, e.nome) ? "bg-amber-50 ring-1 ring-amber-200" : "bg-zinc-50"}`}>
                <div className="grid grid-cols-[1fr_120px_auto] gap-2 items-center">
                  <input
                    value={e.nome}
                    onChange={(ev) =>
                      setExtras((x) => x.map((y) => (y.chave === e.chave ? { ...y, nome: ev.target.value.slice(0, 60) } : y)))
                    }
                    placeholder="Ex.: Bacon"
                    className="campo min-w-0"
                  />
                  <Dinheiro
                    valor={e.preco}
                    aoMudar={(v) => setExtras((x) => x.map((y) => (y.chave === e.chave ? { ...y, preco: v } : y)))}
                  />
                  <button
                    type="button"
                    onClick={() => setExtras((x) => x.filter((y) => y.chave !== e.chave))}
                    aria-label="Remover adicional"
                    className="w-10 h-10 rounded-lg text-zinc-500 hover:bg-zinc-100 flex items-center justify-center"
                  >
                    <X size={18} />
                  </button>
                </div>
                <input
                  value={e.descricao}
                  onChange={(ev) =>
                    setExtras((x) => x.map((y) => (y.chave === e.chave ? { ...y, descricao: ev.target.value.slice(0, 300) } : y)))
                  }
                  placeholder="Ingredientes (opcional) — Ex.: bacon em cubos, cheddar"
                  className="campo bg-white text-sm w-full"
                />
                {estaEmFalta(GRUPO_ADICIONAIS, e.nome) && <AvisoEmFalta />}
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setExtras((x) => [...x, { chave: novaChave(), nome: "", descricao: "", preco: "" }])}
              className="mt-3 inline-flex items-center gap-1.5 text-sm font-semibold text-[#6D1F2F]"
            >
              <PlusCircle size={16} /> Adicionar adicional
            </button>

            {cadastrados.length > 0 && (
              <button
                type="button"
                onClick={() => setUsarCadastrados({ adicionais: true })}
                className="mt-3 ml-0 sm:ml-5 inline-flex items-center gap-1.5 text-sm font-semibold text-[#6D1F2F]"
              >
                <Library size={16} /> Usar complementos já cadastrados
              </button>
            )}

            <button
              type="button"
              onClick={() => setCopiar("adicionais")}
              className="mt-3 ml-0 sm:ml-5 inline-flex items-center gap-1.5 text-sm font-semibold text-[#6D1F2F]"
            >
              <Copy size={16} /> Copiar adicionais de outro produto
            </button>
          </section>
        </div>

        {/* PRÉVIA */}
        <aside className="lg:sticky lg:top-6 h-fit">
          <p className="text-xs font-bold uppercase tracking-wider text-zinc-500 mb-2">Como o cliente vê</p>
          <div className="rounded-3xl bg-white border shadow-sm overflow-hidden">
            <div className="aspect-[4/3] bg-zinc-100 flex items-center justify-center text-zinc-400">
              {previewFoto ? <img src={previewFoto} alt="" className="w-full h-full object-cover" /> : <Camera size={32} />}
            </div>
            <div className="p-4">
              <p className="text-lg font-black">{nome || "Nome do produto"}</p>
              {descricao && <p className="text-sm text-zinc-500 mt-1">{descricao}</p>}
              <p className="mt-2">
                {precoPrevia.variavel && <span className="mr-1.5 text-xs font-medium text-zinc-500">a partir de</span>}
                <span className="text-xl font-black text-[#6D1F2F]">{reais(precoPrevia.valor)}</span>
                {promocao && paraNumero(precoAntigo) > 0 && (
                  <span className="ml-2 text-sm text-zinc-400 line-through">{reais(paraNumero(precoAntigo))}</span>
                )}
              </p>

              {grupos.map((g) => (
                <div key={g.chave} className="mt-4">
                  <div className="flex items-center justify-between">
                    <p className="font-bold text-sm">{g.nome || "Pergunta"}</p>
                    <span className="text-[10px] font-semibold bg-red-50 text-red-500 px-2 py-0.5 rounded-full">Obrigatório</span>
                  </div>
                  <p className="text-xs text-zinc-500">{textoRegra(g)}</p>
                  {g.opcoes.filter((o) => o.nome.trim() && !estaEmFalta(g.nome, o.nome)).map((o) => (
                    <div key={o.chave} className="mt-1.5 flex justify-between gap-2 text-sm rounded-lg border px-3 py-2">
                      <span className="min-w-0">
                        {o.nome}
                        {o.descricao.trim() && <span className="block text-xs text-zinc-500">{o.descricao}</span>}
                      </span>
                      {paraNumero(o.preco) > 0 && <span className="text-zinc-500 shrink-0">+ {reais(paraNumero(o.preco))}</span>}
                    </div>
                  ))}
                </div>
              ))}

              {extras.some((e) => e.nome.trim() && !estaEmFalta(GRUPO_ADICIONAIS, e.nome)) && (
                <div className="mt-4">
                  <p className="font-bold text-sm">Adicionais</p>
                  {extras.filter((e) => e.nome.trim() && !estaEmFalta(GRUPO_ADICIONAIS, e.nome)).map((e) => (
                    <div key={e.chave} className="mt-1.5 flex justify-between gap-2 text-sm rounded-lg border px-3 py-2">
                      <span className="min-w-0">
                        + {e.nome}
                        {e.descricao.trim() && <span className="block text-xs text-zinc-500">{e.descricao}</span>}
                      </span>
                      <span className="text-zinc-500 shrink-0">{reais(paraNumero(e.preco))}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </aside>
      </div>

      {/* Barra de salvar */}
      <div className="fixed bottom-16 lg:bottom-0 left-0 right-0 lg:left-72 z-[55] bg-white/95 backdrop-blur border-t p-3 lg:pr-48">
        <div className="max-w-6xl mx-auto flex gap-2">
          <Link href="/admin/produtos" className="h-12 px-4 rounded-xl border font-semibold flex items-center">
            Cancelar
          </Link>
          <button
            type="button"
            onClick={salvar}
            disabled={salvando}
            className="flex-1 h-12 rounded-xl bg-[#6D1F2F] text-white font-bold flex items-center justify-center gap-2 disabled:opacity-60"
          >
            {salvando ? <Loader2 size={18} className="animate-spin" /> : <CheckCircle2 size={18} />}
            {salvando ? "Salvando…" : produtoId ? "Salvar alterações" : "Salvar produto"}
          </button>
        </div>
      </div>

      {usarCadastrados && (
        <UsarCadastrados
          lista={cadastrados}
          jaNoProduto={
            "grupo" in usarCadastrados
              ? (grupos.find((g) => g.chave === usarCadastrados.grupo)?.opcoes ?? []).map((o) => o.nome)
              : extras.map((e) => e.nome)
          }
          aoFechar={() => setUsarCadastrados(null)}
          aoUsar={usarEscolhidos}
        />
      )}

      {copiar && (
        <CopiarDeProduto
          modo={copiar}
          produtoAtual={produtoId}
          aoFechar={() => setCopiar(null)}
          aoEscolher={copiarDe}
        />
      )}

      {limiteModal && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 p-4" onClick={() => setLimiteModal(null)}>
          <div className="w-full max-w-md rounded-3xl bg-white p-6 text-center shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#6D1F2F]/10 text-3xl">🚀</div>
            {limiteModal.trial ? (
              <>
                <h3 className="mt-4 text-xl font-black text-zinc-900">Você caprichou no cardápio! 🎉</h3>
                <p className="mt-2 text-zinc-600">
                  Você atingiu o limite de <strong>{limiteModal.limite} produtos</strong> do período gratuito.
                </p>
                <p className="mt-2 text-zinc-600">
                  Assine o plano e aumente para até <strong>{limiteModal.limitePago} produtos</strong> — e ainda garante seu cardápio no ar sem prazo.
                </p>
                <div className="mt-6 flex flex-col gap-2">
                  <a
                    href="/admin/plano"
                    className="h-12 rounded-xl bg-[#6D1F2F] text-white font-bold flex items-center justify-center gap-2"
                  >
                    Assinar e liberar mais produtos
                  </a>
                  <button type="button" onClick={() => setLimiteModal(null)} className="h-11 rounded-xl font-semibold text-zinc-500">
                    Agora não
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3 className="mt-4 text-xl font-black text-zinc-900">Limite de produtos atingido</h3>
                <p className="mt-2 text-zinc-600">
                  Sua conta chegou ao limite de <strong>{limiteModal.limite} produtos</strong>. Se precisar de mais, fale com a gente.
                </p>
                <button type="button" onClick={() => setLimiteModal(null)} className="mt-6 h-12 w-full rounded-xl bg-[#6D1F2F] text-white font-bold">
                  Entendi
                </button>
              </>
            )}
          </div>
        </div>
      )}

      <style>{`
        .campo { width: 100%; height: 44px; border: 1px solid #e4e4e7; border-radius: 12px; padding: 0 12px; font-size: 16px; background: #fff; outline: none; }
        textarea.campo { height: auto; padding: 10px 12px; }
        .campo:focus { border-color: #6D1F2F; box-shadow: 0 0 0 3px rgba(109,31,47,.12); }
      `}</style>
    </div>
  );
}

/* ============================================================
   Componentes pequenos
   ============================================================ */

function Passo({ numero, titulo, subtitulo }: { numero: number; titulo: string; subtitulo: string }) {
  return (
    <div className="flex gap-3">
      <span className="w-8 h-8 shrink-0 rounded-full bg-[#6D1F2F] text-white font-black flex items-center justify-center">
        {numero}
      </span>
      <div>
        <h2 className="text-lg font-black text-zinc-900 leading-tight">{titulo}</h2>
        <p className="text-sm text-zinc-500">{subtitulo}</p>
      </div>
    </div>
  );
}

/** Erro com mensagem pronta para mostrar ao dono. */
class ErroParaMostrar extends Error {}

async function idsComNome(restauranteId: string, nome: string) {
  const { data } = await supabase.from("produtos").select("id").eq("restaurante_id", restauranteId).eq("nome", nome);
  return new Set((data ?? []).map((p: { id: string | number }) => String(p.id)));
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Envia o produto ao servidor. Se a internet cair no meio:
 *  - produto novo: confere se ele chegou a ser criado (não duplica);
 *  - edição: tenta mais uma vez (salvar de novo dá o mesmo resultado).
 */
async function enviarProduto(corpo: unknown, restauranteId: string, nome: string, idsAntes: Set<string> | null) {
  for (let tentativa = 1; tentativa <= 2; tentativa++) {
    let resposta: Response;
    try {
      resposta = await apiFetch("/api/painel/produtos", { method: "POST", body: JSON.stringify(corpo) });
    } catch {
      await esperar(1500);
      if (idsAntes) {
        const depois = await idsComNome(restauranteId, nome).catch(() => null);
        if (depois && [...depois].some((id) => !idsAntes.has(id))) return; // foi salvo
        throw new ErroParaMostrar("A internet caiu e o produto não foi salvo. Confira a conexão e tente de novo.");
      }
      if (tentativa < 2) continue;
      throw new ErroParaMostrar("A internet caiu e as alterações não foram salvas. Confira a conexão e tente de novo.");
    }

    const d = await resposta.json().catch(() => null);
    if (resposta.ok && d?.success) return;
    if (d?.code === "LIMITE_PRODUTOS") {
      const err = new ErroParaMostrar(d.error || "Limite de produtos atingido.") as ErroParaMostrar & {
        codigo?: string; limite?: number; limitePago?: number; trial?: boolean;
      };
      err.codigo = "LIMITE_PRODUTOS";
      err.limite = Number(d.limite) || 0;
      err.limitePago = Number(d.limitePago) || 0;
      err.trial = Boolean(d.trial);
      throw err;
    }
    throw new ErroParaMostrar(d?.error || "Não foi possível salvar. Tente de novo.");
  }
}

/** Escolher, com caixinhas, complementos que já existem em outros produtos. */
function UsarCadastrados({
  lista,
  jaNoProduto,
  aoFechar,
  aoUsar,
}: {
  lista: Cadastrado[];
  jaNoProduto: string[];
  aoFechar: () => void;
  aoUsar: (escolhidos: Cadastrado[]) => void;
}) {
  const ja = useMemo(() => new Set(jaNoProduto.map(chaveComplemento)), [jaNoProduto]);
  const disponiveis = useMemo(() => lista.filter((c) => !ja.has(chaveComplemento(c.nome))), [lista, ja]);
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const id = (c: Cadastrado) => `${c.grupo}::${c.nome}`;
  const [busca, setBusca] = useState("");

  const b = busca.trim().toLowerCase();
  const filtrada = disponiveis.filter((c) => !b || c.nome.toLowerCase().includes(b) || c.grupo.toLowerCase().includes(b));
  const todosMarcados = filtrada.length > 0 && filtrada.every((c) => marcados.has(id(c)));

  function alternar(nome: string) {
    setMarcados((m) => {
      const n = new Set(m);
      if (n.has(nome)) n.delete(nome);
      else n.add(nome);
      return n;
    });
  }

  function alternarTodos() {
    setMarcados((m) => {
      const n = new Set(m);
      for (const c of filtrada) {
        if (todosMarcados) n.delete(id(c));
        else n.add(id(c));
      }
      return n;
    });
  }

  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={aoFechar}>
      <div
        role="dialog"
        aria-modal="true"
        className="w-full sm:max-w-md max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-zinc-900">Usar complementos já cadastrados</h2>
            <p className="text-sm text-zinc-500">Marque os que este produto vai ter. Depois você pode mudar os preços.</p>
          </div>
          <button type="button" onClick={aoFechar} aria-label="Fechar" className="w-9 h-9 shrink-0 rounded-lg hover:bg-zinc-100 flex items-center justify-center">
            <X size={18} />
          </button>
        </div>

        {disponiveis.length > 0 && (
          <>
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar complemento" className="campo mt-3" />
            <button type="button" onClick={alternarTodos} className="mt-2 self-start text-sm font-semibold text-[#6D1F2F]">
              {todosMarcados ? "Desmarcar todos" : "Selecionar todos"}
            </button>
          </>
        )}

        <div className="mt-2 flex-1 overflow-y-auto space-y-1.5">
          {disponiveis.length === 0 && (
            <p className="py-6 text-center text-sm text-zinc-500">Todos os complementos cadastrados já estão aqui.</p>
          )}
          {filtrada.map((c) => {
            const marcado = marcados.has(id(c));
            return (
              <label
                key={id(c)}
                className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3 py-2.5 ${marcado ? "border-[#6D1F2F] bg-[#6D1F2F]/5" : ""}`}
              >
                <input type="checkbox" checked={marcado} onChange={() => alternar(id(c))} className="h-5 w-5 accent-[#6D1F2F]" />
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold truncate">
                    {c.nome} <span className="font-normal text-zinc-500">· {c.grupo}</span>
                  </span>
                  <span className="block text-xs text-zinc-500 truncate">
                    {c.preco > 0 ? `+ ${reais(c.preco)}` : "Sem custo"} · usado em {c.produtos.length === 1 ? "1 produto" : `${c.produtos.length} produtos`}
                  </span>
                </span>
                {c.pausado && <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">Em falta</span>}
              </label>
            );
          })}
        </div>

        <button
          type="button"
          disabled={!marcados.size}
          onClick={() => {
            // Mesmo nome em grupos diferentes entra uma vez só.
            const vistos = new Set<string>();
            aoUsar(
              lista.filter((c) => {
                if (!marcados.has(id(c)) || vistos.has(chaveComplemento(c.nome))) return false;
                vistos.add(chaveComplemento(c.nome));
                return true;
              })
            );
          }}
          className="mt-3 h-12 rounded-xl bg-[#6D1F2F] font-bold text-white disabled:opacity-50"
        >
          {marcados.size ? `Adicionar ${marcados.size} ${marcados.size === 1 ? "complemento" : "complementos"}` : "Marque os complementos"}
        </button>
      </div>
    </div>
  );
}

/** Lista os outros produtos e copia as escolhas ou os adicionais de um deles. */
function CopiarDeProduto({
  modo,
  produtoAtual,
  aoFechar,
  aoEscolher,
}: {
  modo: "grupos" | "adicionais";
  produtoAtual: string | null;
  aoFechar: () => void;
  aoEscolher: (produtoNome: string, grupos: Grupo[], adicionais: Extra[]) => void;
}) {
  const [lista, setLista] = useState<{ id: string; nome: string; qtd: number }[] | null>(null);
  const [busca, setBusca] = useState("");
  const [copiando, setCopiando] = useState<string | null>(null);

  useEffect(() => {
    async function carregar() {
      const restauranteId = localStorage.getItem("restaurante_id");
      if (!restauranteId) return setLista([]);
      const { data: produtos } = await supabase
        .from("produtos")
        .select("id, nome")
        .eq("restaurante_id", restauranteId)
        .order("nome");
      const outros = (produtos ?? []).filter((p: any) => String(p.id) !== String(produtoAtual ?? ""));
      const ids = outros.map((p: any) => p.id);
      const { data: filhos } = ids.length
        ? modo === "grupos"
          ? await supabase.from("grupos_obrigatorios").select("produto_id").in("produto_id", ids)
          : await supabase.from("adicionais").select("produto_id").in("produto_id", ids)
        : { data: [] as any[] };
      const contagem = new Map<string, number>();
      for (const f of filhos ?? []) contagem.set(String((f as any).produto_id), (contagem.get(String((f as any).produto_id)) ?? 0) + 1);
      setLista(
        outros
          .map((p: any) => ({ id: String(p.id), nome: String(p.nome), qtd: contagem.get(String(p.id)) ?? 0 }))
          .filter((p) => p.qtd > 0)
      );
    }
    carregar();
  }, [modo, produtoAtual]);

  async function escolher(p: { id: string; nome: string }) {
    setCopiando(p.id);
    try {
      if (modo === "grupos") {
        const { data, error } = await supabase
          .from("grupos_obrigatorios")
          .select("*, grupo_obrigatorio_opcoes(*)")
          .eq("produto_id", p.id)
          .order("ordem");
        if (error) throw error;
        aoEscolher(p.nome, (data ?? []).map(grupoDoBanco), []);
      } else {
        const { data, error } = await supabase.from("adicionais").select("*").eq("produto_id", p.id).order("nome");
        if (error) throw error;
        aoEscolher(p.nome, [], (data ?? []).map(extraDoBanco));
      }
    } catch {
      toast.error("Não foi possível copiar. Tente de novo.");
      setCopiando(null);
    }
  }

  const b = busca.trim().toLowerCase();
  const filtrada = (lista ?? []).filter((p) => !b || p.nome.toLowerCase().includes(b));
  const coisa = modo === "grupos" ? "escolha" : "adicional";
  const coisas = modo === "grupos" ? "escolhas" : "adicionais";

  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/40 p-0 sm:p-4" onClick={aoFechar}>
      <div
        role="dialog"
        aria-modal="true"
        className="w-full sm:max-w-md max-h-[85vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-zinc-900">Copiar {coisas} de outro produto</h2>
            <p className="text-sm text-zinc-500">
              Escolha o produto. As {coisas} dele entram aqui e você pode mudar o que quiser antes de salvar.
            </p>
          </div>
          <button type="button" onClick={aoFechar} aria-label="Fechar" className="w-9 h-9 shrink-0 rounded-lg hover:bg-zinc-100 flex items-center justify-center">
            <X size={18} />
          </button>
        </div>

        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar produto"
          className="campo mt-3"
        />

        <div className="mt-3 flex-1 overflow-y-auto space-y-2">
          {lista === null && (
            <div className="py-8 flex justify-center">
              <Loader2 className="animate-spin text-[#6D1F2F]" />
            </div>
          )}
          {lista !== null && filtrada.length === 0 && (
            <p className="py-6 text-center text-sm text-zinc-500">
              {lista.length ? "Nenhum produto com esse nome." : `Nenhum outro produto tem ${coisas} cadastrados ainda.`}
            </p>
          )}
          {filtrada.map((p) => (
            <button
              key={p.id}
              type="button"
              disabled={copiando !== null}
              onClick={() => escolher(p)}
              className="w-full flex items-center justify-between gap-3 rounded-xl border px-3 py-3 text-left hover:border-[#6D1F2F] disabled:opacity-60"
            >
              <span className="min-w-0">
                <span className="block font-bold truncate">{p.nome}</span>
                <span className="block text-xs text-zinc-500">
                  {p.qtd} {p.qtd === 1 ? coisa : coisas}
                </span>
              </span>
              {copiando === p.id ? (
                <Loader2 size={18} className="animate-spin text-[#6D1F2F]" />
              ) : (
                <span className="shrink-0 text-sm font-semibold text-[#6D1F2F]">Copiar</span>
              )}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Complemento pausado em "Meus complementos": não aparece no cardápio. */
function AvisoEmFalta() {
  return (
    <Link href="/admin/complementos" className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700">
      <PauseCircle size={14} /> Em falta: pausado em todos os produtos (mudar em Meus complementos)
    </Link>
  );
}

function Campo({ rotulo, dica, children }: { rotulo: string; dica?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-xs font-semibold text-zinc-600">{rotulo}</span>
      <div className="mt-1">{children}</div>
      {dica && <span className="block mt-1 text-xs text-zinc-400">{dica}</span>}
    </label>
  );
}

function Dinheiro({ valor, aoMudar }: { valor: string; aoMudar: (v: string) => void }) {
  function mudar(texto: string) {
    const digitos = texto.replace(/\D/g, "");
    let novo = mascaraDinheiro(texto);
    // Só zeros: mostra "0,00" (antes o campo apagava e não deixava digitar zero).
    if (!novo && digitos) novo = "0,00";
    // Apertou apagar em "0,00": limpa o campo em vez de ficar preso no zero.
    if (novo === valor && texto.length < valor.length) novo = "";
    aoMudar(novo);
  }
  return (
    <div className="relative">
      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-zinc-500">R$</span>
      <input
        value={valor}
        onChange={(e) => mudar(e.target.value)}
        inputMode="numeric"
        placeholder="0,00"
        className="campo"
        style={{ paddingLeft: 36 }}
      />
    </div>
  );
}
