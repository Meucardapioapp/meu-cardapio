-- =====================================================================
-- 30 · INTEGRAÇÕES COM APPS DE DELIVERY (iFood, 99Food, Keeta)
--
-- Base compartilhada para receber pedidos de fora e guardar, com
-- segurança, a conexão de cada restaurante com cada plataforma.
--
-- SEGURANCA: só ADICIONA coisas (colunas e uma tabela nova). NÃO altera
-- nem apaga dados. Pedidos antigos continuam iguais (origem = 'proprio').
-- A tabela de credenciais tem RLS LIGADO sem política pública: só o
-- servidor (service_role) enxerga. O navegador/cliente NUNCA lê os tokens.
-- Como rodar: Supabase -> SQL Editor -> cole tudo -> Run.
-- =====================================================================

-- 1) De onde veio o pedido ------------------------------------------------
--    'proprio'  = feito no seu cardápio (padrão, como hoje)
--    'ifood' | '99food' | 'keeta' = veio do app de delivery
alter table public.pedidos
  add column if not exists origem text not null default 'proprio';

-- Id do pedido na plataforma de fora (para não duplicar e para dar baixa)
alter table public.pedidos
  add column if not exists origem_id text;

-- Cópia crua do pedido que a plataforma mandou (auditoria/depuração)
alter table public.pedidos
  add column if not exists origem_dados jsonb;

-- Não deixa o mesmo pedido externo entrar duas vezes
create unique index if not exists uq_pedidos_origem
  on public.pedidos (origem, origem_id)
  where origem_id is not null;

create index if not exists idx_pedidos_origem
  on public.pedidos (restaurante_id, origem);

-- 2) Conexão de cada restaurante com cada plataforma ----------------------
--    Guarda os tokens/segredos da loja do restaurante naquele app.
--    O tipo de restaurante_id é detectado do seu banco para casar certinho
--    (seja bigint ou uuid), evitando erro ao rodar.
do $$
declare
  tipo_id text;
begin
  select format_type(a.atttypid, a.atttypmod)
    into tipo_id
  from pg_attribute a
  where a.attrelid = 'public.restaurantes'::regclass
    and a.attname = 'id'
    and a.attnum > 0
    and not a.attisdropped;

  if tipo_id is null then
    raise exception 'Nao encontrei a coluna public.restaurantes.id';
  end if;

  execute format($f$
    create table if not exists public.marketplace_contas (
      id            bigint generated always as identity primary key,
      restaurante_id %s not null references public.restaurantes(id) on delete cascade,
      plataforma    text not null check (plataforma in ('ifood','99food','keeta')),
      -- tokens/segredos da loja do restaurante naquele app (acesso só servidor)
      credenciais   jsonb not null default '{}'::jsonb,
      -- id da loja do restaurante dentro da plataforma (ex.: merchantId do iFood)
      loja_externa_id text,
      ativo         boolean not null default false,
      criado_em     timestamptz not null default now(),
      atualizado_em timestamptz not null default now(),
      unique (restaurante_id, plataforma)
    );
  $f$, tipo_id);
end $$;

create index if not exists idx_marketplace_contas_restaurante
  on public.marketplace_contas (restaurante_id);

-- RLS: liga a trava e NÃO cria política pública.
-- Resultado: anon e authenticated não leem nada; só o service_role
-- (usado pelo seu servidor) acessa. Os tokens ficam protegidos.
alter table public.marketplace_contas enable row level security;

-- =====================================================================
-- ROLLBACK (desfazer, se precisar):
--   drop table if exists public.marketplace_contas;
--   drop index if exists uq_pedidos_origem;
--   drop index if exists idx_pedidos_origem;
--   alter table public.pedidos drop column if exists origem;
--   alter table public.pedidos drop column if exists origem_id;
--   alter table public.pedidos drop column if exists origem_dados;
-- =====================================================================
