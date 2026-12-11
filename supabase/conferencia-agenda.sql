-- ================================================================ AGENDA DA CONFERÊNCIA DIÁRIA
-- Chama a Edge Function "pluggy" com { "acao": "conferencia" } todo dia às 7h30 (horário de Brasília),
-- meia hora depois da sincronização das 7h, e apaga os erros do app com mais de 90 dias.
-- Rodar uma vez no SQL Editor, depois de conferencia.sql e de publicar a função com conferencia.js.
-- Usa o mesmo segredo do Vault da agenda da Pluggy (pluggy_sync_segredo, criado por pluggy-agenda.sql).

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

do $$
declare j text;
begin
  foreach j in array array['conferencia-diaria', 'erros-app-limpeza'] loop
    if exists (select 1 from cron.job where jobname = j) then perform cron.unschedule(j); end if;
  end loop;
end $$;

-- 7h30 em Brasília = 10h30 UTC (o pg_cron usa UTC)
select cron.schedule('conferencia-diaria', '30 10 * * *', $cmd$
  select net.http_post(
    url := 'https://snmdluuxneqgvvwocwkg.supabase.co/functions/v1/pluggy',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-sync-segredo', (select decrypted_secret from vault.decrypted_secrets where name = 'pluggy_sync_segredo')),
    body := '{"acao": "conferencia"}'::jsonb,
    timeout_milliseconds := 120000);
$cmd$);

-- erros com mais de 90 dias: apagados todo dia às 3h (Brasília) = 6h UTC
select cron.schedule('erros-app-limpeza', '0 6 * * *', $cmd$
  delete from public.erros_app where criado_em < now() - interval '90 days';
$cmd$);

-- conferência: os dois horários agendados
select jobname, schedule, active from cron.job where jobname in ('conferencia-diaria', 'erros-app-limpeza') order by 1;

-- Rodar a conferência agora, sem esperar as 7h30 (manda o e-mail de verdade se RESEND_API_KEY e
-- CONFERENCIA_PARA estiverem nos segredos; com "teste": true só devolve o que mandaria):
-- select net.http_post(url := 'https://snmdluuxneqgvvwocwkg.supabase.co/functions/v1/pluggy',
--   headers := jsonb_build_object('Content-Type', 'application/json', 'x-sync-segredo',
--     (select decrypted_secret from vault.decrypted_secrets where name = 'pluggy_sync_segredo')),
--   body := '{"acao": "conferencia", "teste": true}'::jsonb, timeout_milliseconds := 120000);
-- select status_code, content, created from net._http_response order by created desc limit 1;
