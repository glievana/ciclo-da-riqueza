-- ================================================================ AGENDA DA SINCRONIZAÇÃO COM OS BANCOS
-- Chama a Edge Function "pluggy" às 7h e às 21h (horário de Brasília), como os gatilhos do Apps Script
-- da planilha (sincronizar e sincronizarNoite). Rodar uma vez no SQL Editor, depois de publicar a função.
--
-- O agendamento se identifica com um segredo próprio (não é a chave do servidor): este SQL sorteia o
-- segredo e guarda no Vault. Depois, copiar o valor (consulta no fim) para o segredo SYNC_SEGREDO da
-- função (Edge Functions › Secrets). Ninguém precisa ver nem digitar o segredo em outro lugar.

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- o segredo (só cria se ainda não existir)
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'pluggy_sync_segredo') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(24), 'hex'), 'pluggy_sync_segredo', 'Agenda da Edge Function pluggy (igual ao segredo SYNC_SEGREDO da função)');
  end if;
end $$;

-- 7h e 21h em Brasília = 10h e 0h em UTC (o pg_cron usa UTC)
do $$
declare j text;
begin
  foreach j in array array['pluggy-7h', 'pluggy-21h', 'resumo-semanal'] loop
    if exists (select 1 from cron.job where jobname = j) then perform cron.unschedule(j); end if;
  end loop;
end $$;
select cron.schedule(j.nome, j.quando, $cmd$
  select net.http_post(
    url := 'https://snmdluuxneqgvvwocwkg.supabase.co/functions/v1/pluggy',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-sync-segredo', (select decrypted_secret from vault.decrypted_secrets where name = 'pluggy_sync_segredo')),
    body := '{}'::jsonb,
    timeout_milliseconds := 120000);
$cmd$) from (values ('pluggy-7h', '0 10 * * *'), ('pluggy-21h', '0 0 * * *')) as j(nome, quando);

-- resumo da semana por e-mail: segunda às 8h em Brasília = 11h UTC (só sai para quem ligou config.avisos_email)
select cron.schedule('resumo-semanal', '0 11 * * 1', $cmd$
  select net.http_post(
    url := 'https://snmdluuxneqgvvwocwkg.supabase.co/functions/v1/pluggy',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-sync-segredo', (select decrypted_secret from vault.decrypted_secrets where name = 'pluggy_sync_segredo')),
    body := '{"acao": "resumo"}'::jsonb,
    timeout_milliseconds := 120000);
$cmd$);

-- conferência: os três horários agendados
select jobname, schedule, active from cron.job where jobname in ('pluggy-7h', 'pluggy-21h', 'resumo-semanal') order by 1;

-- O valor para colar no segredo SYNC_SEGREDO da função (rodar sozinho, só quando for copiar):
-- select decrypted_secret from vault.decrypted_secrets where name = 'pluggy_sync_segredo';
--
-- Ver o resultado das últimas chamadas:
-- select status_code, content, created from net._http_response order by created desc limit 5;
