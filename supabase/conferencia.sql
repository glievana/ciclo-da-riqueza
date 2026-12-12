-- ================================================================ CONFERÊNCIA DIÁRIA (11/12/2026)
-- Erros do app registrados (tabela erros_app) e leitura da conferência diária (função pluggy,
-- arquivo conferencia.js, { "acao": "conferencia" }), que manda um resumo por e-mail ao Gabriel.
-- Depende de contas.sql e dados.sql. Rodar no SQL Editor; pode rodar de novo sem estragar nada.
-- A agenda (7h30) fica em conferencia-agenda.sql.
--
-- O que o registro guarda: a mensagem do erro já limpa pelo app (sem valores, e-mails, textos entre
-- aspas nem endereços com parâmetros), onde no código aconteceu, a tela, o aparelho resumido
-- ("iOS 18 · Safari · app") e a versão do cache (cr-vNN). Nada de dados financeiros nem do que a
-- pessoa digitou. Apagado depois de 90 dias (conferencia-agenda.sql).

create table if not exists public.erros_app (
  id         bigint generated always as identity primary key,
  espaco_id  bigint references public.espacos(id) on delete cascade,
  user_id    uuid   default auth.uid() references auth.users(id) on delete set null,
  tipo       text   not null default 'erro' check (tipo in ('erro', 'promessa')),
  mensagem   text   not null check (length(mensagem) between 1 and 300),
  origem     text   check (length(origem) <= 160),     -- "salvarLanc @ index.html:2301:17"
  tela       text   check (length(tela) <= 40),        -- ciclo, mes, cartoes… ou entrada
  aparelho   text   check (length(aparelho) <= 60),    -- "iOS 18 · Safari · app"
  versao     text   check (versao ~ '^cr-v\d{1,4}$'),  -- cache do app (sw.js)
  criado_em  timestamptz not null default now()
);
create index if not exists erros_app_quando on public.erros_app(criado_em desc);

-- Antes de gravar: quem e de qual espaço vêm do login (não do app), a hora é a do servidor e cada
-- pessoa grava no máximo 50 erros por dia (os seguintes são descartados em silêncio, sem erro).
create or replace function public.erros_app_antes()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.user_id := auth.uid();
  new.criado_em := now();
  if new.espaco_id is null then
    select m.espaco_id into new.espaco_id from public.membros m where m.user_id = auth.uid() limit 1;
  end if;
  if auth.uid() is not null and (select count(*) from public.erros_app e
       where e.user_id = auth.uid() and e.criado_em > now() - interval '1 day') >= 50 then
    return null;
  end if;
  return new;
end $$;
revoke all on function public.erros_app_antes() from public, anon, authenticated;
drop trigger if exists erros_app_antes on public.erros_app;
create trigger erros_app_antes before insert on public.erros_app for each row execute function public.erros_app_antes();

-- O app só grava, e só no próprio espaço (ou sem espaço, antes de ter um). Ninguém lê pelo app.
alter table public.erros_app enable row level security;
drop policy if exists "grava o do meu espaço" on public.erros_app;
create policy "grava o do meu espaço" on public.erros_app for insert to authenticated
  with check (user_id = auth.uid() and (espaco_id is null or espaco_id in (select public.meus_espacos())));
revoke all on public.erros_app from anon, authenticated;
grant insert (tipo, mensagem, origem, tela, aparelho, versao, espaco_id) on public.erros_app to authenticated;

-- O servidor (conferência) lê os erros, os espaços (nome para o e-mail) e as tabelas que confere.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema public to service_role;
    grant select on public.erros_app to service_role;
    grant select (id, apelido) on public.espacos to service_role;
    grant select on public.config, public.cartoes, public.compras, public.lancamentos, public.pluggy_itens to service_role;
  end if;
end $$;
