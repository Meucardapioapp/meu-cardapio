-- Anti-abuso: teto de imagens por conta.
-- Os uploads vão direto do navegador para o Storage, então o limite precisa
-- ser no BANCO (gatilho), que vale até para quem chama a API direto.
-- Conta as imagens do mesmo dono (owner = usuário logado) nos buckets de
-- imagem e recusa acima do limite. Uploads internos da plataforma usam a
-- service role (owner nulo) e não são afetados.

-- Ajuste o número conforme sua realidade. 130 cobre uma conta paga com até
-- 100 produtos + logo + banner, e ainda trava abuso (130 x 5MB = ~650 MB
-- por conta no máximo).
create or replace function public.limitar_imagens_por_conta()
returns trigger
language plpgsql
security definer
set search_path = storage, public
as $$
declare
  total integer;
  limite constant integer := 130;
begin
  if new.owner is not null and new.bucket_id in ('logos', 'banners', 'products') then
    select count(*) into total
      from storage.objects
     where owner = new.owner
       and bucket_id in ('logos', 'banners', 'products');

    if total >= limite then
      raise exception 'Limite de % imagens atingido para esta conta.', limite
        using errcode = 'check_violation';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_limitar_imagens on storage.objects;
create trigger trg_limitar_imagens
  before insert on storage.objects
  for each row execute function public.limitar_imagens_por_conta();
