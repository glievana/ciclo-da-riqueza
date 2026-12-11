// Erros do app: o bloco "ERROS DO APP" do index.html (lido do próprio arquivo) e a tabela erros_app de
// supabase/conferencia.sql num Postgres local (PGlite). Confere que a mensagem vai limpa (sem valores,
// e-mails, textos da pessoa nem endereços com parâmetros), o limite por abertura do app, a fila sem
// login e que cada pessoa só grava no próprio espaço e não lê nada. Falha com código 1.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';
import { clienteLocal } from './fixtures/sb-local.mjs';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let falhas = 0;
const ok = (cond, msg) => { console.log((cond ? '  ok   ' : '  FALHA ') + msg); if (!cond) falhas++; };
const falha = async p => { try { const r = await p; return !!(r && r.error); } catch (e) { return true; } };

// ---------------------------------------------------------------- banco local
const sql = f => readFileSync(path.join(raiz, 'supabase', f), 'utf8');
const db = new PGlite();
const A = '00000000-0000-0000-0000-00000000000a', B = '00000000-0000-0000-0000-00000000000b', N = '00000000-0000-0000-0000-00000000000c';
await db.exec(`
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  grant usage on schema auth to authenticated, anon; grant execute on function auth.uid() to authenticated, anon;
  grant usage on schema public to authenticated, anon;
`);
await db.exec(sql('contas.sql')); await db.exec(sql('dados.sql'));
await db.exec(sql('conferencia.sql')); await db.exec(sql('conferencia.sql'));
console.log('erros do app');
ok(true, 'conferencia.sql roda (duas vezes, sem estragar nada)');
await db.exec(`
  insert into auth.users values ('${A}', 'ana@ficticio.test'), ('${B}', 'bia@ficticio.test'), ('${N}', 'novo@ficticio.test');
  insert into espacos(api_url, chave, apelido) values ('a', 'k1', 'Casal fictício'), ('b', 'k2', 'Bia');
  insert into membros values (1, '${A}', 'titular', 'Ana'), (2, '${B}', 'titular', 'Bia');
`);
const como = uid => clienteLocal(db, uid);
const linha = { mensagem: 'x is not a function', origem: 'f @ index.html:1:1', tela: 'ciclo', aparelho: 'iOS 18 · Safari', versao: 'cr-v58', tipo: 'erro' };

ok(!(await falha(como(A).from('erros_app').insert(linha))), 'a pessoa logada grava um erro');
const g = (await db.query('select espaco_id, user_id from erros_app')).rows[0];
ok(g && +g.espaco_id === 1 && g.user_id === A, 'o espaço e a pessoa vêm do login (espaço 1, Ana), não do app');
ok(await falha(como(A).from('erros_app').insert(Object.assign({}, linha, { espaco_id: 2 }))), 'não grava erro no espaço de outra pessoa');
await como(A).from('erros_app').insert(Object.assign({}, linha, { user_id: B }));
ok((await db.query(`select count(*)::int as n from erros_app where user_id = '${B}'`)).rows[0].n === 0, 'não se passa por outra pessoa (user_id vem do login)');
ok(!(await falha(como(N).from('erros_app').insert(linha))) && (await db.query(`select espaco_id from erros_app where user_id = '${N}'`)).rows[0].espaco_id === null, 'quem ainda não tem espaço grava sem espaço');
ok(await falha(como(A).from('erros_app').select('*')), 'o app não lê os erros (nem os próprios)');
ok(await (async () => { await db.exec('set role anon'); try { await db.query(`insert into erros_app(mensagem) values ('x')`); return false; } catch (e) { return true; } finally { await db.exec('reset role'); } })(), 'quem não está logado não grava');
ok(await falha(como(A).from('erros_app').insert(Object.assign({}, linha, { mensagem: 'x'.repeat(301) }))), 'mensagem longa demais é recusada');
ok(await falha(como(A).from('erros_app').insert(Object.assign({}, linha, { versao: 'qualquer' }))), 'versão fora do formato cr-vNN é recusada');
for (let i = 0; i < 60; i++) await como(B).from('erros_app').insert(linha);
ok((await db.query(`select count(*)::int as n from erros_app where user_id = '${B}'`)).rows[0].n === 50, 'no máximo 50 erros por pessoa por dia (o resto é descartado sem erro)');
ok((await como('servidor').from('erros_app').select('*')).data.length > 50, 'o servidor (conferência) lê os erros');

// ---------------------------------------------------------------- o código do app
console.log('\ncódigo do app (index.html)');
const html = readFileSync(path.join(raiz, 'index.html'), 'utf8');
const ini = html.indexOf('// ================================================================ ERROS DO APP'), fim = html.indexOf('// ================================================================ FIM DOS ERROS DO APP');
ok(ini > 0 && fim > ini, 'bloco dos erros encontrado no index.html');
const bloco = html.slice(ini, fim);

function ambiente({ logado = true, demo = false, conta = true } = {}) {
  const ls = new Map(logado ? [['sb-proj-auth-token', '{}']] : []);
  const ouvintes = {}, timers = [];
  const env = {
    DEMO: demo, contaOn: () => conta, sbCli: null, est: { tela: 'mes' },
    localStorage: { getItem: k => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)), removeItem: k => ls.delete(k), key: i => [...ls.keys()][i] ?? null, get length() { return ls.size; } },
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1', standalone: true },
    window: { addEventListener: (t, f) => { (ouvintes[t] = ouvintes[t] || []).push(f); }, matchMedia: () => ({ matches: false }), caches: true },
    document: { getElementById: id => (id === 'main' ? {} : null) },
    caches: { keys: async () => ['cr-v9', 'cr-v58', 'outro'] },
    setTimeout: f => timers.push(f),
    supa: async () => Object.assign(clienteLocal(db, A), { auth: { getSession: async () => ({ data: { session: env.logado ? { user: { id: A } } : null } }) } }),
  };
  env.logado = logado;
  const nomes = ['DEMO', 'contaOn', 'sbCli', 'est', 'localStorage', 'navigator', 'window', 'document', 'caches', 'setTimeout', 'supa'];
  const f = new Function(...nomes, 'matchMedia', bloco + '; return { limparErro, aparelhoResumo, origemErro, registrarErro, enviarErros, ERROS };');
  const api = f(...nomes.map(n => env[n]), env.window.matchMedia);
  return Object.assign(api, { env, ouvintes, timers, fila: () => JSON.parse(ls.get('cr_erros_fila') || '[]'), rodarTimers: async () => { while (timers.length) await timers.shift()(); } });
}
const E = ambiente();
const L = E.limparErro;
ok(L("Cannot read properties of undefined (reading 'valor')") === "Cannot read properties of undefined (reading 'valor')", 'nomes do código entre aspas ficam (ajudam a achar o erro)');
ok(L('JSON Parse error: Unexpected identifier "Mercado Bom Preço"') === 'JSON Parse error: Unexpected identifier "…"', 'texto da pessoa entre aspas some');
ok(L("Valor inválido: R$ 1.234,56 no lançamento") === 'Valor inválido: # no lançamento', 'valores somem');
ok(L('Falhou para ana@ficticio.test') === 'Falhou para [e-mail]', 'e-mail some');
ok(L('Load failed https://ciclodariqueza.app.br/?lancar=480.00&ciclo=Investimento') === 'Load failed https://ciclodariqueza.app.br/', 'endereço vai sem os parâmetros');
ok(L('') === 'erro sem mensagem' && L('x'.repeat(500)).length === 300, 'mensagem vazia ou longa demais');
ok(E.aparelhoResumo(E.env.navigator.userAgent, true) === 'iOS 18 · Safari · app', 'aparelho resumido: ' + E.aparelhoResumo(E.env.navigator.userAgent, true));
ok(E.aparelhoResumo('Mozilla/5.0 (Linux; Android 14; SM-A146M) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', false) === 'Android 14 · Chrome', 'Android com Chrome');
const pilhaChrome = 'TypeError: x\n    at salvarLanc (https://ciclodariqueza.app.br/index.html?fonte=supabase:2301:17)\n    at HTMLFormElement.<anonymous> (https://ciclodariqueza.app.br/:9:1)';
const pilhaSafari = 'salvarLanc@https://ciclodariqueza.app.br/index.html:2301:17\n@https://ciclodariqueza.app.br/:9:1';
ok(E.origemErro({ stack: pilhaChrome }) === 'salvarLanc @ index.html:2301:17' && E.origemErro({ stack: pilhaSafari }) === 'salvarLanc @ index.html:2301:17', 'onde no código, no Chrome e no Safari, sem os parâmetros do endereço');
ok(E.origemErro(null, 'https://ciclodariqueza.app.br/calculos.js?x=1', 12, 3) === 'calculos.js:12:3', 'sem pilha: arquivo, linha e coluna do evento');

// o caminho todo: erro → fila → Supabase local
await db.exec('delete from erros_app');
ok(E.ouvintes.error && E.ouvintes.unhandledrejection, 'o app escuta erros e promessas recusadas');
E.ouvintes.error[0]({ message: 'Uncaught TypeError: soma de R$ 99,90 falhou', error: { stack: pilhaChrome } });
E.ouvintes.error[0]({ message: 'Uncaught TypeError: soma de R$ 99,90 falhou', error: { stack: pilhaChrome } });   // repetido
E.ouvintes.unhandledrejection[0]({ reason: new Error('Sem conexão') });
ok(E.fila().length === 2, 'a mesma mensagem não vai duas vezes na mesma abertura');
await E.rodarTimers();
const gravados = (await db.query('select * from erros_app order by id')).rows;
ok(gravados.length === 2 && E.fila().length === 0, 'enviado ao Supabase e a fila esvaziou');
ok(gravados[0].mensagem === 'Uncaught TypeError: soma de # falhou' && gravados[0].origem === 'salvarLanc @ index.html:2301:17' && gravados[0].tela === 'mes'
  && gravados[0].aparelho === 'iOS 18 · Safari · app' && gravados[0].versao === 'cr-v58' && gravados[0].tipo === 'erro' && +gravados[0].espaco_id === 1,
  'linha gravada: mensagem limpa, lugar, tela, aparelho, versão do cache (a mais nova) e espaço');
ok(gravados[1].tipo === 'promessa' && gravados[1].mensagem === 'Sem conexão', 'promessa recusada também vai');
const colunas = Object.keys(gravados[0]).sort().join(',');
ok(colunas === 'aparelho,criado_em,espaco_id,id,mensagem,origem,tela,tipo,user_id,versao', 'nada além disso é guardado (' + colunas + ')');
for (let i = 0; i < 10; i++) E.ouvintes.error[0]({ message: 'erro ' + i, error: null });
ok(E.ERROS.n === 5 && E.fila().length === 3, 'no máximo 5 por abertura do app');

const S = ambiente({ logado: false });
S.ouvintes.error[0]({ message: 'erro antes do login', error: null });
await S.rodarTimers();
ok(S.fila().length === 1, 'sem login no Supabase, o erro espera na fila do celular');
S.env.localStorage.setItem('sb-proj-auth-token', '{}'); S.env.logado = true;
await S.enviarErros();
ok(S.fila().length === 0 && (await db.query(`select count(*)::int as n from erros_app where mensagem = 'erro antes do login'`)).rows[0].n === 1, 'e vai quando a pessoa entra');
const D = ambiente({ demo: true });
D.ouvintes.error[0]({ message: 'erro no modo demonstração', error: null });
ok(D.fila().length === 0, 'modo demonstração não registra');

console.log(falhas ? `erros do app: ${falhas} falha(s)` : 'erros do app: tudo certo');
process.exit(falhas ? 1 : 0);
