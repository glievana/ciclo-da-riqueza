// Sincronização com os bancos (supabase/functions/pluggy/sync.js), com uma Pluggy simulada e um
// Postgres local com supabase/dados.sql. Casal fictício (Ana e Bruno), hoje = 10/12/2026.
// Cada caso vem de uma regra do Apps Script da planilha do casal (PluggySync.gs):
//   cartões: fatura pelo vencimento (confirmada) ou pelo fechamento (pendente); parcela do Inter pela
//   data da compra; fatura fechada ainda não vencida; parcelas futuras viram compra; manuais trocados
//   só quando todos aparecem no banco; pendente que virou confirmada com outro id; nada em dobro.
//   conta corrente: Pix, conta fixa, transferência do casal e aplicação ignoradas, data inicial.
//   salário: substitui a receita prevista; receitas previstas do mês e do próximo.
// Roda duas vezes: a segunda não pode mudar nada.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { fileURLToPath, pathToFileURL } from 'url';
import path from 'path';
import { clienteLocal } from './fixtures/sb-local.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url)), raiz = path.resolve(aqui, '..');
const S = await import(pathToFileURL(path.join(raiz, 'supabase', 'functions', 'pluggy', 'sync.js')).href);
const calc = createRequire(import.meta.url)(path.join(raiz, 'calculos.js'));
const AGORA = new Date('2026-12-10T13:00:00Z');   // 10h em São Paulo
let falhas = 0;
const ok = (cond, msg, det) => { console.log((cond ? '  ok   ' : '  FALHA ') + msg + (cond || det == null ? '' : '\n         ' + det)); if (!cond) falhas++; };

// ---------------------------------------------------------------- regras soltas
console.log('regras de data e categoria');
ok(S.faturaMes('2026-12-10', 25, 5) === '2027-01', 'cartão que fecha 25 e vence 5: compra de 10/12 cai na fatura de janeiro');
ok(S.faturaMes('2026-12-02', 3, 10) === '2026-12', 'cartão que fecha 3 e vence 10: compra antes do fechamento cai no mês');
ok(S.faturaMes('2026-12-03', 3, 10) === '2027-01', '… e no dia do fechamento já vai para o mês seguinte');
ok(S.hojeSP(new Date('2026-12-11T02:30:00Z')) === '2026-12-10', 'hoje é o dia de São Paulo (23h30 de 10/12 ainda é 10/12)');
ok(S.categorizar('SUPERMERCADO BOM PRECO', '', []) === 'Mercado', 'loja conhecida vira categoria');
ok(S.categorizar('LOJA DO ZE', 'Groceries', []) === 'Mercado', 'sem palavra conhecida, usa a categoria da Pluggy');
ok(S.categorizar('PADARIA DO BAIRRO', '', [{ acao: 'categoria', padrao: 'DO BAIRRO', categoria: 'Mercado' }]) === 'Mercado', 'regra do espaço vale antes das gerais');
ok(S.categorizar('XPTO', '', []) === 'Outros', 'desconhecido fica em Outros');

// ---------------------------------------------------------------- banco local
const sql = f => readFileSync(path.join(raiz, 'supabase', f), 'utf8');
const db = new PGlite();
await db.exec(`
  create role anon; create role authenticated;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  grant usage on schema auth to authenticated, anon; grant execute on function auth.uid() to authenticated, anon;
  grant usage on schema public to authenticated, anon;
`);
await db.exec(sql('contas.sql'));
// o papel do servidor como no Supabase: ignora o RLS, mas só usa as tabelas que dados.sql libera
await db.exec('create role service_role bypassrls');
await db.exec(sql('dados.sql'));
const UID = '00000000-0000-0000-0000-0000000000a1';
await db.exec(`insert into auth.users values ('${UID}', 'ana@ficticio');
  insert into espacos(api_url, chave) values ('ficticio', 'k'), ('outro', 'k2');
  insert into membros values (1, '${UID}', 'titular', 'Ana');
  insert into config(espaco_id, pessoas, meta, mes_inicial, pronto) values (1, '[{"nome":"Ana"},{"nome":"Bruno"}]', 0.1, '2026-11', true);
  insert into cartoes(espaco_id, nome, dia_fechamento, dia_vencimento, ordem) values (1, 'Cartão Laranja', 25, 5, 0), (1, 'Cartão Roxo', 3, 10, 1);
  insert into categorias(espaco_id, nome, tipo, ciclo_padrao) values
    (1, 'Mercado', 'Despesa', 'Padrão de vida'), (1, 'Restaurante/Delivery', 'Despesa', 'Eu mereço'), (1, 'Transporte', 'Despesa', 'Padrão de vida'),
    (1, 'Farmácia/Saúde', 'Despesa', 'Padrão de vida'), (1, 'Casa/Utilidades', 'Despesa', 'Padrão de vida'), (1, 'Moradia', 'Despesa', 'Padrão de vida'),
    (1, 'Outros', 'Despesa', 'A classificar'), (1, 'Salário (ele)', 'Receita', 'Receita'), (1, 'Salário (ela)', 'Receita', 'Receita');
  insert into pluggy_itens(espaco_id, banco, item_id, forma, controlar_desde, importar_desde, responsavel, pessoa) values
    (1, 'Laranja', 'item-lar', 'Cartão Laranja', '2026-11', '2026-11-20', 'Ela', null),
    (1, 'Roxo', 'item-rox', 'Cartão Roxo', '2026-11', '2026-11-20', 'Ela', null),
    (1, 'Banco do Bruno', 'item-bru', 'Pix/Conta', '2026-11', '2026-11-20', 'Ele', 'Bruno'),
    (1, 'Banco fora do ar', 'item-erro', 'Pix/Conta', '2026-11', '2026-11-20', 'Ela', null);
  insert into pluggy_regras(espaco_id, acao, padrao, categoria, descricao, forma, ordem) values
    (1, 'ignorar', 'ANA EXEMPLO', null, null, null, 0),
    (1, 'fixa', 'CONDOMINIO RESIDENCIAL', 'Moradia', 'Condomínio', 'Boleto', 1);
  insert into receitas_fixas(espaco_id, pessoa, descricao, categoria, dia, valor, padrao) values
    (1, 'Bruno', 'Salário Bruno', 'Salário (ele)', 5, 4800, 'EMPRESA X'),
    (1, 'Ana', 'Salário Ana', 'Salário (ela)', 20, 3000, 'EMPRESA Y');
  insert into compras(id, espaco_id, descricao, forma, valor_parcela, parcelas, primeira_fatura, categoria, ciclo) values
    ('00000000-0000-0000-0000-00000000c0b1', 1, 'NOTEBOOK LOJA', 'Cartão Laranja', 300, 3, '2027-01', 'Casa/Utilidades', 'Padrão de vida');
  insert into lancamentos(espaco_id, data, descricao, categoria, tipo, forma, responsavel, valor, fatura, competencia, ciclo, origem, pluggy_id) values
    -- fatura de dezembro do Laranja lançada à mão (o Ifood com o ciclo escolhido pelo casal)
    (1, '2026-11-15', 'Mercado', 'Mercado', 'Despesa', 'Cartão Laranja', 'Casal', 120, '2026-12', '2026-12', 'Padrão de vida', 'manual', null),
    (1, '2026-11-19', 'Pizza', 'Restaurante/Delivery', 'Despesa', 'Cartão Laranja', 'Casal', 45.5, '2026-12', '2026-12', 'Padrão de vida', 'manual', null),
    -- já veio do banco antes e o casal classificou como Eu mereço (não pode voltar para o ciclo padrão)
    (1, '2026-11-17', 'CINEMA SHOPPING', 'Lazer', 'Despesa', 'Cartão Laranja', 'Casal', 60, '2026-12', '2026-12', 'Eu mereço', 'banco', 'lar-cine'),
    -- fatura de dezembro do Roxo: um manual que o banco ainda não mostra (fica como está)
    (1, '2026-11-25', 'Presente', 'Outros', 'Despesa', 'Cartão Roxo', 'Casal', 99, '2026-12', '2026-12', 'Eu mereço', 'manual', null),
    -- já importados antes: uma pendente que vai voltar com outro id e uma que continua igual
    (1, '2026-12-05', 'FARMACIA SAO JOAO', 'Farmácia/Saúde', 'Despesa', 'Cartão Roxo', 'Casal', 80, '2027-01', '2027-01', 'Padrão de vida', 'banco', 'rox-p1'),
    (1, '2026-12-04', 'POSTO SHELL', 'Combustível', 'Despesa', 'Cartão Roxo', 'Casal', 200, '2027-01', '2027-01', 'Padrão de vida', 'banco', 'rox-2'),
    -- salário do Bruno previsto para dezembro
    (1, '2026-12-05', 'Salário Bruno (previsto)', 'Salário (ele)', 'Receita', 'Pix/Conta', 'Ele', 4800, null, '2026-12', 'Receita', 'previsto', null),
    -- outro espaço: não pode ser tocado
    (2, '2026-12-01', 'Aluguel da Carla', 'Moradia', 'Despesa', 'Pix/Conta', 'Ela', 1500, null, '2026-12', 'Padrão de vida', 'manual', null);
`);

// ---------------------------------------------------------------- Pluggy simulada
const tx = (id, date, description, amount, extra) => Object.assign({ id, date: date + 'T00:00:00.000Z', description, amount, status: 'PENDING', type: amount < 0 ? 'DEBIT' : 'CREDIT' }, extra || {});
const cc = (k, n, purchaseDate, billId) => ({ creditCardMetadata: Object.assign({ installmentNumber: k, totalInstallments: n, purchaseDate: purchaseDate + 'T00:00:00.000Z' }, billId ? { billId } : {}) });
const POSTED = billId => ({ status: 'POSTED', creditCardMetadata: { billId } });
const P = {
  itens: {
    'item-lar': { status: 'UPDATED', executionStatus: 'SUCCESS', lastUpdatedAt: '2026-12-10T09:00:00.000Z', nextAutoSyncAt: '2026-12-11T09:00:00.000Z' },
    'item-rox': { status: 'LOGIN_ERROR', executionStatus: 'INVALID_CREDENTIALS', lastUpdatedAt: '2026-12-01T09:00:00.000Z' },
    'item-bru': { status: 'UPDATED', executionStatus: 'SUCCESS', lastUpdatedAt: '2026-12-10T08:00:00.000Z' },
  },
  contas: {
    'item-lar': [{ id: 'conta-lar', type: 'CREDIT', name: 'Laranja' }],
    'item-rox': [{ id: 'conta-rox', type: 'CREDIT', name: 'Roxo' }],
    'item-bru': [{ id: 'conta-bru', type: 'BANK', name: 'Conta do Bruno' }, { id: 'cartao-bru', type: 'CREDIT', name: 'Cartão do banco do Bruno' }],
  },
  bills: { 'conta-lar': [{ id: 'fat-dez', dueDate: '2026-12-05T00:00:00' }, { id: 'fat-velha', dueDate: '2026-10-05T00:00:00' }] },
  transacoes: {
    'conta-lar': [
      tx('lar-1', '2026-11-15', 'SUPERMERCADO BOM PRECO', 120, POSTED('fat-dez')),
      tx('lar-2', '2026-11-18', 'IFOOD *PIZZARIA', 45.5, POSTED('fat-dez')),
      tx('lar-cine', '2026-11-17', 'CINEMA SHOPPING', 60, POSTED('fat-dez')),
      tx('lar-3', '2026-12-08', 'UBER *TRIP', 30),
      tx('lar-pg', '2026-12-05', 'PAGAMENTO RECEBIDO', -500),
      // compra em 3x no estilo do Inter: todas as parcelas com a data da compra
      tx('lar-m1', '2026-11-28', 'LOJA DE MOVEIS', 200, cc(1, 3, '2026-11-28')),
      tx('lar-m2', '2026-11-28', 'LOJA DE MOVEIS', 200, cc(2, 3, '2026-11-28')),
      tx('lar-m3', '2026-11-28', 'LOJA DE MOVEIS', 200, cc(3, 3, '2026-11-28')),
      // compra em 4x (caso real de 12/12): a 1/4 confirmada na fatura de dezembro; as futuras chegam com a data do
      // vencimento da fatura delas, que pela regra do fechamento cairia um mês adiante
      tx('lar-a1', '2026-11-20', 'ACADEMIA PASSE', 90, Object.assign(cc(1, 4, '2026-11-20', 'fat-dez'), { status: 'POSTED' })),
      tx('lar-a2', '2027-01-05', 'ACADEMIA PASSE', 90, cc(2, 4, '2026-11-20')),
      tx('lar-a3', '2027-02-05', 'ACADEMIA PASSE', 90, cc(3, 4, '2026-11-20')),
      tx('lar-a4', '2027-03-05', 'ACADEMIA PASSE', 90, cc(4, 4, '2026-11-20')),
      // parcela de uma compra que já está em compras (estilo Nubank: data da cobrança)
      tx('lar-nb', '2026-12-01', 'NOTEBOOK LOJA', 300, cc(4, 6, '2026-09-01')),
      // compra antiga, antes do período controlado
      tx('lar-velha', '2026-09-01', 'LOJA ANTIGA', 10, POSTED('fat-velha')),
    ],
    'conta-rox': [
      tx('rox-c1', '2026-12-06', 'FARMACIA SAO JOAO', 80),          // a rox-p1 confirmada, com outro id
      tx('rox-2', '2026-12-04', 'POSTO SHELL', 200),
      tx('rox-est', '2026-12-07', 'ESTORNO LOJA', -25),
      tx('rox-fech', '2026-11-30', 'DROGARIA', 15),                 // fatura de dezembro: fechou dia 3, vence hoje (ainda vale)
      tx('rox-venc', '2026-11-01', 'PADARIA', 12),                  // fatura de novembro, já vencida: vai para a aberta
    ],
    'conta-bru': [
      tx('bru-pix', '2026-12-02', 'PIX ENVIADO - JOAO DA SILVA', -150, { status: 'POSTED' }),
      tx('bru-ana', '2026-12-03', 'PIX ENVIADO - ANA EXEMPLO', -300, { status: 'POSTED' }),
      tx('bru-cond', '2026-12-04', 'PAGAMENTO DE BOLETO CONDOMINIO RESIDENCIAL', -420.5, { status: 'POSTED' }),
      tx('bru-cdb', '2026-12-04', 'APLICACAO CDB', -1000, { status: 'POSTED' }),
      tx('bru-antes', '2026-11-10', 'BOLETO ANTIGO', -50, { status: 'POSTED' }),
      tx('bru-sal', '2026-12-05', 'TED RECEBIDA EMPRESA X LTDA', 5000, { status: 'POSTED' }),
      tx('bru-pixin', '2026-12-06', 'PIX RECEBIDO FULANO', 200, { status: 'POSTED' }),
      tx('bru-pend', '2026-12-09', 'COMPRA DEBITO MERCADO', -33, { status: 'PENDING' }),
    ],
    'cartao-bru': [tx('bru-cartao', '2026-12-01', 'NAO PODE ENTRAR', 99)],
  },
};
const pedidos = [];
async function fetchFalso(url, op) {
  pedidos.push(url);
  const u = new URL(url), json = (o, s = 200) => ({ status: s, text: async () => JSON.stringify(o) });
  if (u.pathname === '/auth') { const b = JSON.parse(op.body); return b.clientId === 'id-teste' && b.clientSecret === 'segredo-teste' ? json({ apiKey: 'k1' }) : json({ erro: 1 }, 401); }
  if ((op.headers || {})['X-API-KEY'] !== 'k1') return json({ erro: 'sem chave' }, 403);
  const m = u.pathname.match(/^\/items\/(.+)$/);
  if (m) return P.itens[m[1]] ? json(Object.assign({ id: m[1] }, P.itens[m[1]])) : json({ message: 'fora do ar' }, 500);
  if (u.pathname === '/accounts') return json({ results: P.contas[u.searchParams.get('itemId')] || [] });
  if (u.pathname === '/bills') return json({ results: P.bills[u.searchParams.get('accountId')] || [] });
  if (u.pathname === '/v2/transactions') {   // duas páginas, para testar o "next"
    const todas = P.transacoes[u.searchParams.get('accountId')] || [], meio = Math.ceil(todas.length / 2);
    return u.searchParams.get('after') === 'pag2' ? json({ results: todas.slice(meio) }) : json({ results: todas.slice(0, meio), next: todas.length > 1 ? 'pag2' : null });
  }
  return json({ message: 'não existe' }, 404);
}

// ---------------------------------------------------------------- 1ª rodada
const srv = clienteLocal(db, 'servidor');
const pode = async (t, p) => (await db.query(`select has_table_privilege('service_role', 'public.${t}', '${p}') as v`)).rows[0].v;
ok(await pode('membros', 'select') && await pode('pluggy_itens', 'update') && await pode('lancamentos', 'delete') && await pode('compras', 'insert'),
  'o servidor tem permissão nas tabelas que a função usa');
ok(!(await pode('membros', 'insert')) && !(await pode('config', 'update')) && !(await pode('pluggy_itens', 'delete')), 'e só nelas (nada além do necessário)');
const cliente = S.clientePluggy('id-teste', 'segredo-teste', fetchFalso);
const r1 = await S.sincronizarEspaco({ db: srv, cliente, espacoId: 1, agora: AGORA });
const todas = async () => (await db.query(`select coalesce(json_agg(x order by data, descricao), '[]') as j from lancamentos x`)).rows[0].j;
const L = (await todas()).filter(l => l.espaco_id === 1);
const por = id => L.find(l => l.pluggy_id === id);
console.log('\ncartões');
ok(r1.ok, 'a rodada termina', JSON.stringify(r1));
ok(pedidos.filter(u => u.endsWith('/auth')).length === 1, 'pede a chave da Pluggy uma vez só');
ok(por('lar-1') && por('lar-1').competencia === '2026-12' && por('lar-1').fatura === '2026-12', 'compra confirmada vai para o mês do vencimento da fatura');
ok(!L.some(l => l.descricao === 'Mercado' || l.descricao === 'Pizza'), 'fatura com todos os manuais encontrados no banco: manuais trocados pelos do banco');
{ const cine = L.filter(l => l.pluggy_id === 'lar-cine');
  ok(cine.length === 1 && cine[0].ciclo === 'Eu mereço', 'trocar os manuais da fatura não apaga nem reclassifica o que já tinha vindo do banco (o Eu mereço do casal fica)', JSON.stringify(cine)); }
ok(por('lar-2') && por('lar-2').ciclo === 'Padrão de vida', '… e o ciclo escolhido pelo casal no manual passa para o do banco', por('lar-2') && por('lar-2').ciclo);
ok(por('lar-1') && por('lar-1').ciclo === 'Padrão de vida' && por('lar-1').categoria === 'Mercado', 'categoria pela loja e ciclo padrão da categoria');
ok(por('lar-3') && por('lar-3').competencia === '2027-01' && por('lar-3').origem === 'banco' && por('lar-3').responsavel === 'Casal', 'compra pendente vai para a fatura aberta, origem banco, Responsável Casal');
ok(!por('lar-pg'), 'pagamento da fatura não entra');
ok(por('lar-m1') && por('lar-m1').competencia === '2027-01' && por('lar-m1').parcela_num === 1 && por('lar-m1').parcela_total === 3, 'parcela 1/3 entra na fatura aberta');
ok(!por('lar-m2') && !por('lar-m3'), 'parcelas 2/3 e 3/3 (faturas futuras) não viram lançamento');
const comp = (await db.query(`select coalesce(json_agg(x), '[]') as j from compras x where espaco_id = 1`)).rows[0].j;
const moveis = comp.find(c => c.descricao === 'LOJA DE MOVEIS');
ok(moveis && moveis.parcelas === 2 && moveis.primeira_fatura === '2027-02' && +moveis.valor_parcela === 200, '… viram uma compra de 2 parcelas a partir de fevereiro (previsão)', JSON.stringify(moveis));
const acad = comp.find(c => c.descricao === 'ACADEMIA PASSE');
ok(por('lar-a1') && por('lar-a1').competencia === '2026-12' && por('lar-a2') && por('lar-a2').competencia === '2027-01',
  'compra em 4x com a 1/4 confirmada em dezembro: a 2/4 vai para a fatura aberta (janeiro), em sequência', JSON.stringify([por('lar-a1'), por('lar-a2')].map(l => l && l.competencia)));
ok(acad && acad.parcelas === 2 && acad.primeira_fatura === '2027-02', '… e as 3/4 e 4/4 viram previsão de fevereiro e março, sem pular mês', JSON.stringify(acad));
ok(por('lar-nb') && por('lar-nb').compra_id === '00000000-0000-0000-0000-00000000c0b1', 'parcela de compra que já existe fica ligada a ela (não conta em dobro)');
ok(!por('lar-velha'), 'compra antes do período controlado não entra');
ok(!por('rox-p1') && por('rox-c1'), 'pendente que voltou confirmada com outro id: a antiga sai, a nova entra');
ok(L.filter(l => l.pluggy_id === 'rox-2').length === 1, 'o que já foi importado não entra de novo');
ok(por('rox-est') && por('rox-est').tipo === 'Estorno' && +por('rox-est').valor === 25, 'valor negativo vira Estorno, com valor positivo');
const relRox = (r1.relatorio || []).find(x => x.cartao === 'Cartão Roxo' && x.fatura === '2026-12');
ok(relRox && relRox.itens === 1, 'fatura fechada que vence hoje continua valendo (a compra de 30/11 fica em dezembro)', JSON.stringify(relRox));
ok(relRox && /^Mantida manual/.test(relRox.acao) && !por('rox-fech'), '… e como dezembro tem um manual que o banco ainda não mostra, nada do banco entra nessa fatura', relRox && relRox.acao);
ok(por('rox-venc') && por('rox-venc').competencia === '2027-01', 'fatura já vencida: a compra pendente vai para a fatura aberta');
ok(L.some(l => l.descricao === 'Presente'), 'manual que o banco ainda não mostra fica (fatura mantida manual)');
ok(!por('bru-cartao'), 'cartão de uma conexão de conta corrente não é importado');

console.log('\nconta corrente');
ok(por('bru-pix') && por('bru-pix').descricao === 'Pix - JOAO DA SILVA' && por('bru-pix').forma === 'Pix/Conta' && por('bru-pix').responsavel === 'Ele' && por('bru-pix').competencia === '2026-12', 'Pix enviado: descrição limpa, forma Pix/Conta, Responsável do dono da conta');
ok(!por('bru-ana'), 'transferência para a pessoa do casal (regra do espaço) é ignorada');
ok(por('bru-cond') && por('bru-cond').descricao === 'Condomínio' && por('bru-cond').categoria === 'Moradia' && por('bru-cond').forma === 'Boleto', 'conta fixa conhecida: descrição, categoria e forma da regra');
ok(!por('bru-cdb'), 'aplicação não é despesa');
ok(!por('bru-antes'), 'antes da data inicial não entra');
ok(!por('bru-pend'), 'só o que já foi confirmado pelo banco');
ok(!por('bru-pixin'), 'crédito que não é salário conhecido não entra');

console.log('\nsalários');
const salB = L.filter(l => l.tipo === 'Receita' && /Salário Bruno/.test(l.descricao));
ok(por('bru-sal') && por('bru-sal').descricao === 'Salário Bruno' && +por('bru-sal').valor === 5000 && por('bru-sal').origem === 'banco', 'o salário do banco substitui a previsão, com o valor real');
ok(salB.filter(l => l.competencia === '2026-12').length === 1, '… sem criar outra receita em dezembro');
ok(salB.some(l => l.competencia === '2027-01' && l.origem === 'previsto' && l.descricao === 'Salário Bruno (previsto)' && l.data === '2027-01-05'), 'previsão de janeiro criada');
const salA = L.filter(l => /Salário Ana/.test(l.descricao));
ok(salA.length === 2 && salA.every(l => l.origem === 'previsto' && l.responsavel === 'Ela'), 'Ana (sem conta conectada): previsões de dezembro e janeiro', JSON.stringify(salA.map(l => l.competencia)));

console.log('\nsaúde das conexões');
const itens = (await db.query(`select coalesce(json_agg(x order by item_id), '[]') as j from pluggy_itens x`)).rows[0].j;
const it = id => itens.find(i => i.item_id === id);
ok(it('item-lar').status === 'UPDATED' && it('item-lar').detalhe === 'SUCCESS' && it('item-lar').lido_em, 'conexão em dia: status e última leitura do banco');
ok(it('item-rox').status === 'LOGIN_ERROR', 'senha recusada aparece no status');
ok(/^ERRO/.test(it('item-erro').mensagem || '') && por('lar-1'), 'um banco fora do ar não impede os outros', it('item-erro').mensagem);
ok(/^OK/.test(it('item-lar').mensagem || '') && it('item-lar').ultima_sync, 'mensagem e hora da sincronização', it('item-lar').mensagem);

console.log('\nsegunda rodada');
const antes = JSON.stringify((await todas()).map(l => [l.id, l.valor, l.competencia, l.ciclo, l.data]));
const nComp = comp.length;
const r2 = await S.sincronizarEspaco({ db: srv, cliente, espacoId: 1, agora: AGORA });
const depois = JSON.stringify((await todas()).map(l => [l.id, l.valor, l.competencia, l.ciclo, l.data]));
ok(antes === depois, 'nada muda nos lançamentos', JSON.stringify(r2.resumo));
ok((await db.query('select count(*)::int n from compras')).rows[0].n === nComp, 'nenhuma compra nova');
ok((await todas()).some(l => l.espaco_id === 2 && l.descricao === 'Aluguel da Carla'), 'o outro espaço continua intacto');

console.log('\nteste sem gravar');
const r3 = await S.sincronizarEspaco({ db: srv, cliente, espacoId: 1, agora: new Date('2027-01-06T13:00:00Z'), aplicarMudancas: false });
ok(r3.msg === 'TESTE (nada gravado)' && r3.resumo.previstas > 0 && JSON.stringify((await todas()).map(l => [l.id, l.valor, l.competencia, l.ciclo, l.data])) === depois, 'mostra o que faria (previsões de fevereiro) sem gravar nada');

console.log('\no app lê o resultado');
const D = await calc.lerSupabase(clienteLocal(db, UID), { hoje: '2026-12-10T10:00' });
const jan = D.cartoes.meses.find(m => m.mes === '2027-01');
ok(jan != null, 'a tela de cartões tem janeiro');
const conx = D.saude.conexoes, lar = conx.find(c => c.banco === 'Laranja');
ok(lar && lar.leitura === '10/12/2026 06:00' && lar.detalhe === 'SUCCESS' && lar.status === 'UPDATED', 'saúde: leitura do banco no horário de São Paulo, como a tela espera', JSON.stringify(lar));
ok(/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2} +OK/.test(D.saude.ultimaSync), 'saúde: última sincronização com data e resultado', D.saude.ultimaSync);
ok(D.config.pluggy === true, 'o app sabe que há banco conectado');

console.log(falhas ? `pluggy: ${falhas} falha(s)` : 'pluggy: tudo certo');
process.exit(falhas ? 1 : 0);
