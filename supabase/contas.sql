-- ================================================================ CICLO DA RIQUEZA: CONTAS (login próprio)
-- Já rodado no Supabase do Ciclo da Riqueza em 07/12/2026. Guardado aqui para os testes e para refazer o projeto.
-- O login (e-mail e senha ou Google) é do Supabase Auth. Estas tabelas ligam cada conta ao
-- "espaço" de dados dela (durante o piloto, uma planilha escondida no Google da LM) e guardam
-- os aceites dos termos e os convites do parceiro.
-- Nenhuma tabela é lida direto pelo app: tudo passa pelas funções abaixo (security definer),
-- que só devolvem o espaço da própria pessoa.

create table if not exists public.espacos (
  id          bigint generated always as identity primary key,
  api_url     text not null unique,          -- endereço do app da Web da planilha
  chave       text not null,                 -- chave do app daquela planilha
  apelido     text,                          -- só para a LM se achar (ex.: "pool 03")
  titular     uuid references auth.users(id) on delete set null,
  reservado_em timestamptz,
  criado_em   timestamptz not null default now()
);

create table if not exists public.membros (
  espaco_id   bigint not null references public.espacos(id) on delete cascade,
  user_id     uuid   not null references auth.users(id) on delete cascade,
  papel       text   not null check (papel in ('titular', 'parceiro')),
  nome        text,
  entrou_em   timestamptz not null default now(),
  primary key (espaco_id, user_id)
);
create unique index if not exists membros_um_espaco on public.membros(user_id);   -- cada pessoa em um espaço só

create table if not exists public.convites (
  codigo      text primary key,
  espaco_id   bigint not null references public.espacos(id) on delete cascade,
  criado_por  uuid not null references auth.users(id) on delete cascade,
  nome_quem_convidou text,
  usado_por   uuid references auth.users(id) on delete set null,
  usado_em    timestamptz,
  expira_em   timestamptz not null default now() + interval '7 days',
  criado_em   timestamptz not null default now()
);

create table if not exists public.aceites (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references auth.users(id) on delete cascade,
  email       text,
  termo       text not null,                 -- 'termo-individual' | 'termo-parceiro' | 'aviso-privacidade'
  versao      text not null,
  aceito_em   timestamptz not null default now(),
  aparelho    text
);

create table if not exists public.fila_espera (   -- quem se cadastrou quando não havia espaço livre
  user_id     uuid primary key references auth.users(id) on delete cascade,
  email       text,
  nome        text,
  criado_em   timestamptz not null default now()
);

alter table public.espacos     enable row level security;
alter table public.membros     enable row level security;
alter table public.convites    enable row level security;
alter table public.aceites     enable row level security;
alter table public.fila_espera enable row level security;
-- Sem políticas: nenhuma leitura ou escrita direta pelo app. Só as funções abaixo.

-- ---------------------------------------------------------------- funções chamadas pelo app
-- Devolve o espaço da pessoa. Se ela ainda não tem, reserva um livre como titular.
create or replace function public.meu_espaco(p_nome text default null)
returns json language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); e public.espacos; m public.membros; mail text;
begin
  if u is null then raise exception 'sem login'; end if;
  select * into m from membros where user_id = u;
  if found then
    select * into e from espacos where id = m.espaco_id;
    return json_build_object('ok', true, 'api', e.api_url, 'chave', e.chave, 'papel', m.papel, 'nome', m.nome);
  end if;
  select * into e from espacos where titular is null order by id limit 1 for update skip locked;
  if not found then
    select email into mail from auth.users where id = u;
    insert into fila_espera(user_id, email, nome) values (u, mail, p_nome) on conflict (user_id) do nothing;
    return json_build_object('ok', false, 'espera', true);
  end if;
  update espacos set titular = u, reservado_em = now() where id = e.id;
  insert into membros(espaco_id, user_id, papel, nome) values (e.id, u, 'titular', left(p_nome, 40));
  delete from fila_espera where user_id = u;
  return json_build_object('ok', true, 'api', e.api_url, 'chave', e.chave, 'papel', 'titular', 'nome', p_nome, 'novo', true);
end $$;

-- O titular cria um convite para o parceiro (vale 7 dias, uso único).
create or replace function public.criar_convite(p_nome text default null)
returns json language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); m public.membros; c text; n int;
begin
  select * into m from membros where user_id = u;
  if not found then raise exception 'sem espaço'; end if;
  select count(*) into n from membros where espaco_id = m.espaco_id;
  if n >= 2 then return json_build_object('ok', false, 'erro', 'A conta já tem duas pessoas.'); end if;
  c := upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  insert into convites(codigo, espaco_id, criado_por, nome_quem_convidou) values (c, m.espaco_id, u, left(coalesce(p_nome, m.nome), 40));
  return json_build_object('ok', true, 'codigo', c);
end $$;

-- Mostra quem convidou, antes de a pessoa aceitar (não revela nada da conta).
create or replace function public.ver_convite(p_codigo text)
returns json language sql security definer set search_path = public as $$
  select coalesce((select json_build_object('ok', true, 'quem', nome_quem_convidou) from convites
    where codigo = upper(p_codigo) and usado_por is null and expira_em > now()), json_build_object('ok', false));
$$;

-- A pessoa convidada aceita e passa a compartilhar o espaço.
create or replace function public.aceitar_convite(p_codigo text, p_nome text default null)
returns json language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); cv public.convites; e public.espacos; n int;
begin
  if u is null then raise exception 'sem login'; end if;
  if exists (select 1 from membros where user_id = u) then
    return json_build_object('ok', false, 'erro', 'Esta conta já tem um Ciclo. Para entrar no do convite, peça para a LM liberar.');
  end if;
  select * into cv from convites where codigo = upper(p_codigo) for update;
  if not found or cv.usado_por is not null or cv.expira_em < now() then
    return json_build_object('ok', false, 'erro', 'Convite inválido ou vencido. Peça um novo.');
  end if;
  select count(*) into n from membros where espaco_id = cv.espaco_id;
  if n >= 2 then return json_build_object('ok', false, 'erro', 'Esta conta já tem duas pessoas.'); end if;
  insert into membros(espaco_id, user_id, papel, nome) values (cv.espaco_id, u, 'parceiro', left(p_nome, 40));
  update convites set usado_por = u, usado_em = now() where codigo = cv.codigo;
  delete from fila_espera where user_id = u;
  select * into e from espacos where id = cv.espaco_id;
  return json_build_object('ok', true, 'api', e.api_url, 'chave', e.chave, 'papel', 'parceiro', 'nome', p_nome);
end $$;

-- Registra o aceite de um termo (prova: data, hora, e-mail, versão, aparelho).
create or replace function public.registrar_aceite(p_termo text, p_versao text, p_aparelho text default null)
returns json language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); mail text;
begin
  if u is null then raise exception 'sem login'; end if;
  if p_termo not in ('termo-individual', 'termo-parceiro', 'aviso-privacidade') then raise exception 'termo'; end if;
  select email into mail from auth.users where id = u;
  insert into aceites(user_id, email, termo, versao, aparelho) values (u, mail, p_termo, left(p_versao, 20), left(p_aparelho, 200));
  return json_build_object('ok', true);
end $$;

-- Quem está no espaço (para a tela "Quem usa"): só nomes e papéis.
create or replace function public.pessoas_do_espaco()
returns json language sql security definer set search_path = public as $$
  select coalesce(json_agg(json_build_object('nome', m2.nome, 'papel', m2.papel, 'eu', m2.user_id = auth.uid())), '[]'::json)
  from membros m1 join membros m2 on m2.espaco_id = m1.espaco_id where m1.user_id = auth.uid();
$$;

revoke all on function public.meu_espaco(text), public.criar_convite(text), public.ver_convite(text),
  public.aceitar_convite(text, text), public.registrar_aceite(text, text, text), public.pessoas_do_espaco() from public, anon;
grant execute on function public.meu_espaco(text), public.criar_convite(text), public.aceitar_convite(text, text),
  public.registrar_aceite(text, text, text), public.pessoas_do_espaco() to authenticated;
grant execute on function public.ver_convite(text) to anon, authenticated;

-- ---------------------------------------------------------------- para a LM (rodar no SQL Editor)
-- Cadastrar uma planilha preparada no estoque:
--   insert into espacos(api_url, chave, apelido) values ('https://script.google.com/macros/s/.../exec', 'CHAVE', 'pool 01');
-- Ver o estoque:   select id, apelido, titular is not null as em_uso from espacos order by id;
-- Ver a fila:      select * from fila_espera order by criado_em;
