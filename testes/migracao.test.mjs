// Cópia da planilha para o Supabase (etapa 3): o casal fictício é escrito do jeito que o Google Sheets
// mostra as abas ("R$ 1.234,56", "19/09/2026", "nov./2026"), convertido por migracao/planilha.mjs,
// gravado num Postgres local pelo SQL de migracao/gerar-sql.mjs e lido de volta como a pessoa logada.
// Os números do app têm de sair iguais aos dos dados originais, mês a mês. Também confere a trava
// que impede copiar duas vezes e o espaço errado.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';
import { fonteFicticia } from './fixtures/ficticio.mjs';
import { clienteLocal } from './fixtures/sb-local.mjs';
import { planilhaParaTabelas, dinheiro, mes, data } from '../migracao/planilha.mjs';
import { gerarSql } from '../migracao/gerar-sql.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url)), raiz = path.resolve(aqui, '..');
const calc = createRequire(import.meta.url)(path.join(raiz, 'calculos.js'));
const HOJE = '2026-12-09T10:00';
let falhas = 0;
const ok = (cond, msg, det) => { console.log((cond ? '  ok   ' : '  FALHA ') + msg + (cond || det == null ? '' : '\n         ' + det)); if (!cond) falhas++; };
console.log('migracao');

// ---- formatos do Google Sheets
ok(dinheiro('R$ 1.234,56') === 1234.56 && dinheiro('-R$ 25,53') === -25.53 && dinheiro('–') === null && dinheiro('R$ 4.000') === 4000, 'lê valores em reais (com espaço especial, negativo, traço, sem centavos)');
ok(mes('nov./2026') === '2026-11' && mes('dez./2026') === '2026-12' && mes('01/11/2026') === '2026-11' && data('19/09/2026') === '2026-09-19', 'lê datas e meses ("nov./2026", "19/09/2026")');

// ---- o casal fictício escrito como as abas da planilha
const F = fonteFicticia();
const brl = v => 'R$ ' + v.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const br = iso => iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
const NOMES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'], mesBr = k => NOMES[+k.slice(5, 7) - 1] + './' + k.slice(0, 4);
const comp = F.lancamentos.map(l => Object.assign({ comp: l.competencia }, l));
const lancamentos = F.lancamentos.map((l, i) => [br(l.data), l.descricao, l.categoria, l.tipo, l.forma, l.responsavel, brl(l.valor), l.parcela_num ? `${l.parcela_num}/${l.parcela_total}` : '',
  l.fatura ? mesBr(l.fatura) : '', mesBr(l.competencia), '', l.origem === 'previsto' ? 'PREV-' + (i + 1) : i === 0 ? '6f1c2a9e-0b4d-4e7a-9c3f-2d8e5a1b7c40' : '', l.tipo === 'Receita' ? '' : l.ciclo, '', calc.cicloUsado(l)]);
const parcelamentos = F.compras.map(c => ({ c, ab: calc.parcelasAbertas(c, comp) })).filter(x => x.ab.length).map(({ c, ab }) => [c.descricao, c.forma, brl(c.valor_parcela), String(ab.length), mesBr(ab[0]), mesBr(ab[ab.length - 1])]);
const meses = Array.from({ length: 12 }, (_, i) => calc.somaMes(F.config.mes_inicial, i));
const cats = [...new Set(F.previsao.map(p => p.categoria))];
const previsao = [['Categoria', 'Base mensal (R$)', ...meses.map(mesBr)], ['RECEITAS PREVISTAS'], ...cats.map(cat => {
  const base = (F.previsao.find(p => p.categoria === cat && p.mes === 'base') || {}).valor;
  const nome = cat === 'Uber/99' ? 'Uber/99 (só se planejarem rodar)' : /^Salário/.test(cat) ? cat + ' — líquido' : cat;
  return [nome, base != null ? brl(base) : '', ...meses.map(m => { const o = F.previsao.find(p => p.categoria === cat && p.mes === m); return o ? brl(o.valor) : base != null ? brl(base) : ''; })];
}), ['Total de receitas', '', 'R$ 1,00']];
const listas = [['Categorias de despesa', 'Categorias de receita', ...Array(10).fill(''), 'Categoria', 'Ciclo padrão'],
  ...Object.entries(calc.CICLO_PADRAO).map(([c, ci], i) => [i < 1 ? 'Mercado' : '', ['Salário (ele)', 'Salário (ela)', '13º/Férias', 'Outras receitas'][i] || '', ...Array(10).fill(''), c, ci])];
const abas = { lancamentos, parcelamentos, previsao, listas, cartoes: F.cartoes.map(c => [c.nome, c.titular, brl(c.limite), String(c.dia_fechamento), String(c.dia_vencimento)]),
  inicio: { mesInicial: F.config.mes_inicial }, meta: F.config.meta, pessoas: ['Beto', 'Ana'],
  investimentos: { saldo: F.config.investido_inicial, min: F.config.aporte_min, max: F.config.aporte_max, cdi: F.config.cdi, pctCdi: F.config.pct_cdi, ir: F.config.ir,
    movimentos: F.investimentos.map(i => [br(i.data), i.tipo === 'Aporte' ? brl(i.valor) : '', i.tipo === 'Resgate' ? brl(i.valor) : '', i.tipo === 'Saldo informado' ? brl(i.valor) : '', i.onde || '']) },
  corridas: F.corridas.map(c => [br(c.data), c.plataforma, String(c.horas).replace('.', ','), String(c.km).replace('.', ','), brl(c.ganhos), brl(c.gorjetas)]),
  pluggy: [{ banco: 'Inter', item_id: 'item-ficticio-1', forma: 'Cartão Inter' }], pluggyDesde: '2026-11',
  fixas: [{ nome: 'Condomínio', cat: 'Moradia', dia: 9, previsto: 520 }, { nome: 'Conta de luz', cat: 'Contas da casa', dia: 30, previsto: 210 }] };

const T = planilhaParaTabelas(abas);
ok(!T.avisos.length && T.lancamentos.length === F.lancamentos.length, `converte os ${F.lancamentos.length} lançamentos sem avisos`, T.avisos.join('; '));
ok(T.lancamentos[0].origem === 'banco' && T.lancamentos[0].pluggy_id && T.lancamentos.filter(l => l.origem === 'previsto').length === F.lancamentos.filter(l => l.origem === 'previsto').length,
  'ID da Pluggy vira origem "banco"; PREV- vira previsto');
ok(T.lancamentos.every((l, i) => l.competencia === F.lancamentos[i].competencia && l.ciclo === F.lancamentos[i].ciclo && l.linha_planilha === i + 5), 'copia a competência e o "Ciclo usado" da planilha e guarda a linha de origem');
ok(T.previsao.filter(p => p.mes !== 'base').length === F.previsao.filter(p => p.mes !== 'base').length, 'da Previsão, guarda a base e só os meses digitados por cima');
const parcs = T.lancamentos.filter(l => l.parcela_num && /^Cartão/.test(l.forma));
ok(parcs.length > 0 && parcs.every(l => T.compras.some(c => c.id === l.compra_id)), 'cada parcela lançada no cartão fica ligada a uma compra', JSON.stringify(parcs.filter(l => !l.compra_id).map(l => l.descricao)));
ok(T.contas_fixas.length === 2 && T.contas_fixas[0].nome === 'Condomínio' && T.contas_fixas[0].valor === 520 && T.contas_fixas[1].ordem === 1, 'as contas fixas (lidas de j.dados.fixas) viram linhas de contas_fixas', JSON.stringify(T.contas_fixas));
// caso de 11/12 (visto nos dados do casal): a aba "Parcelamentos em aberto" tinha só a última parcela (3/3 em fev/27)
{
  const U = planilhaParaTabelas({ cartoes: [['Cartão Nubank', 'Ana', 'R$ 1.000,00', '19', '26']],
    lancamentos: [['04/12/2026', 'Papelaria*Centro 1/3', 'Educação', 'Despesa', 'Cartão Nubank', 'Ela', 'R$ 88,20', '1/3', 'dez./2026', 'dez./2026', '', '', '', '', 'Padrão de vida']],
    parcelamentos: [['Papelaria*Centro 3/3', 'Cartão Nubank', 'R$ 88,19', '1', 'fev./2027', 'fev./2027']] });
  const c = U.compras[0];
  ok(U.compras.length === 1 && c.primeira_fatura === '2026-12' && c.parcelas === 3 && U.lancamentos[0].compra_id === c.id,
    'compra copiada com só a última parcela volta a começar na parcela lançada (dez/26, 3 parcelas): jan/27 não some da previsão', JSON.stringify(U.compras));
  const V = planilhaParaTabelas({ cartoes: [['Cartão Nubank', 'Ana', 'R$ 1.000,00', '19', '26']],
    lancamentos: [['01/12/2026', 'Loja Sofá 2/4', 'Casa/Utilidades', 'Despesa', 'Cartão Nubank', 'Ela', 'R$ 250,00', '2/4', 'jan./2027', 'jan./2027', '', '', '', '', 'Eu mereço']], parcelamentos: [] });
  ok(V.compras.length === 1 && V.compras[0].primeira_fatura === '2027-01' && V.compras[0].parcelas === 3 && V.lancamentos[0].compra_id === V.compras[0].id,
    'parcela lançada sem parcelamento na aba cria a compra a partir dela', JSON.stringify(V.compras));
}

// ---- grava num Postgres local pelo SQL gerado e lê como a pessoa logada
const sql = f => readFileSync(path.join(raiz, 'supabase', f), 'utf8');
const db = new PGlite();
const UID = '00000000-0000-0000-0000-0000000000c1';
await db.exec(`create role anon; create role authenticated; create schema auth; create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  grant usage on schema auth to authenticated, anon; grant execute on function auth.uid() to authenticated, anon; grant usage on schema public to authenticated, anon;`);
await db.exec(sql('contas.sql')); await db.exec(sql('dados.sql'));
await db.exec(`insert into auth.users values ('${UID}', 'casal@ficticio'); insert into espacos(api_url, chave) values ('a', 'k'), ('b', 'k2');
  insert into membros values (1, '${UID}', 'titular', 'Ana');
  insert into cartoes(espaco_id, nome, limite, ordem) values (1, 'Cartão Inter', 1, 0);`);   // configuração feita antes no app: a cópia atualiza pelo nome
const texto = gerarSql(T, 1);
await db.exec(texto);
const D = await calc.lerSupabase(clienteLocal(db, UID), { hoje: HOJE });
const O = calc.montarDados(F, { hoje: HOJE });
const campos = ['receita', 'padrao', 'resultado', 'investimento', 'alavancagem', 'euMereco', 'aClassificar', 'saldoLivre', 'receitaPrevista', 'aReceber', 'aPagar', 'parcelas'];
const difs = [];
O.ciclo.meses.forEach((m, i) => campos.forEach(c => { const a = m[c], b = D.ciclo.meses[i][c]; if (!(a == null ? b == null : Math.abs(a - b) < 0.005)) difs.push(`${m.mes} ${c}: original ${a} x copiado ${b}`); }));
O.cartoes.meses.forEach((m, i) => ['inter', 'nubank', 'total'].forEach(c => { if (Math.abs(m[c] - D.cartoes.meses[i][c]) > 0.005) difs.push(`${m.mes} cartões ${c}: original ${m[c]} x copiado ${D.cartoes.meses[i][c]}`); }));
O.meses.forEach((m, i) => ['rec', 'desp', 'aporte', 'sobra', 'recPrev', 'despPrev'].forEach(c => { if (Math.abs(m[c] - D.meses[i][c]) > 0.005) difs.push(`${m.mes} painel ${c}: original ${m[c]} x copiado ${D.meses[i][c]}`); }));
ok(!difs.length, 'depois da cópia, Ciclo, Cartões e Painel dos 12 meses saem iguais aos dados originais', difs.slice(0, 6).join('\n         '));
const fxs = (await db.query(`select nome, valor::float from contas_fixas where espaco_id = 1 order by ordem`)).rows;
ok(fxs.length === 2 && D.config.fixas.length === 2 && D.fixas[HOJE.slice(0, 7)].length === 2, 'as contas fixas entram pelo SQL e aparecem no app', JSON.stringify(fxs));
const cart = (await db.query(`select nome, limite::float, ordem from cartoes where espaco_id = 1 order by ordem`)).rows;
ok(cart.length === 2 && cart[0].limite === F.cartoes[0].limite, 'cartão que já existia é atualizado pelo nome, sem duplicar', JSON.stringify(cart));
ok(D.config.pessoas.map(p => p.nome).join() === 'Beto,Ana' && D.ciclo.meta === F.config.meta, 'pessoas e meta copiadas');

// ---- travas
let erro = ''; try { await db.exec(gerarSql(T, 1)); } catch (e) { erro = e.message; await db.exec("rollback"); }
const n = (await db.query(`select count(*)::int n from lancamentos where espaco_id = 1`)).rows[0].n;
ok(/não roda duas vezes/.test(erro) && n === F.lancamentos.length, 'rodar a cópia de novo dá erro e não duplica nada', erro);
erro = ''; try { await db.exec(gerarSql(T, 9)); } catch (e) { erro = e.message; await db.exec("rollback"); }
ok(/não existe/.test(erro), 'espaço que não existe dá erro', erro);

if (falhas) { console.log(`migracao: ${falhas} falha(s)`); process.exit(1); }
console.log('migracao: tudo certo');
