// Edge Function "pluggy": lê os bancos pela Pluggy e grava nas tabelas (regras em sync.js) e manda os
// avisos por e-mail (avisos.js).
// Quem chama:
//   * o agendamento (pg_cron, 7h e 21h): cabeçalho x-sync-segredo igual ao segredo SYNC_SEGREDO → todos os espaços
//     com conexão; depois de cada um, os avisos do dia (pague-se primeiro, conexão com problema)
//   * o agendamento de segunda 8h: o mesmo cabeçalho e { "acao": "resumo" } → resumo da semana por e-mail
//   * o agendamento das 7h30: o mesmo cabeçalho e { "acao": "conferencia" } → conferência diária para o
//     Gabriel (conferencia.js: erros do app e checagens dos dados; segredo CONFERENCIA_PARA)
//   * o botão Atualizar do app: Authorization com o login da pessoa → só o espaço dela (sem e-mails)
// { "teste": true } em qualquer um: não grava nem envia nada; devolve o que faria.
// Segredos (Edge Functions › Secrets): PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET, SYNC_SEGREDO,
// RESEND_API_KEY e AVISOS_REMETENTE (ex.: "Ciclo da Riqueza <avisos@ciclodariqueza.app.br>"),
// CONFERENCIA_PARA (e-mails que recebem a conferência diária) e, opcional, CONFERENCIA_TUDO_CERTO = "nao".
// "Verify JWT" desligado nesta função: a verificação é feita aqui.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { sincronizarEspaco, clientePluggy } from './sync.js';
import { rodarAvisos, enviadorResend, destinatarios } from './avisos.js';
import { rodarConferencia } from './conferencia.js';
import '../_shared/calculos.js';   // cópia de calculos.js do app (o teste confere que é igual): define globalThis.CicloCalc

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
  const agendado = iguais(req.headers.get('x-sync-segredo') || '', Deno.env.get('SYNC_SEGREDO') || '');
  const calc = (globalThis as any).CicloCalc;
  const chaveResend = Deno.env.get('RESEND_API_KEY'), remetente = Deno.env.get('AVISOS_REMETENTE') || 'Ciclo da Riqueza <onboarding@resend.dev>';
  const enviar = corpo.teste || !chaveResend ? null : enviadorResend(chaveResend, remetente, fetch);
  const avisar = async (espacoId: number, tipo: string) => {
    try { return await rodarAvisos({ db, calc, espacoId, tipo, enviar }); }
    catch (e) { return { espacoId, tipo, msg: 'ERRO nos avisos — ' + ((e as Error).message || String(e)) }; }
  };

  // conferência diária (só o agendamento)
  if (corpo.acao === 'conferencia') {
    if (!agendado) return resposta({ ok: false, erro: 'só o agendamento pede a conferência' }, 401);
    try {
      const para = destinatarios({ emails: Deno.env.get('CONFERENCIA_PARA') || '' });
      const tudoCertoPorEmail = !/^n(ao|ão|o)?$/i.test(Deno.env.get('CONFERENCIA_TUDO_CERTO') || '');
      return resposta(await rodarConferencia({ db, calc, enviar, para, tudoCertoPorEmail }));
    } catch (e) { return resposta({ ok: false, erro: (e as Error).message || String(e) }, 500); }
  }

  // resumo da semana (só o agendamento)
  if (corpo.acao === 'resumo') {
    if (!agendado) return resposta({ ok: false, erro: 'só o agendamento manda o resumo' }, 401);
    const { data, error } = await db.from('config').select('espaco_id').eq('avisos_email', true);
    if (error) return resposta({ ok: false, erro: error.message }, 500);
    const res = [];
    for (const c of data || []) res.push(await avisar(c.espaco_id, 'resumo'));
    return resposta({ ok: true, semChave: !chaveResend, res });
  }

  const id = Deno.env.get('PLUGGY_CLIENT_ID'), secret = Deno.env.get('PLUGGY_CLIENT_SECRET');
  if (!id || !secret) return resposta({ ok: false, erro: 'faltam os segredos da Pluggy no servidor' }, 500);

  let espacos: number[];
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
    let r: Record<string, unknown>;
    try { r = { espacoId, ...(await sincronizarEspaco({ db, cliente, espacoId, aplicarMudancas: !corpo.teste })) }; }
    catch (e) {
      const msg = 'ERRO — ' + ((e as Error).message || String(e));
      if (!corpo.teste) await db.from('pluggy_itens').update({ ultima_sync: new Date().toISOString(), mensagem: msg }).eq('espaco_id', espacoId);
      r = { espacoId, ok: false, msg };
    }
    if (agendado) r.avisos = await avisar(espacoId, 'diario');   // depois da leitura, como o sincronizar() da planilha
    res.push(r);
  }
  // o app recebe só o resumo; o relatório detalhado vai só para quem testa ou para o agendamento
  return resposta({ ok: res.every(r => r.ok), res: res.map(r => (corpo.teste || agendado ? r : { ok: r.ok, msg: r.msg, resumo: r.resumo })) });
});
