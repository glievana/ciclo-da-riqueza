// Cálculos: compara, mês a mês, os totais das duas fontes com o mesmo casal fictício.
//  - Planilha: o que as fórmulas da planilha modelo calcularam (fixtures/ficticio-planilha.json,
//    lido de uma cópia de teste da planilha com os dados de fixtures/ficticio.json).
//  - Supabase: os mesmos dados gravados num Postgres local com supabase/dados.sql, lidos de volta
//    como a pessoa logada (RLS ligado) e passados por calculos.js (montarDados).
// Falha com código 1 na primeira diferença de cada grupo (mostra o mês e o campo).
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';
import { fonteFicticia } from './fixtures/ficticio.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url)), raiz = path.resolve(aqui, '..');
const calc = createRequire(import.meta.url)(path.join(raiz, 'calculos.js'));
const plan = JSON.parse(readFileSync(path.join(aqui, 'fixtures', 'ficticio-planilha.json'), 'utf8'));
const HOJE = plan.hoje + 'T10:00';
let falhas = 0;
const ok = (cond, msg, det) => { console.log((cond ? '  ok   ' : '  FALHA ') + msg + (cond || !det ? '' : '\n         ' + det)); if (!cond) falhas++; };
const igual = (a, b) => (a == null || a === '' ? b == null || b === '' : typeof a === 'number' ? typeof b === 'number' && Math.abs(a - b) < 0.005 : a === b);
const brl = v => (typeof v === 'number' ? v.toFixed(2) : JSON.stringify(v));
// compara uma lista de meses; devolve as diferenças como "mês campo: planilha x app"
function diferencas(esperado, obtido, campos) {
  const out = [];
  esperado.forEach((e, i) => campos.forEach(c => { const o = obtido[i] ? obtido[i][c] : undefined; if (!igual(e[c], o)) out.push(`${e.mes} ${c}: planilha ${brl(e[c])} x app ${brl(o)}`); }));
  return out;
}
const relata = (msg, difs) => ok(!difs.length, msg, difs.slice(0, 6).join('\n         '));

// ---------------------------------------------------------------- fonte Supabase (Postgres local)
const sql = f => readFileSync(path.join(raiz, 'supabase', f), 'utf8');
const db = new PGlite();
const UID = '00000000-0000-0000-0000-0000000000c1';
await db.exec(`
  create role anon; create role authenticated;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  grant usage on schema auth to authenticated, anon; grant execute on function auth.uid() to authenticated, anon;
  grant usage on schema public to authenticated, anon;
`);
await db.exec(sql('contas.sql'));
await db.exec(sql('dados.sql'));
await db.exec(`insert into auth.users values ('${UID}', 'casal@ficticio'); insert into espacos(api_url, chave) values ('ficticio', 'k');
  insert into membros values (1, '${UID}', 'titular', 'Ana');`);

const F = fonteFicticia();
const ins = async (tabela, linhas, campos) => {
  for (const l of linhas) {
    const cs = campos.filter(c => l[c] !== undefined);
    await db.query(`insert into ${tabela}(espaco_id, ${cs.join(', ')}) values (1, ${cs.map((_, i) => '$' + (i + 1)).join(', ')})`, cs.map(c => (typeof l[c] === 'object' && l[c] !== null ? JSON.stringify(l[c]) : l[c])));
  }
};
await ins('config', [F.config], ['pessoas', 'meta', 'mes_inicial', 'pronto', 'investido_inicial', 'aporte_min', 'aporte_max', 'cdi', 'pct_cdi', 'ir']);
await ins('cartoes', F.cartoes, ['nome', 'titular', 'limite', 'dia_fechamento', 'dia_vencimento', 'ordem']);
await ins('compras', F.compras, ['id', 'descricao', 'forma', 'valor_parcela', 'parcelas', 'primeira_fatura', 'categoria', 'ciclo']);
await ins('previsao', F.previsao, ['categoria', 'mes', 'valor']);
await ins('lancamentos', F.lancamentos, ['data', 'descricao', 'categoria', 'tipo', 'forma', 'responsavel', 'valor', 'compra_id', 'parcela_num', 'parcela_total', 'fatura', 'competencia', 'ciclo', 'origem', 'linha_planilha']);
await ins('investimentos', F.investimentos, ['data', 'tipo', 'valor', 'onde']);
await ins('corridas', F.corridas, ['data', 'plataforma', 'horas', 'km', 'ganhos', 'gorjetas']);

// lê como a pessoa logada, em JSON (do mesmo jeito que a API do Supabase devolve: datas em texto, números em número)
async function lerComoUsuario() {
  await db.exec(`set role authenticated; set app.uid = '${UID}'`);
  try {
    const t = async nome => (await db.query(`select coalesce(json_agg(x), '[]') as j from ${nome} x`)).rows[0].j;
    const fonte = { config: (await t('config'))[0] || {} };
    for (const n of ['cartoes', 'compras', 'lancamentos', 'previsao', 'investimentos', 'corridas', 'categorias', 'contas_fixas', 'receitas_fixas', 'regras', 'pluggy_itens']) fonte[n] = await t(n);
    return fonte;
  } finally { await db.exec('reset role'); }
}
const doBanco = await lerComoUsuario();
const D = calc.montarDados(doBanco, { hoje: HOJE });

console.log('calculos');
ok(doBanco.lancamentos.length === F.lancamentos.length && typeof doBanco.lancamentos[0].valor === 'number', `Supabase devolve os ${F.lancamentos.length} lançamentos com valores em número`);
ok(JSON.stringify(D.meses) === JSON.stringify(calc.montarDados(F, { hoje: HOJE }).meses), 'mesmo resultado lendo do banco ou direto dos dados');
ok(JSON.stringify(D.ciclo.meses.map(m => m.mes)) === JSON.stringify(plan.meses), 'os 12 meses começam no mês inicial (jun/26 a mai/27)');

// competência e status de cada lançamento (Lançamentos!J e N)
const porLinha = Object.fromEntries(D.extrato.concat(D.receitas).map(x => [x.linha, x]));
const idPorLinha = Object.fromEntries(doBanco.lancamentos.map(l => [l.linha_planilha, l.id]));
relata('competência de cada lançamento igual à planilha (fatura do cartão, fechamento, mês informado)',
  plan.lancamentos.filter(e => (porLinha[idPorLinha[e.linha]] || {}).comp !== e.comp).map(e => `linha ${e.linha}: planilha ${e.comp} x app ${(porLinha[idPorLinha[e.linha]] || {}).comp}`));
relata('status Realizado / A realizar igual à planilha (data futura, mês futuro, previsão)',
  plan.lancamentos.filter(e => (porLinha[idPorLinha[e.linha]] || {}).status !== e.status).map(e => `linha ${e.linha}: planilha ${e.status} x app ${(porLinha[idPorLinha[e.linha]] || {}).status}`));

// Fora do ciclo: diferença de propósito em relação à planilha (10/12/2026). A planilha somava o "Fora do ciclo"
// nas despesas do Painel e nas categorias; o app não soma (a tela promete "não conta como receita nem despesa").
// A referência da planilha é ajustada só por esses lançamentos; todo o resto continua igual à planilha.
const foraFic = doBanco.lancamentos.filter(l => l.ciclo === 'Fora do ciclo' && l.tipo === 'Despesa');
ok(foraFic.length === 1 && foraFic[0].competencia === '2026-09' && +foraFic[0].valor === 1000, 'o casal fictício tem um lançamento Fora do ciclo (empréstimo de R$ 1.000 em setembro)');
foraFic.forEach(l => {
  const p = plan.painel.find(x => x.mes === l.competencia); p.desp -= +l.valor; p.sobra += +l.valor;
  const g = plan.gastos.find(x => x.mes === l.competencia); g[l.categoria] -= +l.valor;
});
const set = D.meses.find(x => x.mes === '2026-09');
ok(set.foraDesp === 1000 && set.foraRec === 0, 'Painel: o Fora do ciclo do mês aparece à parte (R$ 1.000 em setembro), fora das despesas e da sobra');
{
  const mini = calc.montarDados({ config: { pessoas: [{ nome: 'Ana' }], mes_inicial: '2026-12' },
    cartoes: [{ id: 1, nome: 'Cartão Laranja', limite: 5000, dia_fechamento: 25, dia_vencimento: 5, ordem: 0 }],
    lancamentos: [
      { id: 'a', data: '2026-12-02', descricao: 'Mercado', categoria: 'Mercado', tipo: 'Despesa', forma: 'Cartão Laranja', valor: 300, fatura: '2026-12', competencia: '2026-12', ciclo: 'Padrão de vida' },
      { id: 'b', data: '2026-12-03', descricao: 'Compra para a mãe (ela devolve)', categoria: 'Outros', tipo: 'Despesa', forma: 'Cartão Laranja', valor: 200, fatura: '2026-12', competencia: '2026-12', ciclo: 'Fora do ciclo' },
      { id: 'c', data: '2026-12-04', descricao: 'Mãe devolveu', categoria: 'Outras receitas', tipo: 'Receita', forma: 'Pix/Conta', valor: 200, competencia: '2026-12', ciclo: 'Fora do ciclo' },
      { id: 'd', data: '2026-12-05', descricao: 'Salário', categoria: 'Salário', tipo: 'Receita', forma: 'Pix/Conta', valor: 3000, competencia: '2026-12', ciclo: 'Receita' },
    ] }, { hoje: '2026-12-20T10:00' });
  const mm = mini.meses.find(x => x.mes === '2026-12'), cc = mini.cartoes.meses.find(x => x.mes === '2026-12'), cy = mini.ciclo.meses.find(x => x.mes === '2026-12');
  ok(mm.desp === 300 && mm.rec === 3000 && mm.foraDesp === 200 && mm.foraRec === 200 && cc.total === 500 && cy.receita === 3000 && !(mini.gastos['2026-12'] || {}).Outros,
    'compra Fora do ciclo no cartão: fica na fatura (R$ 500), mas não entra nas despesas, nas categorias, nem a devolução na receita (Painel e Ciclo)',
    `desp ${mm.desp} rec ${mm.rec} fora ${mm.foraDesp}/${mm.foraRec} fatura ${cc.total} ciclo ${cy.receita}`);
}

// Painel: visão dos 12 meses
relata('Painel: receitas, despesas, aportes e sobra de cada mês', diferencas(plan.painel, D.meses, ['rec', 'desp', 'aporte', 'sobra']));
relata('Painel: receitas, despesas e sobra previstas de cada mês', diferencas(plan.painel, D.meses, ['recPrev', 'despPrev', 'sobraPrev']));

// Ciclo: cada linha da aba, mês a mês
const C = plan.ciclo, cm = D.ciclo.meses;
const doCiclo = (campo, map = v => v) => plan.meses.map((m, i) => ({ mes: m, [campo]: map(C[campo][i]) }));
const linhas = [['receita', 'receita (lançada + a receber, senão prevista, + Uber/99)'], ['receitaPrevista', 'receita prevista'], ['base', 'base da receita'],
  ['padrao', 'padrão de vida'], ['resultado', 'resultado'], ['investimento', 'investimento (lançado + aba Investimentos)'], ['alavancagem', 'alavancagem'],
  ['euMereco', 'eu mereço'], ['aClassificar', 'a classificar'], ['saldoLivre', 'saldo livre']];
linhas.forEach(([c, nome]) => relata('Ciclo: ' + nome, diferencas(doCiclo(c), cm, [c])));
relata('Ciclo: receita Uber/99', diferencas(doCiclo('uber').slice(0, 7), cm, ['uber']));
relata('Ciclo: % da receita (custo, resultado, investido, eu mereço, a classificar, livre)',
  ['pCusto', 'pResultado', 'pInvestido', 'pEuMereco', 'pClassificar', 'pLivre'].flatMap(c => diferencas(doCiclo(c), cm, [c])));
relata('Ciclo: bateu a meta, sequência e custo de vida vs mês anterior', ['bateu', 'sequencia', 'deltaCusto'].flatMap(c => diferencas(doCiclo(c), cm, [c])));
relata('Ciclo: alerta "Eu mereço acima do investimento"', diferencas(doCiclo('alerta', v => (v === 'OK' ? '' : v)), cm, ['alerta']));
relata('Ciclo: a receber, a pagar, parcelas previstas e total comprometido', ['aReceber', 'aPagar', 'parcelas', 'comprometido'].flatMap(c => diferencas(doCiclo(c), cm, [c])));
const ac = D.ciclo.acumulado, acPlan = Object.fromEntries(['receita', 'padrao', 'resultado', 'investimento', 'alavancagem', 'euMereco', 'aClassificar', 'saldoLivre', 'pCusto', 'pInvestido', 'pLivre'].map(c => [c, C[c][12]]));
relata('Ciclo: acumulado do ano', Object.keys(acPlan).filter(c => !igual(acPlan[c], ac[c])).map(c => `${c}: planilha ${brl(acPlan[c])} x app ${brl(ac[c])}`));

// Cartões: fatura mês a mês
relata('Cartões: lançado, parcelas previstas e fatura de cada cartão', diferencas(plan.cartoes, D.cartoes.meses, ['interLanc', 'interPrev', 'inter', 'nuLanc', 'nuPrev', 'nubank', 'total']));

// despesa realizada por categoria (Painel, "Despesas por categoria no mês")
const catsG = Object.keys(plan.gastos[0]).filter(c => c !== 'mes');   // categoria sem despesa no mês = 0
const gastosApp = plan.meses.map(m => Object.assign({ mes: m }, Object.fromEntries(catsG.map(c => [c, (D.gastos[m] || {})[c] || 0]))));
relata('Despesa por categoria em cada mês', diferencas(plan.gastos, gastosApp, catsG));

// investimentos
ok(igual(plan.investimentos.investidoHoje, D.invest.investidoHoje) && igual(plan.investimentos.aportadoLiquido, D.invest.aportadoLiquido),
  'Investimentos: aportado líquido e investido hoje', `planilha ${plan.investimentos.investidoHoje} x app ${D.invest.investidoHoje}`);

// o que a planilha não calcula, mas as telas precisam
ok(D.parcelas.length === 2 && D.parcelas.find(p => p.desc === 'Celular').restantes === 5 && D.livresEm === '2027-06', 'parcelas a realizar saem da compra (Celular: faltam 5) e "livres em" jun/27');
ok(D.fila.total === 1 && D.fila.itens[0].desc === 'PIX ENVIADO J SILVA', 'fila de classificação com o lançamento sem ciclo');
ok(D._parcOk === true, 'o remendo ajustarParcelas() não roda sobre os dados do Supabase');

// fatura em parte lançada (regra da planilha do casal, Cartões!E11 lida em 11/12/2026):
// fatura = lançado − parcelas lançadas + o maior entre parcelas lançadas e parcelas previstas.
// Caso real de 11/12 (fatura de jan/27 do Inter): uma compra à vista lançada antes de a fatura fechar
// somava por cima das parcelas na planilha e sumia no app (a regra antiga era "o maior entre lançado e previsto").
{
  const base = { config: { meta: 0.1, mes_inicial: '2026-12' }, cartoes: [{ nome: 'Cartão X', dia_fechamento: 1, dia_vencimento: 10, ordem: 0 }],
    compras: [{ id: 'c1', descricao: 'TV', forma: 'Cartão X', valor_parcela: 300, parcelas: 3, primeira_fatura: '2027-01' }] };
  const mercado = { id: 'a', data: '2026-12-05', descricao: 'Mercado', categoria: 'Mercado', tipo: 'Despesa', forma: 'Cartão X', valor: 100, fatura: '2027-01', ciclo: 'Padrão de vida' };
  const tv = { id: 'b', data: '2026-12-02', descricao: 'TV 1/3', categoria: 'Eletrônicos', tipo: 'Despesa', forma: 'Cartão X', valor: 300, fatura: '2027-01', ciclo: 'Eu mereço', parcela_num: 1, parcela_total: 3 };
  const jan = ls => { const X = calc.montarDados(Object.assign({ lancamentos: ls }, base), { hoje: HOJE }); return { j: X.cartoes.meses.find(m => m.mes === '2027-01'), c: X.ciclo.meses.find(m => m.mes === '2027-01') }; };
  let { j, c } = jan([mercado]);
  ok(j.inter === 400 && j.interLanc === 100 && c.parcelas === 300 && c.aPagar === 100 && c.comprometido === 400,
    'fatura em parte lançada: a compra à vista (R$ 100) soma por cima da parcela prevista (R$ 300)', JSON.stringify({ fatura: j.inter, parcelas: c.parcelas, aPagar: c.aPagar }));
  ({ j, c } = jan([mercado, tv]));
  ok(j.inter === 400 && c.parcelas === 0 && c.comprometido === 400, 'parcela lançada sem ligação com a compra não conta duas vezes (R$ 400, não R$ 700)', JSON.stringify({ fatura: j.inter, parcelas: c.parcelas }));
  ({ j, c } = jan([mercado, Object.assign({}, tv, { compra_id: 'c1' })]));
  ok(j.inter === 400 && c.parcelas === 0, 'parcela ligada à compra: a mesma fatura de R$ 400', JSON.stringify({ fatura: j.inter, parcelas: c.parcelas }));
}

// contas fixas: a prevista some quando a conta real é lançada, reconhecida pelo vínculo ou pelo nome
// (como o Apps Script do casal: "Conta de luz" ↔ "Conta de luz (Cia Luz)"), e cada lançamento paga uma conta só.
{
  const L = (id, data, descricao, valor, extra) => Object.assign({ id, data, descricao, categoria: 'Moradia', tipo: 'Despesa', forma: 'Boleto', valor, ciclo: 'Padrão de vida' }, extra || {});
  const F = { config: { meta: 0.1, mes_inicial: '2026-12' }, cartoes: [],
    contas_fixas: [{ id: 1, nome: 'Condomínio', categoria: 'Moradia', dia: 9, valor: 520, ordem: 0 }, { id: 2, nome: 'Consórcio do carro', categoria: 'Carro', dia: 16, valor: 700, ordem: 1 },
      { id: 3, nome: 'Conta de luz', categoria: 'Contas da casa', dia: 30, valor: 210, ordem: 2 }, { id: 4, nome: 'Financiamento da casa', categoria: 'Moradia', dia: 16, valor: 900, ordem: 3 },
      { id: 5, nome: 'Internet', categoria: 'Contas da casa', dia: 5, valor: 120, ordem: 4 }],
    lancamentos: [L('a', '2026-12-09', 'Condomínio (Ed. Sol)', 523.4), L('b', '2026-12-08', 'Consorcio Alfa (carro)', 699.1), L('c', '2026-12-20', 'Conta de luz (Cia Luz)', 180.2),
      L('d', '2026-12-07', 'Parcela do financiamento da casa', 900, { conta_fixa_id: 4 }), L('e', '2026-12-03', 'Mercado do bairro', 80), L('f', '2026-12-04', 'Condomínio extra', 50, { tipo: 'Receita' })] };
  const fx = calc.montarDados(F, { hoje: HOJE }).fixas['2026-12'], por = n => fx.find(f => f.nome === n);
  ok(por('Condomínio').pago === 523.4 && por('Condomínio').linhas.join() === 'a', 'conta fixa paga pelo nome (Condomínio ↔ "Condomínio (Ed. Sol)"); receita com o mesmo nome não paga a conta', JSON.stringify(por('Condomínio')));
  ok(por('Consórcio do carro').pago === 699.1, 'nome com outras palavras no meio e sem acento ("Consorcio Alfa (carro)")', JSON.stringify(por('Consórcio do carro')));
  ok(por('Conta de luz').pago === 0 && por('Conta de luz').linhas.join() === 'c', 'conta agendada (data futura): ainda a pagar, mas a linha já tira a prevista do comprometido', JSON.stringify(por('Conta de luz')));
  ok(por('Financiamento da casa').pago === 900, 'conta ligada pelo vínculo (conta_fixa_id)', JSON.stringify(por('Financiamento da casa')));
  ok(por('Internet').pago === 0 && !por('Internet').linhas.length, 'conta sem lançamento continua prevista');
  const dup = calc.pagasPorFixa([L('x', '2026-12-09', 'Condomínio do prédio', 520)], [{ id: 1, nome: 'Condomínio' }, { id: 9, nome: 'Condomínio do prédio' }]);
  ok(dup[0].length + dup[1].length === 1, 'um lançamento paga uma conta só, mesmo combinando com duas');
}

if (falhas) { console.log(`calculos: ${falhas} falha(s)`); process.exit(1); }
console.log('calculos: tudo certo');
