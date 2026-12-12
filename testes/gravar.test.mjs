// Gravação no Supabase: cada pedido que o app hoje manda para a planilha (lançar, importar, editar,
// excluir, classificar, Recebi, meta, cartões, configurar) passa por calculos.js (gravarSupabase),
// grava num Postgres local com supabase/dados.sql como a pessoa logada (RLS ligado) e é lido de volta
// pelo mesmo caminho do app (lerSupabase → montarDados). Confere a linha gravada e o efeito nos totais.
// Tem um segundo espaço para conferir que ninguém grava nem mexe no espaço de outra pessoa.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';
import { fonteFicticia } from './fixtures/ficticio.mjs';
import { clienteLocal } from './fixtures/sb-local.mjs';

const aqui = path.dirname(fileURLToPath(import.meta.url)), raiz = path.resolve(aqui, '..');
const calc = createRequire(import.meta.url)(path.join(raiz, 'calculos.js'));
const HOJE = '2026-12-09T10:00';
let falhas = 0;
const ok = (cond, msg, det) => { console.log((cond ? '  ok   ' : '  FALHA ') + msg + (cond || det == null ? '' : '\n         ' + det)); if (!cond) falhas++; };
const perto = (a, b) => Math.abs((+a || 0) - (+b || 0)) < 0.005;

// ---------------------------------------------------------------- banco local com o casal fictício
const sql = f => readFileSync(path.join(raiz, 'supabase', f), 'utf8');
const db = new PGlite();
const UID = '00000000-0000-0000-0000-0000000000c1', OUTRO = '00000000-0000-0000-0000-0000000000c2';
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
await db.exec(`insert into auth.users values ('${UID}', 'casal@ficticio'), ('${OUTRO}', 'outra@ficticio');
  insert into espacos(api_url, chave) values ('ficticio', 'k'), ('outro', 'k2');
  insert into membros values (1, '${UID}', 'titular', 'Ana'), (2, '${OUTRO}', 'titular', 'Carla');`);
const F = fonteFicticia();
const ins = async (esp, tabela, linhas, campos) => {
  for (const l of linhas) {
    const cs = campos.filter(c => l[c] !== undefined);
    await db.query(`insert into ${tabela}(espaco_id, ${cs.join(', ')}) values (${esp}, ${cs.map((_, i) => '$' + (i + 1)).join(', ')})`, cs.map(c => (typeof l[c] === 'object' && l[c] !== null ? JSON.stringify(l[c]) : l[c])));
  }
};
const CL = ['data', 'descricao', 'categoria', 'tipo', 'forma', 'responsavel', 'valor', 'parcela_num', 'parcela_total', 'fatura', 'competencia', 'ciclo', 'origem', 'linha_planilha'];
await ins(1, 'config', [F.config], ['pessoas', 'meta', 'mes_inicial', 'pronto', 'investido_inicial', 'aporte_min', 'aporte_max', 'cdi', 'pct_cdi', 'ir']);
await ins(1, 'cartoes', F.cartoes, ['nome', 'titular', 'limite', 'dia_fechamento', 'dia_vencimento', 'ordem']);
await ins(1, 'lancamentos', F.lancamentos.map(l => Object.assign({}, l, { compra_id: undefined })), CL);
// uma receita prevista (para o "Recebi") e um lançamento do outro espaço
await ins(1, 'lancamentos', [{ data: '2026-12-20', descricao: 'Salário Ana', categoria: 'Salário (ela)', tipo: 'Receita', forma: 'Pix/Conta', responsavel: 'Ela', valor: 3000, competencia: '2026-12', ciclo: 'Receita', origem: 'previsto', linha_planilha: 900 }], CL);
await ins(2, 'lancamentos', [{ data: '2026-12-01', descricao: 'Aluguel da Carla', categoria: 'Moradia', tipo: 'Despesa', forma: 'Pix/Conta', responsavel: 'Ela', valor: 1500, competencia: '2026-12', ciclo: 'Padrão de vida', origem: 'manual', linha_planilha: 5 }], CL);

const sb = clienteLocal(db, UID);
const grava = corpo => calc.gravarSupabase(sb, corpo);
const ler = () => calc.lerSupabase(sb, { hoje: HOJE });
const todas = async () => (await db.query(`select coalesce(json_agg(x order by criado_em, linha_planilha), '[]') as j from lancamentos x`)).rows[0].j;
const doCasal = async () => (await todas()).filter(l => l.espaco_id === 1);
const porDesc = async d => (await doCasal()).filter(l => l.descricao === d);
const idDe = async linha => (await doCasal()).find(l => l.linha_planilha === linha).id;
const mes = (D, m) => D.ciclo.meses.find(x => x.mes === m);

console.log('gravar');
let D0 = await ler();

// ---- lançar
{
  const r = await grava({ acao: 'lancar', l: { tipo: 'Despesa', valor: 100, desc: 'Padaria teste', cat: 'Mercado', ciclo: 'Padrão de vida', resp: 'Casal', forma: 'Pix/Conta', data: '2026-12-05' } });
  const [l] = await porDesc('Padaria teste'), D = await ler();
  ok(r.ok && l && l.espaco_id === 1 && l.competencia === '2026-12' && l.ciclo === 'Padrão de vida' && l.origem === 'manual', 'lançar grava a despesa no espaço da pessoa, com competência e ciclo', JSON.stringify(r));
  ok(perto(mes(D, '2026-12').padrao, mes(D0, '2026-12').padrao + 100), 'a despesa entra no padrão de vida de dez/26 (+R$ 100)', `${mes(D0, '2026-12').padrao} → ${mes(D, '2026-12').padrao}`);
  ok(D.extrato.some(x => x.desc === 'Padaria teste' && x.status === 'Realizado'), 'aparece no extrato como Realizado');
  D0 = D;
}
{
  await grava({ acao: 'lancar', l: { tipo: 'Despesa', valor: 80, desc: 'Compra no fechamento', cat: 'Mercado', ciclo: 'Padrão de vida', resp: 'Ele', forma: 'Cartão Inter', data: '2026-12-28' } });
  const [l] = await porDesc('Compra no fechamento');
  ok(l && l.competencia === '2027-02', 'compra no Inter no dia do fechamento (28) conta em fev/27 (fecha 28, vence 5)', l && l.competencia);
  await grava({ acao: 'lancar', l: { tipo: 'Despesa', valor: 50, desc: 'Fone 2/3', cat: 'Eletrônicos', ciclo: 'Eu mereço', resp: 'Ela', forma: 'Cartão Nubank', data: '2026-11-15', parcela: '2/3' } });
  const [p] = await porDesc('Fone 2/3');
  ok(p && p.parcela_num === 2 && p.parcela_total === 3, 'parcela "2/3" vira parcela 2 de 3');
  await grava({ acao: 'lancar', l: { tipo: 'Receita', valor: 200, desc: 'Venda bicicleta', cat: 'Outras receitas', ciclo: 'Padrão de vida', resp: 'Ele', forma: 'Pix/Conta', data: '2026-12-03' } });
  const [rc] = await porDesc('Venda bicicleta');
  ok(rc && rc.ciclo === 'Receita', 'receita sempre grava ciclo Receita');
  const antes = (await doCasal()).length;
  const r0 = await grava({ acao: 'lancar', l: { tipo: 'Despesa', valor: 0, desc: 'Sem valor', cat: 'Mercado', forma: 'Pix/Conta', data: '2026-12-05' } });
  const r1 = await grava({ acao: 'lancar', l: { tipo: 'Despesa', valor: 10, desc: 'Data ruim', cat: 'Mercado', forma: 'Pix/Conta', data: '2026-13-40' } });
  ok(!r0.ok && /valor/.test(r0.erro) && !r1.ok && /data/.test(r1.erro) && (await doCasal()).length === antes, 'valor zero ou data inválida: não grava e diz o motivo', JSON.stringify([r0, r1]));
}

// ---- importar (lote)
{
  const r = await grava({ acao: 'lancarLote', itens: [
    { tipo: 'Despesa', valor: 30, desc: 'IMP UM', cat: 'Mercado', ciclo: 'A classificar', resp: 'Casal', forma: 'Cartão Nubank', data: '2026-12-02', fatura: '2027-01' },
    { tipo: 'Despesa', valor: -5, desc: 'IMP RUIM', cat: 'Mercado', ciclo: 'A classificar', resp: 'Casal', forma: 'Cartão Nubank', data: '2026-12-02' },
    { tipo: 'Estorno', valor: 12, desc: 'IMP ESTORNO', cat: 'Mercado', ciclo: 'A classificar', resp: 'Casal', forma: 'Cartão Nubank', data: '2026-12-03', fatura: '2027-01' } ] });
  const um = (await porDesc('IMP UM'))[0], ruim = await porDesc('IMP RUIM'), est = (await porDesc('IMP ESTORNO'))[0];
  ok(r.ok && r.res.map(x => x.ok).join() === 'true,false,true' && /valor/.test(r.res[1].erro), 'importação responde item por item (2 entram, 1 não, com o motivo)', JSON.stringify(r));
  ok(um && um.origem === 'importacao' && um.competencia === '2027-01' && !ruim.length && est && est.tipo === 'Estorno', 'os importados guardam a fatura escolhida como competência; o inválido fica de fora');
}

// ---- editar
{
  const id = (await porDesc('Compra no fechamento'))[0].id;
  const r = await grava({ acao: 'editar', e: { linha: id, descAntes: 'Compra no fechamento', campos: { data: '2026-12-10', valor: 85.5, desc: 'Compra editada' } } });
  const [l] = await porDesc('Compra editada');
  ok(r.ok && l && l.competencia === '2027-01' && perto(l.valor, 85.5), 'editar a data recalcula a competência (dia 10 no Inter → jan/27)', JSON.stringify(r) + ' ' + (l && l.competencia));
  const r2 = await grava({ acao: 'editar', e: { linha: id, descAntes: 'Outra descrição', campos: { valor: 1 } } });
  ok(!r2.ok && /mudou/.test(r2.erro) && perto((await porDesc('Compra editada'))[0].valor, 85.5), 'se o lançamento mudou desde que a tela abriu, não grava por cima');
  const desp = (await doCasal()).filter(l => l.tipo === 'Despesa' && l.ciclo === 'Padrão de vida'), id2 = desp[0].id, id3 = desp[1].id;
  const rl = await grava({ acao: 'editarLote', itens: [{ linha: id2, campos: { ciclo: 'Eu mereço' } }, { linha: id3, campos: { ciclo: 'Inventado' } }] });
  ok(rl.ok && rl.res[0].ok && !rl.res[1].ok && (await doCasal()).find(l => l.id === id2).ciclo === 'Eu mereço', 'editar em lote responde item por item e recusa ciclo que não existe', JSON.stringify(rl));
}

// ---- classificar (e aprender a regra)
{
  const id = await idDe(38);
  ok(D0.fila.itens.some(x => x.linha === id), 'o Pix sem ciclo está na fila de Classificar');
  const r = await grava({ acao: 'classificar', itens: [{ linha: id, desc: 'PIX ENVIADO J SILVA', ciclo: 'Padrão de vida' }] });
  const D = await ler();
  const regra = (await db.query(`select ciclo from regras where espaco_id = 1 and chave = 'PIX ENVIADO J SILVA'`)).rows[0];
  ok(r.ok && !D.fila.itens.some(x => x.linha === id) && regra && regra.ciclo === 'Padrão de vida', 'classificar tira da fila e guarda a regra para a próxima sugestão', JSON.stringify(r));
  ok(D.fila.aprendido['PIX ENVIADO J SILVA'] === 'Padrão de vida', 'a regra aparece como sugestão aprendida');
}

// ---- Recebi (confirmar receita prevista)
{
  const id = await idDe(900);
  let D = await ler();
  ok(D.receitas.find(x => x.linha === id).status === 'A realizar', 'o salário previsto começa como A realizar');
  const r = await grava({ acao: 'confirmar', linha: id, valor: 3100, data: '2026-12-09' });
  D = await ler();
  const x = D.receitas.find(y => y.linha === id);
  ok(r.ok && x.status === 'Realizado' && perto(x.valor, 3100) && x.origem === 'manual', 'Recebi grava o valor recebido e a receita vira Realizado', JSON.stringify(r));
}

// ---- excluir
{
  const id = (await porDesc('Padaria teste'))[0].id;
  const r0 = await grava({ acao: 'excluir', linha: id, descAntes: 'Outra coisa' });
  const r = await grava({ acao: 'excluir', linha: id, descAntes: 'Padaria teste' });
  const r2 = await grava({ acao: 'excluir', linha: id, descAntes: 'Padaria teste' });
  ok(!r0.ok && r.ok && !(await porDesc('Padaria teste')).length && !r2.ok, 'excluir confere a descrição, apaga, e avisa se já tinha sido apagado', JSON.stringify([r0, r, r2]));
}

// ---- meta
{
  const r = await grava({ acao: 'meta', meta: 0.15 });
  const bad = await grava({ acao: 'meta', meta: 2 });
  ok(r.ok && (await ler()).ciclo.meta === 0.15 && !bad.ok, 'meta grava 15% e recusa valor fora de 0 a 100%');
}

// ---- outros cartões (do 3º em diante)
{
  const r = await grava({ acao: 'cartoes', cartoes: [{ nome: 'Itaú', fech: 10, venc: 17, limite: 2000 }] });
  let cs = (await db.query(`select nome, ordem, ativo, dia_fechamento from cartoes where espaco_id = 1 order by ordem`)).rows;
  ok(r.ok && cs.length === 3 && cs[2].nome === 'Cartão Itaú' && cs[2].ordem === 2 && cs[2].ativo && cs[2].dia_fechamento === 10, 'cadastrar outro cartão cria o "Cartão Itaú" depois dos dois primeiros', JSON.stringify(cs));
  await grava({ acao: 'lancar', l: { tipo: 'Despesa', valor: 40, desc: 'No Itaú', cat: 'Lazer', ciclo: 'Eu mereço', resp: 'Ela', forma: 'Cartão Itaú', data: '2026-12-12' } });
  ok((await porDesc('No Itaú'))[0].competencia === '2027-01', 'compra no Itaú depois do fechamento (10) conta no mês seguinte');
  await grava({ acao: 'cartoes', cartoes: [] });
  cs = (await db.query(`select nome, ativo from cartoes where espaco_id = 1 order by ordem`)).rows;
  ok(cs.length === 3 && !cs[2].ativo && cs[0].ativo && cs[1].ativo && (await porDesc('No Itaú')).length === 1, 'tirar o cartão desliga sem apagar; Inter, Nubank e os lançamentos ficam', JSON.stringify(cs));
}

// ---- configurar
{
  const r = await grava({ acao: 'configurar', c: { pessoas: [{ nome: 'Ana' }, { nome: 'Beto' }], meta: 0.12, emails: 'a@ficticio',
    salarios: [{ pessoa: 1, desc: 'Salário Beto', dia: 5, valor: 4200 }, { pessoa: 0, desc: 'Salário Ana', dia: 20, valor: 3000 }],
    cartoes: [{ nome: 'Inter', fech: 28, venc: 5, limite: 7000 }, { nome: 'Nubank', fech: 1, venc: 8, limite: 4000 }],
    fixas: [{ nome: 'Aluguel', valor: 1800, dia: 10, cat: 'Moradia' }, { nome: 'Internet', valor: 120, dia: 2, cat: 'Contas da casa' }] } });
  const D = await ler();
  const rf = (await db.query(`select pessoa, descricao, valor from receitas_fixas where espaco_id = 1 order by ordem`)).rows;
  const cs = (await db.query(`select nome, limite, ativo from cartoes where espaco_id = 1 order by ordem`)).rows;
  const cfg = (await db.query(`select mes_inicial, pronto, meta from config where espaco_id = 1`)).rows[0];
  ok(r.ok && rf.length === 2 && rf[0].pessoa === 'Beto' && rf[1].pessoa === 'Ana', 'configurar grava as receitas que se repetem com o nome de cada pessoa', JSON.stringify(r) + JSON.stringify(rf));
  ok(D.config.fixas.length === 2 && D.config.fixas[0].nome === 'Aluguel' && D.ciclo.meta === 0.12, 'contas fixas e meta voltam na configuração');
  ok(cs.filter(c => c.ativo).length === 2 && +cs[0].limite === 7000 && cs[0].nome === 'Cartão Inter', 'cartões atualizados pelo nome (limite do Inter 7.000), sem duplicar', JSON.stringify(cs));
  ok(cfg.mes_inicial === '2026-06' && cfg.pronto, 'configurar de novo não muda o mês inicial');
  await grava({ acao: 'configurar', c: { pessoas: [{ nome: 'Ana' }, { nome: 'Beto' }], salarios: [{ pessoa: 0, desc: 'Salário Ana', dia: 20, valor: 3300 }] } });
  ok((await db.query(`select count(*)::int n from receitas_fixas where espaco_id = 1`)).rows[0].n === 1 && (await ler()).config.fixas.length === 2, 'reconfigurar troca as receitas e não mexe no que não veio (contas fixas)');
  // caso real de 12/12: salvar "Seus dados" sem mudar nada não pode apagar o texto do salário no extrato (padrao,
  // usado pela Pluggy), a categoria, nem trocar de quem é a receita; e as linhas ficam com o mesmo id
  await grava({ acao: 'configurar', c: { pessoas: [{ nome: 'Ana' }, { nome: 'Beto' }], salarios: [{ pessoa: 1, desc: 'Salário Beto', dia: 5, valor: 4200 }, { pessoa: 0, desc: 'Salário Ana', dia: 20, valor: 3000 }] } });
  await db.query(`update receitas_fixas set padrao = 'EMPRESA X', categoria = 'Salário' where espaco_id = 1 and descricao = 'Salário Beto'`);
  const antes = (await db.query(`select id, descricao from receitas_fixas where espaco_id = 1 order by ordem`)).rows;
  const telaSal = (await ler()).config.salarios;
  ok(telaSal[0].pessoa === 1 && telaSal[1].pessoa === 0, 'a tela recebe de quem é cada receita (Beto = pessoa 2, Ana = pessoa 1)', JSON.stringify(telaSal));
  await grava({ acao: 'configurar', c: { pessoas: [{ nome: 'Ana' }, { nome: 'Beto' }], salarios: telaSal } });   // salvar sem mudar nada
  const depois = (await db.query(`select id, pessoa, descricao, padrao, categoria, valor from receitas_fixas where espaco_id = 1 order by ordem`)).rows;
  ok(depois.length === 2 && depois[0].padrao === 'EMPRESA X' && depois[0].categoria === 'Salário' && depois[0].pessoa === 'Beto' && depois[1].pessoa === 'Ana'
    && depois.every((x, i) => x.id === antes[i].id), 'salvar "Seus dados" sem mudar nada mantém o texto do salário no extrato, a categoria, de quem é e o id', JSON.stringify(depois));
  await grava({ acao: 'configurar', c: { pessoas: [{ nome: 'Ana' }, { nome: 'Beto' }], salarios: [{ pessoa: 1, desc: 'Salário Beto', dia: 5, valor: 4500 }] } });
  const so = (await db.query(`select id, descricao, padrao, valor from receitas_fixas where espaco_id = 1`)).rows;
  ok(so.length === 1 && so[0].id === antes[0].id && so[0].padrao === 'EMPRESA X' && +so[0].valor === 4500, 'mudar o valor e tirar uma receita: a que fica guarda o texto do extrato; a tirada sai', JSON.stringify(so));
  const semNome = await grava({ acao: 'configurar', c: { pessoas: [{ nome: ' ' }] } });
  ok(!semNome.ok, 'configurar sem nome é recusado');
}

// ---- compras das parcelas (fatura importada, parcelado do app, conserto dos dados copiados)
{
  const compras = async () => (await db.query(`select id, espaco_id, descricao, forma, valor_parcela::float v, parcelas, primeira_fatura from compras order by criado_em, descricao`)).rows;
  const sofa = { tipo: 'Despesa', valor: 250, desc: 'LOJA SOFA 2/4', cat: 'Casa/Utilidades', ciclo: 'Eu mereço', resp: 'Casal', forma: 'Cartão Nubank', data: '2026-11-20', parcela: '2/4', fatura: '2027-01' };
  await grava({ acao: 'lancarLote', itens: [sofa] });
  let cs = (await compras()).filter(c => /SOFA/.test(c.descricao));
  const [l] = await porDesc('LOJA SOFA 2/4');
  ok(cs.length === 1 && cs[0].espaco_id === 1 && cs[0].primeira_fatura === '2027-01' && cs[0].parcelas === 3 && perto(cs[0].v, 250) && l.compra_id === cs[0].id,
    'fatura importada com "2/4": cria a compra (jan/27 a mar/27, 3 parcelas) e liga a parcela a ela', JSON.stringify(cs) + ' ' + (l && l.compra_id));
  let D = await ler(), p = D.parcelas.find(x => /SOFA/.test(x.desc));
  ok(p && p.restantes === 2 && p.primeira === '2027-02' && p.ultima === '2027-03', 'as parcelas futuras (fev e mar/27) saem da compra; a de jan/27 já está lançada e não conta duas vezes', JSON.stringify(p));
  const nuJan = D.cartoes.meses.find(m => m.mes === '2027-01').porCartao.find(c => c.nome === 'Cartão Nubank');
  ok(perto(nuJan.fatura, nuJan.lanc + nuJan.prev) && nuJan.lanc >= 250 && D.parcelas.filter(x => /SOFA/.test(x.desc)).every(x => x.primeira > '2027-01'), 'fatura de jan/27 = lançado + parcelas que faltam: a parcela do sofá está no lançado e não soma de novo como prevista', JSON.stringify(nuJan));

  await grava({ acao: 'lancarLote', itens: [Object.assign({}, sofa, { desc: 'LOJA SOFA PARC 3/4', parcela: '3/4', fatura: '2027-02', data: '2026-11-20' })] });
  cs = (await compras()).filter(c => /SOFA/.test(c.descricao));
  ok(cs.length === 1 && (await porDesc('LOJA SOFA PARC 3/4'))[0].compra_id === cs[0].id, 'a fatura seguinte (3/4) acha a mesma compra: não cria outra', JSON.stringify(cs));
  D = await ler(); p = D.parcelas.find(x => /SOFA/.test(x.desc));
  ok(p && p.restantes === 1 && p.primeira === '2027-03', 'sobra só a parcela de mar/27', JSON.stringify(p));

  const show = { tipo: 'Despesa', valor: 65, desc: 'TICKETS SHOW 1/2', cat: 'Lazer', ciclo: 'Eu mereço', resp: 'Casal', forma: 'Cartão Nubank', data: '2026-12-01', parcela: '1/2', fatura: '2027-01' };
  await grava({ acao: 'lancarLote', itens: [show, Object.assign({}, show)] });
  const ls = await porDesc('TICKETS SHOW 1/2');
  ok((await compras()).filter(c => /TICKETS/.test(c.descricao)).length === 2 && ls.length === 2 && ls[0].compra_id !== ls[1].compra_id, 'duas compras iguais na mesma fatura viram duas compras (uma parcela por mês em cada)');

  const antes = (await compras()).length;
  await Promise.all([1, 2, 3].map(k => grava({ acao: 'lancar', l: { tipo: 'Despesa', valor: 100, desc: 'TV parcelada', cat: 'Eletrônicos', ciclo: 'Eu mereço', resp: 'Ele', forma: 'Cartão Inter', data: `2026-${String(11 + k).padStart(2, '0')}-10`.replace('2026-13', '2027-01').replace('2026-14', '2027-02'), parcela: k + '/3' } })));
  ok((await compras()).length === antes && (await porDesc('TV parcelada')).length === 3, 'parcelado lançado no app (uma parcela por pedido, ao mesmo tempo) não cria compra: as próprias linhas são a previsão');

  // conserto dos dados copiados da planilha: a planilha guardava só a última parcela da compra
  const nova = async (desc, forma, v, n, prim) => (await db.query(`insert into compras(espaco_id, descricao, forma, valor_parcela, parcelas, primeira_fatura) values (1, $1, $2, $3, $4, $5) returning id`, [desc, forma, v, n, prim])).rows[0].id;
  const kal = await nova('PAPELARIA*CENTRO 3/3', 'Cartão Nubank', 88.19, 1, '2027-02');
  const gri = await nova('ACADEMIA', 'Cartão Inter', 120.5, 8, '2027-01');
  await ins(1, 'lancamentos', [
    { data: '2026-12-04', descricao: 'Papelaria*Centro 1/3', categoria: 'Educação', tipo: 'Despesa', forma: 'Cartão Nubank', valor: 88.2, parcela_num: 1, parcela_total: 3, fatura: '2026-12', competencia: '2026-12', ciclo: 'Padrão de vida', origem: 'banco' },
    { data: '2026-08-14', descricao: 'ACADEMIA FORMA CENTRO SP', categoria: 'Lazer', tipo: 'Despesa', forma: 'Cartão Inter', valor: 120.5, parcela_num: 5, parcela_total: 12, fatura: '2027-01', competencia: '2027-01', ciclo: 'Eu mereço', origem: 'banco' },
    { data: '2026-12-08', descricao: 'STREAMING*PLANO', categoria: 'Assinaturas', tipo: 'Despesa', forma: 'Cartão Inter', valor: 39.9, fatura: '2027-01', competencia: '2027-01', ciclo: 'Padrão de vida', origem: 'banco' } ], CL);
  const D1 = await ler(), interJan = D1.cartoes.meses.find(m => m.mes === '2027-01').porCartao.find(c => c.nome === 'Cartão Inter'), pk1 = D1.parcelas.find(x => /PAPELARIA/i.test(x.desc));
  ok(pk1 && pk1.restantes === 2 && pk1.primeira === '2027-01', 'mesmo antes do conserto, a leitura já liga a parcela à compra (papelaria: faltam jan e fev/27)', JSON.stringify(pk1));
  const r = await grava({ acao: 'religarParcelas' });
  const k = (await compras()).find(c => c.id === kal), g = (await compras()).find(c => c.id === gri);
  const lk = (await porDesc('Papelaria*Centro 1/3'))[0], lg = (await porDesc('ACADEMIA FORMA CENTRO SP'))[0];
  ok(r.ok && k.primeira_fatura === '2026-12' && k.parcelas === 3 && lk.compra_id === kal, 'conserto: a compra copiada com só a última parcela volta a começar na parcela lançada (dez/26, 3 parcelas)', JSON.stringify([r, k]));
  ok(g.primeira_fatura === '2027-01' && g.parcelas === 8 && lg.compra_id === gri, 'conserto: a parcela 5/12 que veio do banco liga à compra copiada (descrição do banco diferente da planilha)', JSON.stringify([g, lg.compra_id]));
  const D2 = await ler(), pk = D2.parcelas.find(x => /PAPELARIA/i.test(x.desc)), interJan2 = D2.cartoes.meses.find(m => m.mes === '2027-01').porCartao.find(c => c.nome === 'Cartão Inter');
  ok(pk && pk.restantes === 2 && pk.primeira === '2027-01', 'papelaria: as parcelas de jan e fev/27 voltam para a previsão (antes só fev)', JSON.stringify(pk));
  ok(perto(interJan2.fatura, interJan.fatura) && perto(interJan2.fatura, interJan2.lanc + interJan2.prev) && interJan2.lanc >= 39.9 + 120.5, 'fatura de jan/27 do Inter igual antes e depois do conserto: a compra à vista soma e a parcela da academia não conta duas vezes', JSON.stringify([interJan, interJan2]));
  const r2 = await grava({ acao: 'religarParcelas' });
  ok(r2.ok && r2.compras === 0 && r2.ajustadas === 0 && r2.ligadas === 0, 'conserto rodado de novo não muda nada', JSON.stringify(r2));
  ok((await db.query(`select count(*)::int n from compras where espaco_id = 2`)).rows[0].n === 0, 'nenhuma compra criada no outro espaço');
}

// ---- isolamento entre espaços
{
  const alheio = (await todas()).find(l => l.espaco_id === 2);
  const r1 = await grava({ acao: 'editar', e: { linha: alheio.id, campos: { valor: 1 } } });
  const r2 = await grava({ acao: 'excluir', linha: alheio.id });
  const r3 = await grava({ acao: 'classificar', itens: [{ linha: alheio.id, desc: alheio.descricao, ciclo: 'Eu mereço' }] });
  const depois = (await todas()).find(l => l.id === alheio.id);
  ok(!r1.ok && !r2.ok && !r3.ok && depois && perto(depois.valor, 1500) && depois.ciclo === 'Padrão de vida', 'não edita, não exclui e não classifica lançamento de outro espaço', JSON.stringify([r1, r2, r3]));
  ok((await todas()).filter(l => l.espaco_id === 2).length === 1, 'nada do que foi lançado caiu no outro espaço');
  const ru = await calc.gravarSupabase(sb, { acao: 'qualquer' });
  ok(!ru.ok, 'ação desconhecida é recusada');
}

console.log(falhas ? `gravar: ${falhas} falha(s)` : 'gravar: tudo certo');
process.exit(falhas ? 1 : 0);
