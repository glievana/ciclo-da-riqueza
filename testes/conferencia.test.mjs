// Conferência diária (supabase/functions/pluggy/conferencia.js): erros do app agrupados e as checagens
// de dados de cada espaço, com espaços fictícios num Postgres local lido como o servidor (service_role)
// e um Resend simulado. Falha com código 1.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';
import path from 'path';
import { clienteLocal } from './fixtures/sb-local.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url)), raiz = path.resolve(aqui, '..');
const C = await import(pathToFileURL(path.join(raiz, 'supabase', 'functions', 'pluggy', 'conferencia.js')).href);
const A = await import(pathToFileURL(path.join(raiz, 'supabase', 'functions', 'pluggy', 'avisos.js')).href);
const calc = createRequire(import.meta.url)(path.join(raiz, 'supabase', 'functions', '_shared', 'calculos.js'));
let falhas = 0;
const ok = (cond, msg) => { console.log((cond ? '  ok   ' : '  FALHA ') + msg); if (!cond) falhas++; };
const sql = f => readFileSync(path.join(raiz, 'supabase', f), 'utf8');
const AGORA = new Date('2026-12-14T10:30:00Z');   // segunda, 7h30 em São Paulo

async function banco(dados) {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create table auth.users (id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
    grant usage on schema auth to authenticated, anon; grant execute on function auth.uid() to authenticated, anon;
    grant usage on schema public to authenticated, anon;
  `);
  await db.exec(sql('contas.sql')); await db.exec(sql('dados.sql')); await db.exec(sql('conferencia.sql'));
  await db.exec(dados);
  return db;
}

// espaço 1: casal fictício com um problema de cada tipo; 2: sem e-mails; 3: mentorado ainda na
// planilha (só a linha em espacos: não pode ser lido); 4: tudo certo.
const db = await banco(`
  insert into espacos(api_url, chave, apelido) values ('a', 'k', 'Casal fictício'), ('b', 'k', 'Sem e-mails'), ('c', 'k', 'Na planilha'), ('d', 'k', 'Em dia');
  insert into config(espaco_id, emails) values (1, 'ana@ficticio.test'), (2, null), (4, 'duda@ficticio.test');
  insert into cartoes(espaco_id, nome, limite, dia_fechamento, dia_vencimento, ordem) values
    (1, 'Cartão Laranja', 5000, 25, 5, 0), (1, 'Cartão Roxo', 2000, 3, 10, 1), (4, 'Cartão Verde', 1000, 25, 5, 0);
  insert into compras(id, espaco_id, descricao, forma, valor_parcela, parcelas, primeira_fatura) values
    ('11111111-1111-1111-1111-111111111111', 1, 'Geladeira', 'Cartão Laranja', 300, 7, '2027-01'),
    ('22222222-2222-2222-2222-222222222222', 1, 'Curso online', 'Cartão Roxo', 150, 3, '2026-11'),
    -- casos vistos nos dados do casal em 11/12 (aqui com nomes e valores fictícios):
    -- a compra guarda o nome mais curto e 1 centavo de diferença
    ('33333333-3333-3333-3333-333333333333', 1, 'Adapta Org', 'Cartão Laranja', 99.01, 10, '2027-01'),
    -- dois ingressos iguais: duas compras e duas linhas por parcela
    ('44444444-4444-4444-4444-444444444444', 1, 'Show', 'Cartão Laranja', 72.50, 3, '2027-01'),
    ('55555555-5555-5555-5555-555555555555', 1, 'Show', 'Cartão Laranja', 72.50, 3, '2027-01');
  insert into lancamentos(espaco_id, data, descricao, categoria, tipo, forma, valor, fatura, competencia, ciclo, origem, parcela_num, parcela_total, compra_id) values
    -- "A classificar" com mais de 14 dias
    (1, '2026-11-20', 'Loja sem nome', 'Outros', 'Despesa', 'Pix/Conta', 50, null, '2026-11', 'A classificar', 'banco', null, null, null),
    -- parcela 3/10 lançada duas vezes (o resto está na compra Geladeira)
    (1, '2026-09-15', 'Geladeira 3/10', 'Casa/Utilidades', 'Despesa', 'Cartão Laranja', 300, '2026-12', '2026-12', 'Padrão de vida', 'banco', 3, 10, null),
    (1, '2026-09-15', 'Geladeira 3/10', 'Casa/Utilidades', 'Despesa', 'Cartão Laranja', 300, '2026-12', '2026-12', 'Padrão de vida', 'importacao', 3, 10, null),
    -- parcelado lançado pelo app, todas as parcelas: nada a apontar
    (1, '2026-12-01', 'Sofá', 'Casa/Utilidades', 'Despesa', 'Cartão Laranja', 200, '2026-12', '2026-12', 'Padrão de vida', 'manual', 1, 3, null),
    (1, '2026-12-01', 'Sofá', 'Casa/Utilidades', 'Despesa', 'Cartão Laranja', 200, '2027-01', '2027-01', 'Padrão de vida', 'manual', 2, 3, null),
    (1, '2026-12-01', 'Sofá', 'Casa/Utilidades', 'Despesa', 'Cartão Laranja', 200, '2027-02', '2027-02', 'Padrão de vida', 'manual', 3, 3, null),
    -- parcela 2/5 sem compra: as 3 seguintes somem da previsão
    (1, '2026-10-20', 'Tênis 2/5', 'Vestuário/Beleza', 'Despesa', 'Cartão Roxo', 100, '2026-12', '2026-12', 'Eu mereço', 'banco', 2, 5, null),
    -- nome mais curto na compra e centavo de diferença: coberto, nada a apontar
    (1, '2026-10-05', 'Adapta Orgs 1/12', 'Casa/Utilidades', 'Despesa', 'Cartão Laranja', 99, '2026-11', '2026-11', 'Padrão de vida', 'banco', 1, 12, null),
    (1, '2026-10-05', 'Adapta Orgs 2/12', 'Casa/Utilidades', 'Despesa', 'Cartão Laranja', 99, '2026-12', '2026-12', 'Padrão de vida', 'banco', 2, 12, null),
    -- dois ingressos iguais (2 por mês, 2 compras): não é duplicado
    (1, '2026-08-05', 'Show 1/6', 'Lazer', 'Despesa', 'Cartão Laranja', 72.50, '2026-10', '2026-10', 'Eu mereço', 'manual', 1, 6, null),
    (1, '2026-08-05', 'Show 1/6', 'Lazer', 'Despesa', 'Cartão Laranja', 72.50, '2026-10', '2026-10', 'Eu mereço', 'manual', 1, 6, null),
    (1, '2026-08-05', 'Show 2/6', 'Lazer', 'Despesa', 'Cartão Laranja', 72.50, '2026-11', '2026-11', 'Eu mereço', 'banco', 2, 6, null),
    (1, '2026-08-05', 'Show 2/6', 'Lazer', 'Despesa', 'Cartão Laranja', 72.50, '2026-11', '2026-11', 'Eu mereço', 'banco', 2, 6, null),
    (1, '2026-08-05', 'Show 3/6', 'Lazer', 'Despesa', 'Cartão Laranja', 72.50, '2026-12', '2026-12', 'Eu mereço', 'banco', 3, 6, null),
    (1, '2026-08-05', 'Show 3/6', 'Lazer', 'Despesa', 'Cartão Laranja', 72.50, '2026-12', '2026-12', 'Eu mereço', 'banco', 3, 6, null),
    -- a última parcela veio do banco com outro nome e 1 centavo a menos: coberta
    (1, '2026-09-24', 'Pix parcelado 3/4', 'Outros', 'Despesa', 'Cartão Laranja', 64.20, '2026-11', '2026-11', 'Padrão de vida', 'manual', 3, 4, null),
    (1, '2026-10-24', 'Transferência parcelada', 'Outros', 'Despesa', 'Cartão Laranja', 64.19, '2026-12', '2026-12', 'Padrão de vida', 'banco', 4, 4, null),
    -- 1ª parcela e mais nada: a de dezembro (fatura já fechada) não veio e as futuras não estão em compra
    (1, '2026-10-24', 'Loja Nova 1/5', 'Casa/Utilidades', 'Despesa', 'Cartão Laranja', 102.33, '2026-11', '2026-11', 'Padrão de vida', 'banco', 1, 5, null),
    -- compra Curso: só a 1ª parcela lançada; a de dezembro (fatura fechada) ficou só na previsão
    (1, '2026-10-30', 'Curso online 1/3', 'Educação', 'Despesa', 'Cartão Roxo', 150, '2026-11', '2026-11', 'Padrão de vida', 'banco', 1, 3, '22222222-2222-2222-2222-222222222222'),
    -- receita prevista que não caiu (05/12) e uma que ainda está no prazo (12/12)
    (1, '2026-12-05', 'Salário Ana (previsto)', 'Salário (ela)', 'Receita', 'Pix/Conta', 3200, null, '2026-12', 'Receita', 'previsto', null, null, null),
    (1, '2026-12-12', 'Salário Bruno (previsto)', 'Salário (ele)', 'Receita', 'Pix/Conta', 4800, null, '2026-12', 'Receita', 'previsto', null, null, null),
    -- espaço 2: só falta o e-mail
    (2, '2026-12-10', 'Mercado da Carla', 'Mercado', 'Despesa', 'Pix/Conta', 99, null, '2026-12', 'Padrão de vida', 'manual', null, null, null),
    -- espaço 4: em dia
    (4, '2026-12-10', 'Mercado', 'Mercado', 'Despesa', 'Cartão Verde', 80, '2027-01', '2027-01', 'Padrão de vida', 'banco', null, null, null),
    (4, '2026-11-10', 'Farmácia', 'Farmácia/Saúde', 'Despesa', 'Cartão Verde', 40, '2026-12', '2026-12', 'Padrão de vida', 'banco', null, null, null),
    (4, '2026-12-05', 'Salário Duda', 'Salário', 'Receita', 'Pix/Conta', 5000, null, '2026-12', 'Receita', 'banco', null, null, null),
    (4, '2026-12-13', 'Pizza', 'Restaurante/Delivery', 'Despesa', 'Pix/Conta', 60, null, '2026-12', 'A classificar', 'banco', null, null, null);
  insert into pluggy_itens(espaco_id, banco, item_id, forma, status, mensagem, ultima_sync, lido_em) values
    (1, 'Laranja', 'i1', 'Cartão Laranja', 'UPDATED', 'OK — 2 lançado(s)', '2026-12-14T00:00:00Z', '2026-12-08T12:00:00Z'),
    (1, 'Banco da conta', 'i2', 'Pix/Conta', 'LOGIN_ERROR', 'OK — 0 lançado(s)', '2026-12-14T00:00:00Z', '2026-12-13T23:00:00Z'),
    (1, 'Roxo', 'i3', 'Cartão Roxo', 'UPDATED', 'OK — 1 lançado(s)', '2026-12-12T22:00:00Z', '2026-12-12T22:00:00Z'),
    (4, 'Verde', 'i4', 'Cartão Verde', 'UPDATED', 'OK — 1 lançado(s)', '2026-12-14T00:00:00Z', '2026-12-13T23:50:00Z');
  insert into erros_app(espaco_id, tipo, mensagem, origem, tela, aparelho, versao) values
    (1, 'erro', 'Cannot read properties of undefined (reading ''valor'')', 'salvarLanc @ index.html:2301:17', 'mes', 'iOS 18 · Safari · app', 'cr-v58'),
    (1, 'erro', 'Cannot read properties of undefined (reading ''valor'')', 'salvarLanc @ index.html:2301:17', 'mes', 'iOS 18 · Safari · app', 'cr-v58'),
    (2, 'erro', 'Cannot read properties of undefined (reading ''valor'')', 'salvarLanc @ index.html:2301:17', 'cartoes', 'Android 14 · Chrome', 'cr-v57'),
    (2, 'promessa', 'Sem conexão', null, 'ciclo', 'Android 14 · Chrome', 'cr-v58'),
    (1, 'erro', 'erro de anteontem', null, 'ciclo', 'iOS 18 · Safari', 'cr-v57');
  update erros_app set criado_em = '2026-12-14T09:00:00Z';
  update erros_app set criado_em = '2026-12-12T09:00:00Z' where mensagem = 'erro de anteontem';
`);
const srv = clienteLocal(db, 'servidor');
console.log('conferência diária');

// ---------------------------------------------------------------- checagens de um espaço
const fonteDe = async id => {
  const f = { config: (await db.query(`select * from config where espaco_id = ${id}`)).rows[0] || {} };
  for (const t of ['cartoes', 'compras', 'lancamentos', 'pluggy_itens']) f[t] = (await db.query(`select coalesce(json_agg(x), '[]') as j from ${t} x where espaco_id = ${id}`)).rows[0].j;
  return f;
};
const p1 = C.checarEspaco(await fonteDe(1), calc, AGORA);
const det = cod => (p1.find(p => p.codigo === cod) || { detalhes: [] }).detalhes;
ok(JSON.stringify(det('a-classificar')) === '["1 lançamento para classificar (o mais antigo de 20/11)"]', '"A classificar" parado há mais de 14 dias: ' + det('a-classificar'));
ok(JSON.stringify(det('parcelas-duplicadas')) === '["Cartão Laranja, fatura de 12/2026: parcela 3/10 lançada 2 vezes"]', 'parcela duplicada: ' + det('parcelas-duplicadas'));
ok(JSON.stringify(det('parcelas-sem-compra').slice().sort()) === JSON.stringify([
  'Cartão Laranja: parcelamento em 5x com 3 parcelas futuras fora da previsão (de 01/2027 a 03/2027)',
  'Cartão Laranja: parcelamento em 5x sem a parcela 2 na fatura de 12/2026 (já fechada)',
  'Cartão Roxo: parcelamento em 5x com 3 parcelas futuras fora da previsão (de 01/2027 a 03/2027)']), 'parcela sem compra (futuras) e parcela que não veio numa fatura já fechada: ' + det('parcelas-sem-compra'));
ok(!JSON.stringify(p1).includes('3x'), 'parcelado lançado inteiro pelo app (Sofá 1/3 a 3/3) e compra com o resto (Geladeira) não são apontados');
ok(!/12x|6x|2 vezes \(faturas/.test(JSON.stringify(p1)), 'calibrado com os dados do casal: compra com nome mais curto e centavo de diferença, e dois ingressos iguais (2 por mês, 2 compras), não são apontados');
// a fatura que o app mostra depende da regra da fatura (a branch da migração a troca); o que importa é não bater com os lançamentos
const fat = det('fatura'), mFat = /^Cartão Roxo, fatura de 12\/2026 \(fechada\): o app mostra (R\$ [\d.,]+) e os lançamentos somam R\$ 100,00$/.exec(fat[0] || '');
ok(fat.length === 1 && mFat && mFat[1] !== 'R$ 100,00', 'fatura fechada que não bate: ' + fat);
ok(JSON.stringify(det('conexao')) === '["Banco da conta: a senha ou o acesso mudou: é preciso conectar de novo","Laranja: a Pluggy não lê o banco desde 08/12","Roxo: a sincronização não roda desde 12/12"]',
  'conexão parada (acesso, leitura do banco e sincronização): ' + det('conexao'));
ok(JSON.stringify(det('receita-prevista')) === '["1 receita prevista com a data passada (a mais antiga de 05/12)"]', 'receita prevista que não caiu (a de 12/12 ainda está no prazo)');
ok(!det('sem-emails').length, 'espaço com e-mails não é apontado');
const p2 = C.checarEspaco(await fonteDe(2), calc, AGORA), p4 = C.checarEspaco(await fonteDe(4), calc, AGORA);
ok(p2.length === 1 && p2[0].codigo === 'sem-emails', 'espaço sem config.emails é apontado');
ok(p4.length === 0, 'espaço em dia: nada a apontar (um "A classificar" de ontem não é acúmulo)');
const muitos = await fonteDe(4);
muitos.lancamentos = muitos.lancamentos.concat(Array.from({ length: 15 }, (_, i) => ({ data: '2026-12-1' + (i % 4), descricao: 'x', tipo: 'Despesa', forma: 'Pix/Conta', valor: 1, competencia: '2026-12', ciclo: 'A classificar' })));
ok(C.checarEspaco(muitos, calc, AGORA).some(p => p.codigo === 'a-classificar'), '15 ou mais "A classificar" é acúmulo, mesmo recentes');

// ---------------------------------------------------------------- erros agrupados
const g = C.agruparErros((await db.query(`select * from erros_app where criado_em > '2026-12-13T10:30:00Z'`)).rows);
ok(g.length === 2 && g[0].vezes === 3 && JSON.stringify(g[0].espacos) === '[1,2]' && JSON.stringify(g[0].versoes) === '["cr-v57","cr-v58"]'
  && JSON.stringify(g[0].telas) === '["cartoes","mes"]' && g[0].aparelhos.length === 2, 'mesmo erro agrupado: quantas vezes, em quais espaços, versões, telas e aparelhos');

// ---------------------------------------------------------------- a rodada inteira, com o Resend simulado
const enviados = [];
const fetchFalso = async (url, op) => { enviados.push({ url, chave: op.headers['Idempotency-Key'], ...JSON.parse(op.body) }); return { status: 200, text: async () => '{"id":"x"}' }; };
const enviar = A.enviadorResend('re_teste', 'Ciclo da Riqueza <contato@ficticio.test>', fetchFalso);
const r = await C.rodarConferencia({ db: srv, calc, agora: AGORA, enviar, para: ['gabriel@ficticio.test'] });
const e = enviados[0];
ok(r.enviado && enviados.length === 1 && JSON.stringify(e.to) === '["gabriel@ficticio.test"]' && e.chave === 'conferencia-2026-12-14T07:30', 'um e-mail para o Gabriel, com chave contra repetição: ' + r.msg);
ok(r.espacos === 3 && !/Na planilha|espaço 3/.test(e.text), 'conferiu os 3 espaços que estão no Supabase; o que ainda está na planilha não é lido');
ok(e.subject === '⚠️ Conferência diária (14/12/2026): 4 erros do app, 7 problemas nos dados', 'assunto: ' + e.subject);
ok(e.text.includes("Cannot read properties of undefined (reading 'valor') [salvarLanc @ index.html:2301:17] — 3 vezes") && e.text.includes('espaço 1 (Casal fictício), espaço 2 (Sem e-mails)')
  && e.text.includes('versão cr-v57, cr-v58') && !e.text.includes('anteontem'), 'erros das últimas 24 h agrupados, com espaços e versões (o de anteontem fica fora)');
ok(e.text.includes('espaço 2 (Sem e-mails):') && e.text.includes('Parcelas sem compra') && !e.text.includes('Em dia'), 'checagens que falharam por espaço; o espaço em dia não aparece');
ok(!/Geladeira|Tênis|Sofá|Curso|Salário|Loja sem nome|Mercado|3\.200|ana@ficticio/.test(e.text + e.html), 'o e-mail não traz descrições, valores de receita nem e-mails das pessoas');
ok(!/gasto/i.test(e.text + e.html) && e.html.startsWith('<!DOCTYPE html>') && e.html.includes('Erros do app (últimas 24 h)'), 'texto e HTML, sem "gasto"');

// sem destinatário ou sem chave: mostra o que mandaria e não envia
const sem = await C.rodarConferencia({ db: srv, calc, agora: AGORA, enviar: null, para: ['gabriel@ficticio.test'] });
ok(!sem.enviado && sem.texto && enviados.length === 1, 'modo teste: devolve o texto e não envia');
const semPara = await C.rodarConferencia({ db: srv, calc, agora: AGORA, enviar, para: [] });
ok(!semPara.enviado && /CONFERENCIA_PARA/.test(semPara.msg) && enviados.length === 1, 'sem CONFERENCIA_PARA: nada enviado');

// tudo certo: e-mail curto (ou nenhum, se desligado)
const limpo = await banco(`
  insert into espacos(api_url, chave) values ('d', 'k');
  insert into config(espaco_id, emails) values (1, 'duda@ficticio.test');
  insert into lancamentos(espaco_id, data, descricao, categoria, tipo, forma, valor, competencia, ciclo) values (1, '2026-12-10', 'Mercado', 'Mercado', 'Despesa', 'Pix/Conta', 80, '2026-12', 'Padrão de vida');
`);
const t1 = await C.rodarConferencia({ db: clienteLocal(limpo, 'servidor'), calc, agora: AGORA, enviar, para: ['gabriel@ficticio.test'] });
ok(t1.tudoCerto && t1.enviado && enviados[1].subject === '✅ Conferência diária (14/12/2026): tudo certo' && enviados[1].text.includes('1 espaço conferido'), 'sem nada de errado: e-mail curto "tudo certo"');
const t2 = await C.rodarConferencia({ db: clienteLocal(limpo, 'servidor'), calc, agora: AGORA, enviar, para: ['gabriel@ficticio.test'], tudoCertoPorEmail: false });
ok(!t2.enviado && enviados.length === 2, 'com o "tudo certo" desligado, nenhum e-mail');

// ---------------------------------------------------------------- a função e a agenda
const idx = readFileSync(path.join(raiz, 'supabase', 'functions', 'pluggy', 'index.ts'), 'utf8');
ok(/corpo\.acao === 'conferencia'[\s\S]*if \(!agendado\)[\s\S]*rodarConferencia/.test(idx) && idx.includes("Deno.env.get('CONFERENCIA_PARA')"), 'a função só faz a conferência a pedido do agendamento e manda para CONFERENCIA_PARA');
const ag = sql('conferencia-agenda.sql');
ok(/'conferencia-diaria', '30 10 \* \* \*'/.test(ag) && ag.includes('"acao": "conferencia"') && ag.includes("interval '90 days'"), 'agendamento: todo dia às 7h30 de Brasília (10h30 UTC) e erros apagados depois de 90 dias');

console.log(falhas ? `conferência: ${falhas} falha(s)` : 'conferência: tudo certo');
process.exit(falhas ? 1 : 0);
