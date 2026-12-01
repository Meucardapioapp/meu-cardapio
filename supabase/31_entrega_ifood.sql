-- Entrega sob demanda do iFood (módulo Shipping): guarda o id, o status e o
-- pickupCode da entrega iFood no pedido, para rastrear e cancelar depois.
-- Rodar quando for ativar a Entrega iFood (após homologação).

alter table pedidos
  add column if not exists entrega_ifood_id text,
  add column if not exists entrega_ifood_status text,
  add column if not exists entrega_ifood_pickup_code text;

comment on column pedidos.entrega_ifood_id is 'ID da entrega no iFood (módulo Shipping / entregador sob demanda)';
comment on column pedidos.entrega_ifood_status is 'Status da entrega iFood: solicitada | cancelada | ...';
comment on column pedidos.entrega_ifood_pickup_code is 'pickupCode: código que o entregador iFood informa ao retirar o pedido na loja';
