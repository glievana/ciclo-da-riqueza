// Edge Function "pluggy": lê os bancos pela Pluggy e grava nas tabelas (regras em sync.js).
// Quem chama:
//   * o agendamento (pg_cron, 7h e 21h): cabeçalho x-sync-segredo igual ao segredo SYNC_SEGREDO → todos os espaços com conexão
//   * o botão Atualizar do app: Authorization com o login da pessoa → só o espaço dela
// Segredos (Edge Functions › Secrets): PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET, SYNC_SEGREDO.
// "Verify JWT" desligado nesta função: a verificação é feita aqui.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { sincronizarEspaco, clientePluggy } from './sync.js';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-sync-segredo', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
const resposta = (corpo: unknown, status = 200) => new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

function chaveServidor(): string {
  try { const k = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}'); if (k.default) return k.default; } catch (_) { /* chave antiga */ }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
}
const iguais = (a: string, b: string) => { if (!a || !b || a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return resposta({ ok: false, erro: 'use POST' }, 405);
  const db = createClient(Deno.env.get('SUPABASE_URL')!, chaveServidor(), { auth: { persistSession: false } });
  const corpo = await req.json().catch(() => ({}));
  const id = Deno.env.get('PLUGGY_CLIENT_ID'), secret = Deno.env.get('PLUGGY_CLIENT_SECRET');
  if (!id || !secret) return resposta({ ok: false, erro: 'faltam os segredos da Pluggy no servidor' }, 500);

  let espacos: number[];
  const agendado = iguais(req.headers.get('x-sync-segredo') || '', Deno.env.get('SYNC_SEGREDO') || '');
  if (agendado) {
    const { data, error } = await db.from('pluggy_itens').select('espaco_id');
    if (error) return resposta({ ok: false, erro: error.message }, 500);
    espacos = [...new Set((data || []).map(r => r.espaco_id))];
  } else {
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const { data: u } = token ? await db.auth.getUser(token) : { data: { user: null } };
    if (!u?.user) return resposta({ ok: false, erro: 'faça login de novo' }, 401);
    const { data: m } = await db.from('membros').select('espaco_id').eq('user_id', u.user.id);
    espacos = (m || []).map(r => r.espaco_id);
    // o botão não chama o banco de novo se a última leitura foi há menos de 3 minutos
    const { data: itens } = await db.from('pluggy_itens').select('ultima_sync, mensagem').in('espaco_id', espacos.length ? espacos : [-1]);
    if (!itens || !itens.length) return resposta({ ok: true, msg: 'sem banco conectado' });
    const ultima = itens.map(i => i.ultima_sync || '').sort().pop();
    if (!corpo.teste && ultima && Date.now() - Date.parse(ultima) < 3 * 60e3) return resposta({ ok: true, msg: itens[0].mensagem || 'atualizado agora há pouco', recente: true });
  }

  const cliente = clientePluggy(id, secret, fetch);
  const res = [];
  for (const espacoId of espacos) {
    try { res.push({ espacoId, ...(await sincronizarEspaco({ db, cliente, espacoId, aplicarMudancas: !corpo.teste })) }); }
    catch (e) {
      const msg = 'ERRO — ' + ((e as Error).message || String(e));
      await db.from('pluggy_itens').update({ ultima_sync: new Date().toISOString(), mensagem: msg }).eq('espaco_id', espacoId);
      res.push({ espacoId, ok: false, msg });
    }
  }
  // o app recebe só o resumo; o relatório detalhado vai só para quem testa
  return resposta({ ok: res.every(r => r.ok), res: res.map(r => (corpo.teste ? r : { ok: r.ok, msg: r.msg, resumo: r.resumo })) });
});
