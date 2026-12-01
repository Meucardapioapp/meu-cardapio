-- Cashback integrado à fidelidade.
-- O dono escolhe no painel: fidelidade (selos), cashback, ou os dois.
-- Cada pedido pago gera cashback para o cliente, que acumula e pode ser
-- usado (abatido) num próximo pedido. Opcionalmente expira em X dias.

-- Config por restaurante (na mesma tabela da fidelidade) -----------------
alter table fidelidade
  add column if not exists cashback_ativo boolean default false,
  add column if not exists cashback_tipo text default 'percentual',   -- 'percentual' | 'valor'
  add column if not exists cashback_percentual numeric default 5,       -- ex.: 5 = 5%
  add column if not exists cashback_valor numeric default 0,            -- valor fixo por pedido
  add column if not exists cashback_expira_dias integer default 60,     -- 0 = não expira
  add column if not exists cashback_min_resgate numeric default 0;      -- saldo mínimo para usar

comment on column fidelidade.cashback_ativo is 'Cashback ligado para este restaurante';
comment on column fidelidade.cashback_tipo is 'percentual (sobre o subtotal) ou valor (fixo por pedido)';
comment on column fidelidade.cashback_expira_dias is 'Dias para o saldo expirar após o último ganho (0 = não expira)';

-- Saldo de cashback por cliente/restaurante ------------------------------
alter table cliente_fidelidade
  add column if not exists cashback_saldo numeric default 0,
  add column if not exists cashback_expira_em timestamptz;

comment on column cliente_fidelidade.cashback_saldo is 'Saldo de cashback acumulado do cliente neste restaurante';
comment on column cliente_fidelidade.cashback_expira_em is 'Quando o saldo de cashback expira (renova a cada novo ganho)';

-- Cashback no pedido -----------------------------------------------------
alter table pedidos
  add column if not exists desconto_cashback numeric default 0,  -- quanto foi abatido neste pedido
  add column if not exists cashback_ganho numeric default 0,     -- quanto o cliente ganhou neste pedido
  add column if not exists cashback_creditado boolean default false; -- evita creditar duas vezes

comment on column pedidos.desconto_cashback is 'Valor de cashback que o cliente usou (abateu) neste pedido';
comment on column pedidos.cashback_ganho is 'Valor de cashback que o cliente ganhou com este pedido';
comment on column pedidos.cashback_creditado is 'Se o cashback deste pedido já foi creditado ao cliente';
