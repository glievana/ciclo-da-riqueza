// Avisos por e-mail (supabase/functions/pluggy/avisos.js): resumo da semana, "pague-se primeiro" e
// conexão com o banco que precisa de atenção. Casal fictício (Ana e Bruno) num Postgres local, lido
// como o papel do servidor (service_role), e um Resend simulado que guarda os e-mails "enviados".
// Falha com código 1.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';
import path from 'path';
import { clienteLocal } from './fixtures/sb-local.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url)), raiz = path.resolve(aqui, '..');
const A = await import(pathToFileURL(path.join(raiz, 'supabase', 'functions', 'pluggy', 'avisos.js')).href);
const copia = path.join(raiz, 'supabase', 'functions', '_shared', 'calculos.js');
const calc = createRequire(import.meta.url)(copia);   // a cópia que a função usa
let falhas = 0;
const ok = (cond, msg) => { console.log((cond ? '  ok   ' : '  FALHA ') + msg); if (!cond) falhas++; };
console.log('avisos');

ok(readFileSync(copia, 'utf8') === readFileSync(path.join(raiz, 'calculos.js'), 'utf8'),
  'a função usa a mesma conta do app (supabase/functions/_shared/calculos.js igual a calculos.js; se mudar um, copie para o outro)');
ok(A.brl(1234.5) === 'R$ 1.234,50' && A.brl(-30) === '-R$ 30,00', 'valores em reais como na planilha');
ok(JSON.stringify(A.destinatarios({ emails: 'ana@ficticio.test, bruno@ficticio.test; x' })) === '["ana@ficticio.test","bruno@ficticio.test"]', 'lê a lista de e-mails da configuração e ignora o que não é e-mail');

// ---------------------------------------------------------------- banco local
const sql = f => readFileSync(path.join(raiz, 'supabase', f), 'utf8');
const db = new PGlite();
await db.exec(`
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  grant usage on schema auth to authenticated, anon; grant execute on function auth.uid() to authenticated, anon;
  grant usage on schema public to authenticated, anon;
`);
await db.exec(sql('contas.sql'));
await db.exec(sql('dados.sql'));
await db.exec(`
  insert into espacos(api_url, chave) values ('ficticio', 'k'), ('outro', 'k2');
  insert into config(espaco_id, pessoas, meta, mes_inicial, pronto, emails, aporte_min, avisos_email) values
    (1, '[{"nome":"Ana"},{"nome":"Bruno"}]', 0.1, '2026-11', true, 'ana@ficticio.test, bruno@ficticio.test', 500, true),
    (2, '[{"nome":"Carla"}]', 0.1, '2026-11', true, 'carla@ficticio.test', 0, false);
  insert into cartoes(espaco_id, nome, limite, dia_fechamento, dia_vencimento, ordem) values
    (1, 'Cartão Laranja', 2000, 25, 5, 0), (1, 'Cartão Roxo', 200, 3, 10, 1);
  insert into categorias(espaco_id, nome, tipo, ciclo_padrao) values
    (1, 'Mercado', 'Despesa', 'Padrão de vida'), (1, 'Restaurante/Delivery', 'Despesa', 'Eu mereço'), (1, 'Farmácia/Saúde', 'Despesa', 'Padrão de vida'),
    (1, 'Moradia', 'Despesa', 'Padrão de vida'), (1, 'Vestuário/Beleza', 'Despesa', 'Eu mereço'),
    (1, 'Salário (ele)', 'Receita', 'Receita'), (1, 'Salário (ela)', 'Receita', 'Receita'), (1, 'Outras receitas', 'Receita', 'Receita'),
    (1, 'Transferências', 'Despesa', 'Fora do ciclo'), (1, 'Investimentos', 'Despesa', 'Investimento');
  insert into previsao(espaco_id, categoria, mes, valor) values (1, 'Salário (ele)', 'base', 4800), (1, 'Salário (ela)', 'base', 3200);
  insert into lancamentos(espaco_id, data, descricao, categoria, tipo, forma, valor, fatura, competencia, ciclo, origem) values
    (1, '2026-12-08', 'Mercado Bom Preço', 'Mercado', 'Despesa', 'Pix/Conta', 300, null, '2026-12', 'Padrão de vida', 'banco'),
    (1, '2026-12-10', 'Pizza', 'Restaurante/Delivery', 'Despesa', 'Cartão Laranja', 80, '2027-01', '2027-01', 'Eu mereço', 'banco'),
    (1, '2026-12-12', 'Estorno da loja', 'Vestuário/Beleza', 'Estorno', 'Cartão Roxo', 30, '2026-12', '2026-12', 'Eu mereço', 'banco'),
    (1, '2026-12-13', 'Farmácia', 'Farmácia/Saúde', 'Despesa', 'Pix/Conta', 120, null, '2026-12', 'Padrão de vida', 'banco'),
    (1, '2026-12-14', 'Padaria', 'Mercado', 'Despesa', 'Pix/Conta', 20, null, '2026-12', 'Padrão de vida', 'manual'),
    -- fora do ciclo (transferência já conciliada) e investimento: aparecem à parte, fora das despesas
    (1, '2026-12-09', 'Pix para a conta da Ana', 'Transferências', 'Despesa', 'Pix/Conta', 1000, null, '2026-12', 'Fora do ciclo', 'banco'),
    (1, '2026-12-11', 'Aporte no Tesouro', 'Investimentos', 'Despesa', 'Pix/Conta', 600, null, '2026-12', 'Investimento', 'manual'),
    (1, '2026-12-01', 'Aluguel', 'Moradia', 'Despesa', 'Boleto', 1500, null, '2026-12', 'Padrão de vida', 'manual'),
    (1, '2026-11-28', 'Roupa', 'Vestuário/Beleza', 'Despesa', 'Cartão Roxo', 200, '2026-12', '2026-12', 'Eu mereço', 'banco'),
    (1, '2026-11-20', 'Mercado do mês', 'Mercado', 'Despesa', 'Cartão Laranja', 400, '2026-12', '2026-12', 'Padrão de vida', 'banco'),
    -- receitas para o pague-se primeiro
    (1, '2026-12-12', 'Salário Bruno', 'Salário (ele)', 'Receita', 'Pix/Conta', 4800, null, '2026-12', 'Receita', 'banco'),
    (1, '2026-12-13', 'Salário Ana (previsto)', 'Salário (ela)', 'Receita', 'Pix/Conta', 3200, null, '2026-12', 'Receita', 'previsto'),
    (1, '2026-12-14', 'Reembolso do condomínio', 'Outras receitas', 'Receita', 'Pix/Conta', 90, null, '2026-12', 'Fora do ciclo', 'manual'),
    (1, '2026-12-05', 'Freela antigo', 'Outras receitas', 'Receita', 'Pix/Conta', 700, null, '2026-12', 'Receita', 'manual'),
    (1, '2026-12-20', 'Salário que ainda vai cair', 'Salário (ela)', 'Receita', 'Pix/Conta', 3200, null, '2026-12', 'Receita', 'manual'),
    -- outro espaço (avisos desligados): nada dele pode aparecer nem ser enviado
    (2, '2026-12-13', 'Salário Carla', 'Salário (ela)', 'Receita', 'Pix/Conta', 6000, null, '2026-12', 'Receita', 'banco'),
    (2, '2026-12-09', 'Mercado da Carla', 'Mercado', 'Despesa', 'Pix/Conta', 999, null, '2026-12', 'Padrão de vida', 'banco');
  insert into pluggy_itens(espaco_id, banco, item_id, forma, status, mensagem) values
    (1, 'Laranja', 'item-lar', 'Cartão Laranja', 'LOGIN_ERROR', 'OK — 0 lançado(s)'),
    (1, 'Banco da conta', 'item-cc', 'Pix/Conta', 'UPDATED', 'OK — 2 lançado(s)'),
    (2, 'Banco da Carla', 'item-c', 'Pix/Conta', 'LOGIN_ERROR', 'ERRO — fora do ar');
`);
const srv = clienteLocal(db, 'servidor');
const pode = async (t, p) => (await db.query(`select has_table_privilege('service_role', 'public.${t}', '${p}') as v`)).rows[0].v;
ok(await pode('avisos_enviados', 'insert') && await pode('previsao', 'select') && !(await pode('avisos_enviados', 'delete')) && !(await pode('config', 'update')),
  'o servidor lê o espaço e registra o aviso, sem poder apagar o registro nem mudar a configuração');
ok(await (async () => { await db.exec("set role authenticated; set app.uid = '00000000-0000-0000-0000-000000000001'"); try { await db.query('select * from avisos_enviados'); return false; } catch (e) { return true; } finally { await db.exec('reset role'); } })(),
  'o app não lê os avisos enviados');

// Resend simulado
const enviados = []; let falharProximo = false;
const fetchFalso = async (url, op) => {
  const corpo = JSON.parse(op.body);
  if (falharProximo) { falharProximo = false; return { status: 422, text: async () => '{"message":"domínio não verificado"}' }; }
  enviados.push({ url, auth: op.headers.Authorization, chave: op.headers['Idempotency-Key'], ...corpo });
  return { status: 200, text: async () => JSON.stringify({ id: 'email-' + enviados.length }) };
};
const enviar = A.enviadorResend('re_teste', 'Ciclo da Riqueza <avisos@ficticio.test>', fetchFalso);
const SEG = new Date('2026-12-14T11:00:00Z');   // segunda, 8h em São Paulo
const rodar = (espacoId, tipo, agora = SEG, env = enviar) => A.rodarAvisos({ db: srv, calc, espacoId, tipo, agora, enviar: env });

// ---------------------------------------------------------------- resumo da semana
console.log('\nresumo da semana');
const d = calc.montarDados(await (async () => {
  const f = { config: (await db.query('select * from config where espaco_id = 1')).rows[0] };
  for (const t of ['cartoes', 'compras', 'lancamentos', 'previsao', 'investimentos', 'corridas', 'categorias', 'contas_fixas', 'receitas_fixas', 'regras', 'pluggy_itens'])
    f[t] = (await db.query(`select coalesce(json_agg(x), '[]') as j from ${t} x where espaco_id = 1`)).rows[0].j;
  return f;
})(), { hoje: '2026-12-14T08:00' });
const R = A.montarResumo(d, '2026-12-14');
const n = R.numeros;
ok(n.semana === 470 && n.nSemana === 4, 'despesas da semana: de 07/12 a 13/12, estorno descontado, hoje fora (R$ 470 em 4 lançamentos)');
ok(n.mes === 2510, 'despesas do mês: tudo com competência em dezembro, menos o estorno (R$ 2.510); a pizza da fatura de janeiro fica fora');
ok(JSON.stringify(n.top) === '[["Moradia",1500],["Mercado",720],["Vestuário/Beleza",170]]', 'as três maiores categorias do mês');
ok(n.renda === 8000 && n.aporte === 500, 'receita prevista do mês (R$ 8.000) e aporte mínimo (R$ 500), como na aba Previsão');
ok(n.diasFalta === 18 && n.porDia === Math.round((8000 - 500 - 2510) / 18 * 100) / 100, 'quanto ainda cabe por dia até o fim do mês (18 dias)');
const lar = n.cartoes.find(c => c.n === 'Laranja'), rox = n.cartoes.find(c => c.n === 'Roxo');
ok(lar && lar.f === 400 && lar.cor === '🟢' && rox && rox.f === 170 && rox.cor === '🟡', 'cartões: fatura de dezembro ÷ limite, com a cor (Laranja 20% verde, Roxo 85% amarelo)');
ok(R.assunto === '💰 Resumo da semana (07/12 a 13/12): R$ 470,00 de despesas', 'assunto: ' + R.assunto);
ok(R.texto.includes('Ainda cabem R$ 277,22 por dia (18 dias até o fim do mês)') && R.texto.includes('Laranja: R$ 400,00 (20% do limite)') && R.texto.includes('Resumo financeiro do casal'), 'texto do e-mail com o que cabe por dia e os cartões');
ok(n.semanaFora === 1000 && n.nSemanaFora === 1 && n.semanaInvest === 600 && n.mesFora === 1000 && n.mesInvest === 600,
  'fora do ciclo (R$ 1.000) e investimento (R$ 600) contados à parte, sem mudar as despesas, o "cabe por dia" nem as maiores categorias');
ok(JSON.stringify(n.ciclos) === '[["Padrão de vida",2340],["Eu mereço",170]]', 'despesas do mês por ciclo: Padrão de vida R$ 2.340 e Eu mereço R$ 170 (somam as despesas do mês)');
ok(R.texto.includes('Fora do ciclo (já conciliado): R$ 1.000,00 (1 lançamento)') && R.texto.includes('Investido na semana: R$ 600,00') && R.texto.includes('  Investimento: R$ 600,00')
  && R.html.includes('+ R$ 1.000,00 fora do ciclo (já conciliado)'), 'o e-mail mostra o fora do ciclo como já conciliado e o investimento separado');
ok(!/gasto/i.test(R.texto + R.html), 'linguagem do app: despesa e receita, nunca "gasto"');
ok(!R.texto.includes('Carla') && !R.texto.includes('999'), 'nada do outro espaço entra no resumo');

// ---------------------------------------------------------------- modo teste (sem chave): nada sai, nada fica registrado
console.log('\nsem envio (teste ou sem chave do Resend)');
const t0 = await rodar(1, 'diario', SEG, null);
ok(t0.enviados.length === 2 && t0.enviados.every(e => !e.enviado), 'mostra o que mandaria (pague-se e conexão) sem enviar');
ok((await db.query('select count(*)::int as n from avisos_enviados')).rows[0].n === 0 && enviados.length === 0, 'e não registra nada (o envio de verdade ainda vai acontecer)');

// ---------------------------------------------------------------- pague-se primeiro + conexão
console.log('\npague-se primeiro e conexão');
const r1 = await rodar(1, 'diario');
const pg = enviados.find(e => /pague-se/.test(e.subject)), cx = enviados.find(e => /conexão/.test(e.subject));
ok(pg && pg.subject === 'Ciclo da Riqueza: pague-se primeiro (R$ 480,00)', 'pague-se: só o salário que caiu nos últimos 3 dias (10% de R$ 4.800 = R$ 480)');
ok(pg && !/previsto|Reembolso|Freela|ainda vai cair/.test(pg.text), 'ignora receita prevista, fora do ciclo, antiga e futura');
ok(pg && pg.text.includes('https://ciclodariqueza.app.br/?lancar=480.00&ciclo=Investimento'), 'link que abre o app já com o investimento para lançar');
ok(pg && pg.html && pg.html.includes('href="https://ciclodariqueza.app.br/?lancar=480.00&amp;ciclo=Investimento"') && pg.html.includes('Lançar o investimento no app'),
  'pague-se com o mesmo visual e o botão que abre o app com o investimento preenchido');
ok(pg && JSON.stringify(pg.to) === '["ana@ficticio.test","bruno@ficticio.test"]' && pg.from === 'Ciclo da Riqueza <avisos@ficticio.test>' && pg.auth === 'Bearer re_teste' && pg.chave.startsWith('1-paguese-'),
  'envio pelo Resend para os e-mails da configuração, com chave contra repetição');
ok(cx && cx.html && cx.html.includes('Ver as conexões no app') && cx.html.includes('Laranja'), 'aviso de conexão com o mesmo visual');
ok(cx && cx.text.includes('Laranja: a senha ou o acesso mudou') && !cx.text.includes('Banco da conta') && !cx.text.includes('Carla'), 'conexão: avisa só o banco com problema, só do próprio espaço');
ok(r1.msg === 'paguese enviado; conexao enviado', 'resultado da rodada: ' + r1.msg);
ok(enviados.every(e => !e.to.includes('carla@ficticio.test')), 'o espaço com avisos desligados não recebe nada');

const r2 = await rodar(1, 'diario', new Date('2026-12-15T00:00:00Z'));   // 21h do mesmo dia
ok(r2.enviados.length === 0 && enviados.length === 2, 'na rodada seguinte do mesmo dia, nada se repete');
falharProximo = true;
const r3 = await rodar(1, 'diario', new Date('2026-12-15T10:00:00Z'));   // dia seguinte, 7h
ok(r3.enviados.length === 1 && r3.enviados[0].tipo === 'conexao' && !r3.enviados[0].enviado && /domínio não verificado/.test(r3.enviados[0].erro), 'no dia seguinte a conexão é lembrada; se o Resend recusa, mostra o erro');
const r4 = await rodar(1, 'diario', new Date('2026-12-15T10:05:00Z'));
ok(r4.enviados.length === 1 && r4.enviados[0].enviado && enviados.length === 3, 'o aviso que falhou sai na próxima rodada (não foi marcado como enviado)');

// ---------------------------------------------------------------- resumo pela rodada
const s1 = await rodar(1, 'resumo');
const rs = enviados.find(e => /Resumo da semana/.test(e.subject));
ok(s1.enviados.length === 1 && rs && rs.html.includes('Despesas da semana') && rs.text.includes('R$ 470,00'), 'resumo enviado com texto e HTML');
ok(rs && rs.html.startsWith('<!DOCTYPE html>') && rs.html.includes('#0D0C0B') && rs.html.includes('#E4A73C') && rs.html.includes('icon-192.png')
  && /href="https:\/\/ciclodariqueza\.app\.br\/"[^>]*>Abrir o Ciclo da Riqueza/.test(rs.html), 'visual do app no e-mail: fundo carvão, dourado, logo e botão para abrir o app');
ok(rs && rs.html.includes('Para onde foi o dinheiro no mês') && !/planilha/i.test(rs.html + rs.text), 'o e-mail não fala mais em planilha');
const s2 = await rodar(1, 'resumo');
ok(s2.enviados.length === 0, 'o resumo não sai duas vezes no mesmo dia');
const s3 = await rodar(2, 'resumo');
ok(s3.enviados.length === 0 && s3.msg === 'avisos por e-mail desligados neste espaço', 'espaço com avisos desligados: ' + s3.msg);

// ---------------------------------------------------------------- a função
const idx = readFileSync(path.join(raiz, 'supabase', 'functions', 'pluggy', 'index.ts'), 'utf8');
ok(idx.includes("import '../_shared/calculos.js'") && /corpo\.acao === 'resumo'[\s\S]*if \(!agendado\)/.test(idx), 'a função usa a cópia de calculos.js e só o agendamento pede o resumo');
const ag = sql('pluggy-agenda.sql');
ok(/'resumo-semanal', '0 11 \* \* 1'/.test(ag) && ag.includes('"acao": "resumo"'), 'agendamento do resumo: segunda às 8h de Brasília (11h UTC)');

console.log(falhas ? `avisos: ${falhas} falha(s)` : 'avisos: tudo certo');
process.exit(falhas ? 1 : 0);
