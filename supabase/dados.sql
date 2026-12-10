-- ================================================================ CICLO DA RIQUEZA: DADOS NO SUPABASE
-- Substitui as abas da planilha (Lançamentos, Cartões, Previsão, Investimentos, Uber e 99, Listas,
-- Pluggy e a configuração do app). Depende do contas.sql (espacos e membros) já rodado.
-- Rodar uma vez: SQL Editor › New query › colar tudo › Run. Pode rodar de novo sem estragar nada.
--
-- Regra de acesso: cada linha pertence a um "espaço" (a conta da pessoa ou do casal). Quem está
-- logado só lê e grava as linhas do próprio espaço (políticas RLS abaixo). Nada fica aberto ao público.
--
-- O que muda em relação à planilha:
--   * Compra parcelada vira uma "compra" com as parcelas ligadas a ela. A previsão das parcelas
--     futuras sai da compra, e não do texto "1/10" da descrição (origem do erro de 09/12).
--   * Competência (mês em que o gasto conta) é gravada em cada lançamento, já resolvida pela
--     fatura do cartão quando houver.
--   * Chaves da Pluggy (Client ID e Secret) NÃO ficam em tabela: vão para os segredos do servidor.

-- ---------------------------------------------------------------- quem é de qual espaço
create or replace function public.meus_espacos()
returns setof bigint language sql stable security definer set search_path = public as $$
  select espaco_id from public.membros where user_id = auth.uid();
$$;
revoke all on function public.meus_espacos() from public, anon;
grant execute on function public.meus_espacos() to authenticated;

create or replace function public.tocar_atualizado()
returns trigger language plpgsql as $$ begin new.atualizado_em := now(); return new; end $$;

-- ---------------------------------------------------------------- configuração do espaço
create table if not exists public.config (
  espaco_id      bigint primary key references public.espacos(id) on delete cascade,
  pessoas        jsonb   not null default '[]'::jsonb,       -- [{ "nome": "Gabriel" }, { "nome": "Adna" }]
  meta           numeric(5,4) not null default 0.10 check (meta between 0 and 1),   -- % da receita para investir
  mes_inicial    text    check (mes_inicial ~ '^\d{4}-\d{2}$'),
  emails         text,
  pronto         boolean not null default false,              -- terminou as perguntas iniciais
  investido_inicial numeric(14,2),
  cdi            numeric(6,4) default 0.1365,
  pct_cdi        numeric(6,4) default 1,
  ir             numeric(5,4) default 0.15,
  uber_km_l      numeric(6,2),
  uber_preco_litro numeric(6,2),
  atualizado_em  timestamptz not null default now()
);
-- Aporte mínimo e máximo por mês (na planilha, Investimentos!C5 e C6): entram na previsão do
-- Painel (meses futuros) e na projeção dos investimentos. Acrescentado em 09/12, na etapa 2.
alter table public.config add column if not exists aporte_min numeric(14,2) check (aporte_min >= 0);
alter table public.config add column if not exists aporte_max numeric(14,2) check (aporte_max >= 0);

-- ---------------------------------------------------------------- categorias e o ciclo padrão de cada uma
create table if not exists public.categorias (
  id           bigint generated always as identity primary key,
  espaco_id    bigint not null references public.espacos(id) on delete cascade,
  nome         text   not null check (length(nome) between 1 and 40),
  tipo         text   not null check (tipo in ('Despesa', 'Receita')),
  ciclo_padrao text   not null check (ciclo_padrao in ('Receita', 'Padrão de vida', 'Investimento', 'Alavancagem', 'Eu mereço', 'A classificar', 'Fora do ciclo')),
  ordem        int    not null default 0,
  ativa        boolean not null default true,
  unique (espaco_id, nome)
);

-- ---------------------------------------------------------------- cartões de crédito
create table if not exists public.cartoes (
  id             bigint generated always as identity primary key,
  espaco_id      bigint not null references public.espacos(id) on delete cascade,
  nome           text   not null check (length(nome) between 1 and 40),   -- "Cartão Nubank" (é a forma de pagamento)
  banco          text,
  final          text   check (final ~ '^\d{4}$'),                       -- 4 últimos dígitos
  titular        text,
  limite         numeric(14,2),
  dia_fechamento smallint check (dia_fechamento between 1 and 31),
  dia_vencimento smallint check (dia_vencimento between 1 and 31),
  ordem          int    not null default 0,
  ativo          boolean not null default true,
  unique (espaco_id, nome)
);

-- ---------------------------------------------------------------- compra parcelada (cabeçalho)
create table if not exists public.compras (
  id              uuid primary key default gen_random_uuid(),
  espaco_id       bigint not null references public.espacos(id) on delete cascade,
  descricao       text   not null,
  forma           text   not null,                                         -- cartão da compra
  valor_parcela   numeric(14,2) not null check (valor_parcela > 0),
  parcelas        smallint not null check (parcelas between 1 and 48),   -- 1: compra copiada da planilha com só a última parcela por lançar
  primeira_fatura text   not null check (primeira_fatura ~ '^\d{4}-\d{2}$'),   -- mês da fatura da parcela 1
  categoria       text,
  ciclo           text,
  criado_em       timestamptz not null default now()
);
create index if not exists compras_espaco on public.compras(espaco_id, primeira_fatura);
-- 10/12: aceita 1 parcela (na cópia das planilhas, a compra começa na 1ª parcela que falta)
alter table public.compras drop constraint if exists compras_parcelas_check;
alter table public.compras add constraint compras_parcelas_check check (parcelas between 1 and 48);

-- ---------------------------------------------------------------- receitas que se repetem (salários)
create table if not exists public.receitas_fixas (
  id         bigint generated always as identity primary key,
  espaco_id  bigint not null references public.espacos(id) on delete cascade,
  pessoa     text,
  descricao  text   not null,
  categoria  text,
  dia        smallint check (dia between 1 and 31),
  valor      numeric(14,2) not null check (valor > 0),
  ativa      boolean not null default true,
  ordem      int    not null default 0
);

-- ---------------------------------------------------------------- contas fixas (condomínio, luz…)
create table if not exists public.contas_fixas (
  id         bigint generated always as identity primary key,
  espaco_id  bigint not null references public.espacos(id) on delete cascade,
  nome       text   not null,
  categoria  text,
  dia        smallint check (dia between 0 and 31),
  valor      numeric(14,2) not null check (valor >= 0),
  ativa      boolean not null default true,
  ordem      int    not null default 0
);

-- ---------------------------------------------------------------- lançamentos (a aba principal)
create table if not exists public.lancamentos (
  id            uuid primary key default gen_random_uuid(),
  espaco_id     bigint not null references public.espacos(id) on delete cascade,
  data          date   not null,
  descricao     text   not null check (length(descricao) between 1 and 200),
  categoria     text   not null,
  tipo          text   not null check (tipo in ('Despesa', 'Receita', 'Estorno')),
  forma         text   not null,                                    -- "Cartão Nubank", "Pix/Conta", "Boleto"…
  responsavel   text,
  valor         numeric(14,2) not null check (valor > 0),           -- sempre positivo; o tipo dá o sinal
  compra_id     uuid references public.compras(id) on delete set null,
  parcela_num   smallint check (parcela_num >= 1),
  parcela_total smallint check (parcela_total >= 2),
  fatura        text   check (fatura ~ '^\d{4}-\d{2}$'),            -- mês da fatura (só cartão)
  competencia   text   not null check (competencia ~ '^\d{4}-\d{2}$'),   -- mês em que conta no ciclo
  ciclo         text   not null default 'A classificar' check (ciclo in ('Receita', 'Padrão de vida', 'Investimento', 'Alavancagem', 'Eu mereço', 'A classificar', 'Fora do ciclo')),
  status        text   not null default 'Realizado' check (status in ('Realizado', 'A realizar')),
  origem        text   not null default 'manual' check (origem in ('manual', 'importacao', 'banco', 'previsto', 'ia')),
  pluggy_id     text,
  conta_fixa_id bigint references public.contas_fixas(id) on delete set null,
  receita_fixa_id bigint references public.receitas_fixas(id) on delete set null,
  linha_planilha int,                                                -- de onde veio na migração (conferência)
  criado_por    uuid default auth.uid() references auth.users(id) on delete set null,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now(),
  check ((parcela_num is null) = (parcela_total is null) and (parcela_num is null or parcela_num <= parcela_total))
);
create index if not exists lanc_espaco_comp on public.lancamentos(espaco_id, competencia);
create index if not exists lanc_espaco_data on public.lancamentos(espaco_id, data desc);
create index if not exists lanc_compra on public.lancamentos(compra_id) where compra_id is not null;
create unique index if not exists lanc_pluggy_unico on public.lancamentos(espaco_id, pluggy_id) where pluggy_id is not null;
drop trigger if exists lanc_atualizado on public.lancamentos;
create trigger lanc_atualizado before update on public.lancamentos for each row execute function public.tocar_atualizado();

-- ---------------------------------------------------------------- previsão / orçamento por categoria
-- mes = 'base' vale para todos os meses; um mês ("2027-01") substitui a base só naquele mês.
create table if not exists public.previsao (
  espaco_id  bigint not null references public.espacos(id) on delete cascade,
  categoria  text   not null,
  mes        text   not null default 'base' check (mes = 'base' or mes ~ '^\d{4}-\d{2}$'),
  valor      numeric(14,2) not null default 0 check (valor >= 0),
  primary key (espaco_id, categoria, mes)
);

-- ---------------------------------------------------------------- investimentos
create table if not exists public.investimentos (
  id         bigint generated always as identity primary key,
  espaco_id  bigint not null references public.espacos(id) on delete cascade,
  data       date   not null,
  tipo       text   not null check (tipo in ('Aporte', 'Resgate', 'Saldo informado')),
  valor      numeric(14,2) not null check (valor >= 0),
  onde       text,
  obs        text,
  criado_em  timestamptz not null default now()
);
create index if not exists invest_espaco on public.investimentos(espaco_id, data);

-- ---------------------------------------------------------------- Uber e 99
create table if not exists public.corridas (
  id          bigint generated always as identity primary key,
  espaco_id   bigint not null references public.espacos(id) on delete cascade,
  data        date   not null,
  plataforma  text   not null,
  horas       numeric(5,2),
  km          numeric(7,1),
  ganhos      numeric(14,2) not null default 0,
  gorjetas    numeric(14,2) not null default 0
);
create index if not exists corridas_espaco on public.corridas(espaco_id, data);

-- ---------------------------------------------------------------- o que o app aprendeu na fila
create table if not exists public.regras (
  espaco_id  bigint not null references public.espacos(id) on delete cascade,
  chave      text   not null,                    -- descrição normalizada ("MERCADO URBANZONE")
  categoria  text,
  ciclo      text,
  usos       int    not null default 1,
  atualizado_em timestamptz not null default now(),
  primary key (espaco_id, chave)
);

-- ---------------------------------------------------------------- conexões da Pluggy (sem chaves)
create table if not exists public.pluggy_itens (
  id               bigint generated always as identity primary key,
  espaco_id        bigint not null references public.espacos(id) on delete cascade,
  banco            text   not null,
  item_id          text   not null,
  forma            text,                          -- cartão/conta que essa conexão alimenta
  controlar_desde  text   check (controlar_desde ~ '^\d{4}-\d{2}$'),
  ultima_sync      timestamptz,
  status           text,
  unique (espaco_id, item_id)
);

-- ---------------------------------------------------------------- segurança: cada um só no seu espaço
do $$
declare t text;
begin
  foreach t in array array['config', 'categorias', 'cartoes', 'compras', 'receitas_fixas', 'contas_fixas',
                           'lancamentos', 'previsao', 'investimentos', 'corridas', 'regras', 'pluggy_itens'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "do meu espaço" on public.%I', t);
    execute format('create policy "do meu espaço" on public.%I for all to authenticated
                      using (espaco_id in (select public.meus_espacos()))
                      with check (espaco_id in (select public.meus_espacos()))', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
-- pluggy_itens: o app só lê; quem grava é o servidor (chave de serviço ignora o RLS)
revoke insert, update, delete on public.pluggy_itens from authenticated;

-- ---------------------------------------------------------------- conferência
-- select table_name from information_schema.tables where table_schema = 'public' order by 1;

-- ================================================================ PLUGGY NO SUPABASE (10/12/2026)
-- A sincronização com os bancos sai do Apps Script da planilha e vai para a Edge Function "pluggy"
-- (supabase/functions/pluggy). Ela grava com a chave do servidor; o app só lê estas tabelas.

-- Estado de cada conexão, como a aba Pluggy mostrava (linhas 20+ e B10)
alter table public.pluggy_itens add column if not exists responsavel text;            -- conta corrente: Responsável dos lançamentos ("Ele", "Ela"); cartão é sempre "Casal"
alter table public.pluggy_itens add column if not exists pessoa text;                 -- dono da conta ("Gabriel"): o salário dele só é procurado nela
alter table public.pluggy_itens add column if not exists importar_desde date;         -- dia exato em que começa a importar (antes disso, lançado à mão)
alter table public.pluggy_itens add column if not exists detalhe text;                -- executionStatus da Pluggy (SUCCESS, LOGIN_ERROR…)
alter table public.pluggy_itens add column if not exists lido_em timestamptz;         -- quando a Pluggy leu o banco pela última vez
alter table public.pluggy_itens add column if not exists proxima_leitura timestamptz;
alter table public.pluggy_itens add column if not exists mensagem text;               -- resultado da última sincronização

-- Texto do extrato que identifica cada salário (na planilha, Previsão!F38:F45): o crédito do banco
-- que contém esse texto substitui a receita prevista do mês.
alter table public.receitas_fixas add column if not exists padrao text;

-- Regras de cada espaço para o que vem do banco (na planilha, ficavam no código do Apps Script):
--   ignorar:   saída da conta corrente que não é despesa (transferência entre o casal, aplicação…)
--   fixa:      saída que é uma conta conhecida: troca descrição, categoria e forma de pagamento
--   categoria: palavra do estabelecimento → categoria (vale antes das regras gerais)
-- padrao é uma expressão regular, comparada com a descrição em maiúsculas.
create table if not exists public.pluggy_regras (
  id         bigint generated always as identity primary key,
  espaco_id  bigint not null references public.espacos(id) on delete cascade,
  acao       text   not null check (acao in ('ignorar', 'fixa', 'categoria')),
  padrao     text   not null check (length(padrao) between 1 and 300),
  categoria  text,
  descricao  text,
  forma      text,
  ordem      int    not null default 0
);
create index if not exists pluggy_regras_espaco on public.pluggy_regras(espaco_id, ordem);
alter table public.pluggy_regras enable row level security;
drop policy if exists "do meu espaço" on public.pluggy_regras;
create policy "do meu espaço" on public.pluggy_regras for select to authenticated
  using (espaco_id in (select public.meus_espacos()));
revoke all on public.pluggy_regras from anon;
revoke insert, update, delete on public.pluggy_regras from authenticated;
grant select on public.pluggy_regras to authenticated;

-- Permissões do servidor (10/12/2026). A função pluggy entra com a chave do servidor (papel service_role).
-- Neste projeto esse papel não recebeu leitura e gravação nas tabelas ("permission denied for table
-- pluggy_itens" no primeiro teste): dar só o que a função usa. O service_role já ignora o RLS.
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema public to service_role;
    grant select on public.membros, public.categorias, public.cartoes, public.receitas_fixas, public.pluggy_regras to service_role;
    grant select, update on public.pluggy_itens to service_role;
    grant select, insert on public.compras to service_role;
    grant select, insert, update, delete on public.lancamentos to service_role;
  end if;
end $$;

-- ================================================================ AVISOS POR E-MAIL (10/12/2026)
-- Resumo da semana, "pague-se primeiro" e conexão com o banco que precisa de atenção (função pluggy,
-- arquivo avisos.js). Só sai para o espaço com avisos_email ligado e e-mails em config.emails.
-- Desligado por padrão: no casal, ligar só no dia da troca, junto com o desligamento dos e-mails da planilha.
alter table public.config add column if not exists avisos_email boolean not null default false;

create table if not exists public.avisos_enviados (
  id         bigint generated always as identity primary key,
  espaco_id  bigint not null references public.espacos(id) on delete cascade,
  tipo       text   not null check (tipo in ('resumo', 'paguese', 'conexao')),
  chave      text   not null,                  -- resumo/conexão: o dia; pague-se: o id do lançamento
  enviado_em timestamptz not null default now(),
  unique (espaco_id, tipo, chave)
);
alter table public.avisos_enviados enable row level security;   -- sem política: o app não lê nem grava
revoke all on public.avisos_enviados from anon, authenticated;

-- o servidor lê o espaço inteiro para montar o resumo com os mesmos números da tela
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select on public.config, public.previsao, public.investimentos, public.corridas, public.contas_fixas, public.regras to service_role;
    grant select, insert on public.avisos_enviados to service_role;
  end if;
end $$;
