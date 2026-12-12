// Sincronização com os bancos (Pluggy) para as tabelas do Supabase.
// Porta das regras do Apps Script da planilha do casal (PluggySync.gs, lido em 10/12/2026):
//   executarV2_            → cartões: cada compra vai para a fatura certa; lançamentos manuais da
//                            fatura só são trocados pelos do banco quando todos foram encontrados
//   registrarParcelas_     → parcelas de faturas futuras viram "compras" (previsão), não lançamentos
//   importarContaCorrente_ → saídas da conta corrente (boleto, Pix, débito)
//   casarReceita_          → crédito do salário substitui a receita prevista do mês
//   gerarReceitasPrevistas_→ receitas previstas do mês atual e do próximo
//   statusPluggy           → saúde de cada conexão
// O que era próprio do casal no código (nomes, contas fixas, lojas) virou linhas em pluggy_regras.
//
// Sem dependências: roda no Deno (Edge Function) e no Node (testes). planejar() só calcula;
// aplicar() grava. Datas em texto "AAAA-MM-DD" e meses em "AAAA-MM", como nas tabelas.

const pad = n => String(n).padStart(2, '0');
export const mesDe = d => String(d).slice(0, 7);
export const somaMes = (k, n) => { const [a, m] = k.split('-').map(Number), d = new Date(Date.UTC(a, m - 1 + n, 1)); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1); };
const dia = d => +String(d).slice(8, 10);
const diasEntre = (a, b) => Math.abs(Date.parse(a + 'T12:00:00Z') - Date.parse(b + 'T12:00:00Z')) / 864e5;
const ultimoDia = m => { const [a, mm] = m.split('-').map(Number); return new Date(Date.UTC(a, mm, 0)).getUTCDate(); };
// dataLocal_ da planilha: o dia da data ISO em UTC (a Pluggy manda meia-noite UTC)
export const dataLocal = iso => String(iso || '').slice(0, 10);
export const hojeSP = agora => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(agora);
const r2 = v => Math.round(v * 100) / 100;
const PREFIXO = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);

// Mês da fatura de uma compra no cartão (faturaMes_): fechamento e vencimento da tabela cartoes
export function faturaMes(d, fech, venc) {
  if (!fech) return mesDe(d);
  return somaMes(mesDe(d), (dia(d) >= fech ? 1 : 0) + (venc <= fech ? 1 : 0));
}

// ---------------------------------------------------------------- categoria pelo nome da loja
// Regras gerais (as do casal, como lojas do bairro, ficam em pluggy_regras e valem antes)
const REGRAS_CATEGORIA = [
  ['Combustível', ['POSTO', 'SHELL', 'IPIRANGA', 'PETROBRAS', 'BR MANIA', 'ALE COMBUST', 'COMBUSTIV', 'AUTO POSTO']],
  ['Farmácia/Saúde', ['DROGA', 'FARMA', 'RAIA', 'PACHECO', 'PAGUE MENOS', 'PANVEL', 'NISSEI', 'VENANCIO', 'LABORAT', 'CLINICA', 'HOSPITAL', 'ODONTO']],
  ['Restaurante/Delivery', ['UBER EATS', 'IFOOD', 'IFD*', 'RAPPI', 'ZE DELIVERY', 'RESTAURANTE', 'LANCHONETE', 'PIZZA', 'BURGER', 'MCDONALD', 'BK ', 'SUBWAY', 'PADARIA', 'CAFE', 'BAR ']],
  ['Transporte', ['UBER', '99*', '99 POP', '99APP']],
  ['Mercado', ['SUPERMECADO', 'MINIMERCADO', 'HORTIFRUTI', 'SUPERMERC', 'ATACAD', 'ASSAI', 'CARREFOUR', 'PAO DE ACUCAR', 'EXTRA', 'DIA ', 'SACOLAO', 'ACOUGUE', 'MAKRO', 'SAM S CLUB', 'TENDA', 'OXXO']],
  ['Assinaturas', ['NETFLIX', 'SPOTIFY', 'DISNEY', 'HBO', 'MAX ', 'PRIME VIDEO', 'AMAZON PRIME', 'YOUTUBE', 'GOOGLE ONE', 'APPLE.COM', 'ICLOUD', 'DEEZER', 'GLOBOPLAY', 'PARAMOUNT', 'CLAUDE', 'OPENAI', 'CHATGPT']],
  ['Contas da casa', ['ENEL', 'CEMIG', 'COPEL', 'LIGHT', 'CPFL', 'SABESP', 'COPASA', 'SANEPAR', 'VIVO', 'CLARO', 'TIM ', 'OI ', 'NET ', 'INTERNET', 'COMGAS', 'NATURGY']],
  ['Carro', ['ESTACIONA', 'ESTAPAR', 'SEM PARAR', 'CONECTCAR', 'VELOE', 'PEDAGIO', 'AUTO PECAS', 'AUTOPECAS', 'OFICINA', 'PNEU', 'LAVA JATO', 'DETRAN', 'IPVA', 'SEGURO AUTO']],
  ['Educação', ['ESCOLA', 'COLEGIO', 'FACULDADE', 'UNIVERSIDADE', 'CURSO', 'UDEMY', 'ALURA', 'LIVRARIA']],
  ['Vestuário/Beleza', ['RENNER', 'RIACHUELO', 'C&A', 'CEA ', 'ZARA', 'SHEIN', 'CENTAURO', 'NETSHOES', 'BOTICARIO', 'NATURA', 'SALAO', 'BARBEARIA', 'SEPHORA']],
  ['Casa/Utilidades', ['SHOPEE', 'MERCADOLIVRE', 'MERCADOL', 'MOBLY', 'TEMU', 'LAVANDERIA', 'MAGALU', 'MAGAZINE LUIZA', 'CASAS BAHIA', 'LEROY', 'TOKSTOK']],
  ['Lazer', ['TICKETMASTER', 'INGRESSO', 'MULTIPLEX', 'CINEMA', 'CINEMARK', 'SYMPLA', 'SHOW', 'PARQUE', 'STEAM', 'PLAYSTATION', 'XBOX', 'HOTEL', 'AIRBNB', 'BOOKING']],
];
// Categoria da Pluggy (quando vier) → categoria do app
const MAPA_PLUGGY = [
  ['Combustível', ['gas station', 'fuel', 'combust']],
  ['Farmácia/Saúde', ['pharmac', 'health', 'farmac', 'saúde', 'saude']],
  ['Restaurante/Delivery', ['food delivery', 'eating out', 'restaurant', 'delivery']],
  ['Mercado', ['groceries', 'supermarket', 'mercado']],
  ['Assinaturas', ['streaming', 'digital service', 'subscription']],
  ['Contas da casa', ['utilities', 'electricity', 'water', 'telecom', 'internet']],
  ['Carro', ['parking', 'toll', 'vehicle', 'automotive']],
  ['Educação', ['education']],
  ['Vestuário/Beleza', ['clothing', 'beauty']],
  ['Transporte', ['taxi', 'ride', 'transport']],
  ['Lazer', ['leisure', 'entertainment', 'travel', 'tourism']],
];
const re = p => { try { return new RegExp(p, 'i'); } catch (e) { return null; } };
export function categorizar(D, catPluggy, regrasEspaco) {
  for (const r of regrasEspaco || []) if (r.acao === 'categoria' && r.categoria && re(r.padrao) && re(r.padrao).test(D)) return r.categoria;
  for (const [cat, palavras] of REGRAS_CATEGORIA) if (palavras.some(p => D.indexOf(p) !== -1)) return cat;
  const c = String(catPluggy || '').toLowerCase();
  if (c) for (const [cat, chaves] of MAPA_PLUGGY) if (chaves.some(k => c.indexOf(k) !== -1)) return cat;
  return 'Outros';
}

// Saídas da conta corrente que não são despesa (as com nome de pessoa ficam em pluggy_regras)
const CC_IGNORAR = /PAGAMENTO FATURA|PAGAMENTO EFETUADO|NU PAGAMENTOS|APLICA[CÇ]|RESGATE|\bCDB\b|INVESTIMENTO|POUPAN|TESOURO|PORQUINHO|CAIXINHA/;
const PROVISORIO_RE = /ainda não detalhad|outros lançamentos da fatura/i;
const PAGAMENTO_FATURA = /PAGAMENTO|PGTO|PAG FATURA|PAGTO/i;
const ehCartao = forma => /^Cartão /.test(String(forma || ''));

// ---------------------------------------------------------------- o plano
// dados: { itens, cartoes, lancamentos, compras, categorias, receitas_fixas, pluggy_regras }
// pluggy: { [item_id]: { item, contas: [{ conta, bills: [], transacoes: [] }] } } (ou { erro })
// devolve { inserir, apagar, atualizar, compras, itens, relatorio, resumo }
export function planejar(dados, pluggy, hoje) {
  const regrasEsp = (dados.pluggy_regras || []).slice().sort((a, b) => (a.ordem || 0) - (b.ordem || 0));
  const cicloPadrao = Object.fromEntries((dados.categorias || []).map(c => [c.nome, c.ciclo_padrao]));
  const cicloDe = (tipo, cat) => {
    if (tipo === 'Receita') return 'Receita';
    const c = cicloPadrao[cat];
    return c && c !== 'Receita' ? c : 'A classificar';
  };
  const L = (dados.lancamentos || []).map(l => Object.assign({}, l, { valor: +l.valor }));
  const porPluggy = new Map(L.filter(l => l.pluggy_id).map(l => [String(l.pluggy_id), l]));
  const cartaoDe = Object.fromEntries((dados.cartoes || []).map(c => [c.nome, { fech: +c.dia_fechamento || 0, venc: +c.dia_vencimento || 0 }]));
  const compras = (dados.compras || []).map(c => Object.assign({}, c, { valor_parcela: +c.valor_parcela }));
  const plano = { inserir: [], apagar: [], atualizar: [], compras: [], itens: [], relatorio: [], resumo: {} };
  const desdeDe = it => it.importar_desde || (it.controlar_desde ? it.controlar_desde + '-01' : null);
  const itens = dados.itens || [];
  const mesMin = itens.map(desdeDe).filter(Boolean).map(mesDe).sort()[0] || mesDe(hoje);

  // compra parcelada a que uma parcela pertence (para o app não contar a parcela duas vezes)
  const compraDa = (x, mes) => compras.find(c => c.forma === x.forma && Math.abs(c.valor_parcela - x.valor) < 0.011 && PREFIXO(c.descricao) === PREFIXO(x.desc) &&
    mes >= c.primeira_fatura && mes <= somaMes(c.primeira_fatura, (+c.parcelas || 1) - 1));
  const linha = (x, extra) => {
    const p = /^(\d+)\/(\d+)$/.exec(x.parcela || ''), cp = x.mes && ehCartao(x.forma) ? compraDa(x, x.mes) : null;
    return Object.assign({
      data: x.data, descricao: String(x.desc || x.cat).slice(0, 200), categoria: x.cat, tipo: x.tipo, forma: x.forma, responsavel: x.resp,
      valor: r2(x.valor), fatura: ehCartao(x.forma) ? x.mes : null, competencia: x.mes || mesDe(x.data),
      parcela_num: p ? +p[1] : null, parcela_total: p ? +p[2] : null, compra_id: cp ? cp.id : null,
      ciclo: x.ciclo || cicloDe(x.tipo, x.cat), origem: 'banco', pluggy_id: String(x.id),
    }, extra || {});
  };

  // ======================================================== 1) cartões
  const grupos = {}, novasParcelas = [];
  const formasCartao = new Set();
  // Parcela de referência de cada compra parcelada: a fatura de uma parcela já conhecida (lançada antes, ou
  // confirmada numa fatura do banco). As outras parcelas da mesma compra vêm em sequência a partir dela.
  // Caso real de 12/12/2026 (Inter, compra em 6x de 09/12): a 1/6 estava em jan/27, mas as parcelas futuras
  // chegaram com uma data que levava a 2/6 para mar/27, e a previsão pulava fevereiro.
  const chaveParc = (forma, desc, valor, compra, n) => forma + '|' + PREFIXO(desc) + '|' + (+valor).toFixed(2) + '|' + compra + '|' + n;
  const ancora = new Map();
  L.forEach(l => { if (l.parcela_num && l.parcela_total > 1 && l.competencia && ehCartao(l.forma)) ancora.set(chaveParc(l.forma, l.descricao, l.valor, l.data, l.parcela_total), { k: +l.parcela_num, mes: l.competencia }); });
  for (const it of itens) {   // parcelas já em uma fatura do banco valem mais que as lançadas antes
    const p = pluggy[it.item_id];
    if (!p || p.erro || !ehCartao(it.forma)) continue;
    for (const { conta, bills, transacoes } of p.contas) {
      if (conta.type !== 'CREDIT') continue;
      const venc = Object.fromEntries((bills || []).map(b => [b.id, b.dueDate]));
      for (const t of transacoes || []) {
        const m = t.creditCardMetadata || {}, k = Number(m.installmentNumber) || 0, n = Number(m.totalInstallments) || 0;
        if (!(n > 1 && k && t.status === 'POSTED' && m.billId && venc[m.billId])) continue;
        const desc = String(t.description || t.descriptionRaw || '').replace(/\s{2,}/g, ' ').trim();
        ancora.set(chaveParc(it.forma, desc, Math.abs(Number(t.amount)), m.purchaseDate ? dataLocal(m.purchaseDate) : dataLocal(t.date), n), { k, mes: mesDe(dataLocal(venc[m.billId])) });
      }
    }
  }
  for (const it of itens) {
    const p = pluggy[it.item_id];
    if (!p || p.erro || !ehCartao(it.forma)) continue;
    formasCartao.add(it.forma);
    const forma = it.forma, fv = cartaoDe[forma] || { fech: 0, venc: 0 };
    const aberta = faturaMes(hoje, fv.fech, fv.venc);
    for (const { conta, bills, transacoes } of p.contas) {
      if (conta.type !== 'CREDIT') continue;
      const venc = Object.fromEntries((bills || []).map(b => [b.id, b.dueDate]));
      for (const t of transacoes || []) {
        const valor = Number(t.amount);
        if (!valor) continue;
        const desc = String(t.description || t.descriptionRaw || '').replace(/\s{2,}/g, ' ').trim();
        if (valor < 0 && PAGAMENTO_FATURA.test(desc)) continue;
        const m = t.creditCardMetadata || {};
        const k = Number(m.installmentNumber) || 0, n = Number(m.totalInstallments) || 0;
        const d = dataLocal(t.date), pd = m.purchaseDate ? dataLocal(m.purchaseDate) : null;
        let mes, confirmada = false;
        if (t.status === 'POSTED' && m.billId && venc[m.billId]) { mes = mesDe(dataLocal(venc[m.billId])); confirmada = true; }
        else {
          // parcelas do Inter vêm com a data da compra: a parcela k vai para (fatura da compra + k − 1)
          mes = n > 1 && k > 1 && pd && d === pd ? somaMes(faturaMes(pd, fv.fech, fv.venc), k - 1) : faturaMes(d, fv.fech, fv.venc);
          const a = n > 1 && k ? ancora.get(chaveParc(forma, desc, Math.abs(valor), pd || d, n)) : null;
          if (a) mes = somaMes(a.mes, k - a.k);   // em sequência com a parcela já conhecida da mesma compra
          // fatura fechada mas ainda não vencida continua valendo; só a já vencida passa para a aberta
          if (mes < aberta && mes + '-' + pad(Math.min(fv.venc || 28, 28)) < hoje) mes = aberta;
        }
        const ja = porPluggy.get(String(t.id));
        if (ja) mes = ja.competencia;   // já lançada: fica na fatura em que está
        const x = { id: t.id, data: pd || d, desc, cat: categorizar(desc.toUpperCase(), t.category, regrasEsp), tipo: valor < 0 ? 'Estorno' : 'Despesa',
          forma, resp: 'Casal', valor: Math.abs(valor), parcela: n > 1 && k >= 1 ? k + '/' + n : '', mes, confirmada };
        if (mes > aberta) {   // parcela de fatura futura → previsão (compras), não lançamento
          if (n > 1 && pd && mesDe(pd) >= mesMin) novasParcelas.push(x);
          continue;
        }
        if (mes < mesMin) continue;   // antes do período controlado
        const g = forma + '|' + mes;
        if (!grupos[g]) grupos[g] = { forma, mes, itens: [], fechada: true };
        grupos[g].itens.push(x);
        if (!confirmada) grupos[g].fechada = false;
      }
    }
  }
  // o que já está nas tabelas, por cartão + fatura
  const naTabela = {};
  L.forEach(l => { if (formasCartao.has(l.forma)) (naTabela[l.forma + '|' + l.competencia] = naTabela[l.forma + '|' + l.competencia] || []).push(l); });
  const sinal = x => (x.tipo === 'Estorno' ? -1 : 1) * x.valor;
  const parcelaDe = l => (l.parcela_num ? l.parcela_num + '/' + l.parcela_total : '');
  let trocados = 0;
  Object.keys(grupos).sort().forEach(gk => {
    const g = grupos[gk], pl = naTabela[gk] || [];
    const manuais = pl.filter(l => !l.pluggy_id), comId = pl.filter(l => l.pluggy_id);
    const totP = g.itens.reduce((s, x) => s + sinal(x), 0), totS = pl.reduce((s, l) => s + sinal(l), 0);
    let acao;
    if (manuais.length) {
      const reais = manuais.filter(l => !PROVISORIO_RE.test(l.descricao));
      const idsBanco = new Set(g.itens.map(x => String(x.id)));
      const ficam = new Set(comId.filter(l => idsBanco.has(String(l.pluggy_id))).map(l => String(l.pluggy_id)));   // já vieram do banco e continuam lá
      const novos = g.itens.filter(x => !ficam.has(String(x.id))), livres = novos.slice(), cicloDoManual = new Map();
      const casadas = reais.filter(r => {
        const i = livres.findIndex(x => Math.abs(x.valor - r.valor) < 0.011 && x.tipo === r.tipo &&
          (parcelaDe(r) && x.parcela ? parcelaDe(r) === x.parcela : diasEntre(x.data, r.data) <= 7));
        if (i < 0) return false;
        if (r.ciclo && r.ciclo !== 'A classificar') cicloDoManual.set(livres[i], r.ciclo);   // a escolha do casal não se perde
        livres.splice(i, 1); return true;
      }).length;
      const bateTotal = g.fechada && Math.abs(totP - totS) < 0.05;
      if (casadas === reais.length || bateTotal) {
        acao = 'Substituída pelo banco (' + casadas + '/' + reais.length + ' manuais conferidas' + (bateTotal ? ', total confere' : '') + ')';
        // só saem os manuais e o que sumiu do banco; as linhas do banco que continuam ficam como estão (ciclo e edições do casal)
        pl.forEach(l => { if (!l.pluggy_id || !ficam.has(String(l.pluggy_id))) { plano.apagar.push(l.id); trocados++; } });
        novos.forEach(x => plano.inserir.push(linha(Object.assign({}, x, { ciclo: cicloDoManual.get(x) || null }))));
      } else acao = 'Mantida manual: ' + (reais.length - casadas) + ' lançamento(s) manuais ainda não aparecem no banco';
    } else {
      const ids = new Set(g.itens.map(x => String(x.id))), existentes = new Set(comId.map(l => String(l.pluggy_id)));
      let rem = 0, add = 0;
      comId.forEach(l => {   // sumiu do banco: fatura fechada, ou pendente que virou confirmada com outro id (mesmo valor, até 4 dias)
        if (ids.has(String(l.pluggy_id))) return;
        const trocada = g.fechada || g.itens.some(x => !existentes.has(String(x.id)) && x.tipo === l.tipo && Math.abs(x.valor - l.valor) < 0.011 && diasEntre(x.data, l.data) <= 4);
        if (trocada) { plano.apagar.push(l.id); rem++; }
      });
      g.itens.forEach(x => { if (!existentes.has(String(x.id))) { plano.inserir.push(linha(x)); add++; } });
      trocados += rem;
      acao = add || rem ? '+' + add + ' novo(s)' + (rem ? ', −' + rem + ' trocado(s) pela versão confirmada' : '') : 'Em dia';
    }
    plano.relatorio.push({ cartao: g.forma, fatura: g.mes, situacao: g.fechada ? 'Fechada' : 'Aberta', itens: g.itens.length, totalBanco: r2(totP), totalApp: r2(totS), manuais: manuais.length, acao });
  });
  // parcelas futuras novas → compras (como registrarParcelas_)
  const gp = {};
  novasParcelas.forEach(x => {
    const k = x.forma + '|' + x.desc + '|' + x.valor.toFixed(2);
    if (!gp[k]) gp[k] = { descricao: x.desc, forma: x.forma, valor_parcela: r2(x.valor), primeira_fatura: x.mes, parcelas: 0, categoria: x.cat, ciclo: cicloDe('Despesa', x.cat) };
    gp[k].parcelas++;
    if (x.mes < gp[k].primeira_fatura) gp[k].primeira_fatura = x.mes;
  });
  Object.values(gp).forEach(c => {
    const existe = compras.some(e => e.forma === c.forma && Math.abs(e.valor_parcela - c.valor_parcela) < 0.011 && PREFIXO(e.descricao) === PREFIXO(c.descricao));
    if (!existe) { c.parcelas = Math.min(c.parcelas, 48); plano.compras.push(c); compras.push(c); }
  });

  // ======================================================== 2) receitas previstas (mês atual e próximo)
  const agenda = (dados.receitas_fixas || []).filter(r => r.ativa !== false && +r.valor > 0);
  const temReceita = new Set(L.filter(l => l.tipo === 'Receita').map(l => String(l.descricao).replace(/ \(previsto\)$/, '') + '|' + l.competencia));
  const previstas = [];
  for (let k = 0; k <= 1; k++) {
    const m = somaMes(mesDe(hoje), k);
    agenda.forEach(a => {
      if (temReceita.has(a.descricao + '|' + m)) return;
      const resp = /ela\)/i.test(a.categoria || '') ? 'Ela' : /ele\)/i.test(a.categoria || '') ? 'Ele' : 'Casal';
      const p = { id: 'novo-prev-' + previstas.length, data: m + '-' + pad(Math.min(+a.dia || 1, ultimoDia(m))), descricao: a.descricao + ' (previsto)', categoria: a.categoria || 'Outras receitas',
        tipo: 'Receita', forma: 'Pix/Conta', responsavel: resp, valor: r2(+a.valor), competencia: m, ciclo: 'Receita', origem: 'previsto', receita_fixa_id: a.id || null };
      previstas.push(p); temReceita.add(a.descricao + '|' + m);
    });
  }

  // ======================================================== 3) conta corrente
  const ids = new Set(porPluggy.keys());
  const usadas = new Set();   // linhas de previsão ou manuais já casadas nesta rodada
  let novasCC = 0;
  const pessoasComConta = itens.map(i => String(i.pessoa || '').trim().toUpperCase()).filter(Boolean);
  for (const it of itens) {
    const p = pluggy[it.item_id];
    if (!p || p.erro) continue;
    const resp = it.responsavel || 'Casal', desde = desdeDe(it);
    const dono = String(it.pessoa || '').trim().toUpperCase();
    const agItem = agenda.filter(a => { const q = String(a.pessoa || '').toUpperCase(); return dono ? q.includes(dono) : !pessoasComConta.some(x => q.includes(x)); });
    for (const { conta, transacoes } of p.contas) {
      if (conta.type === 'CREDIT') continue;
      for (const t of transacoes || []) {
        if (t.status && t.status !== 'POSTED') continue;
        const d = dataLocal(t.date);
        if (desde && d < desde) continue;
        const amt = Number(t.amount), desc = String(t.description || ''), D = desc.toUpperCase();
        if (!amt || ids.has(String(t.id))) continue;
        if (!(t.type === 'DEBIT' || amt < 0)) {   // crédito: só o que é salário conhecido
          const r = casarReceita(t, d, D, agItem, resp);
          if (r) { ids.add(String(t.id)); plano.relatorio.push({ conta: conta.name || '', data: d, descricao: desc, valor: Math.abs(amt), acao: 'receita: ' + r }); }
          continue;
        }
        const valor = Math.abs(amt);
        let cat, descr = desc, forma = /COMPRA (NO )?D[EÉ]BITO|PIX/.test(D) ? 'Pix/Conta' : 'Boleto';
        const ign = regrasEsp.find(r => r.acao === 'ignorar' && re(r.padrao) && re(r.padrao).test(D));
        if (ign || CC_IGNORAR.test(D) || (/same person/i.test(String(t.category || '')) && /PIX|TRANSF|TED|DOC/.test(D))) {
          plano.relatorio.push({ conta: conta.name || '', data: d, descricao: desc, valor: -valor, acao: 'ignorado' }); continue;
        }
        const fx = regrasEsp.find(r => r.acao === 'fixa' && re(r.padrao) && re(r.padrao).test(D));
        if (fx) { cat = fx.categoria || 'Outros'; descr = fx.descricao || desc; if (fx.forma) forma = fx.forma; }
        else {
          descr = desc.replace(/^(Pix enviado|Pagamento de Pix QR Code|Compra (no )?d[ée]bito|Pagamento de T[íi]tulo|Pagamento de conta|D[ée]bito autom[áa]tico)\s*-?\s*/i, '').replace(/\s{2,}.*$/, '').trim() || desc;
          if (/^(PIX ENVIADO|PAGAMENTO DE PIX)/.test(D)) descr = 'Pix - ' + descr;
          cat = /^PIX/.test(D) ? categorizar(D, '', regrasEsp) : categorizar(D, t.category, regrasEsp);
        }
        ids.add(String(t.id));
        plano.inserir.push(linha({ id: t.id, data: d, desc: descr, cat, tipo: 'Despesa', forma, resp, valor }));
        novasCC++;
        plano.relatorio.push({ conta: conta.name || '', data: d, descricao: desc, valor: -valor, acao: 'novo', categoria: cat });
      }
    }
  }
  // Crédito do salário: substitui a previsão mais próxima (até 10 dias); sem previsão, confirma o
  // "Recebi" lançado à mão (até 12 dias, mesmo valor primeiro); senão lança como receita.
  function casarReceita(t, dt, D, ag, resp) {
    const regras = ag.filter(a => a.padrao && D.indexOf(String(a.padrao).toUpperCase()) >= 0);
    if (!regras.length) return null;
    const v = r2(Math.abs(Number(t.amount)));
    const nomes = new Set(regras.map(a => a.descricao));
    let melhor = null;
    [...L.filter(l => l.origem === 'previsto'), ...previstas].forEach(l => {
      if (usadas.has(l.id) || l.tipo !== 'Receita') return;
      const base = String(l.descricao).replace(/ \(previsto\)$/, '');
      if (!nomes.has(base)) return;
      const dist = diasEntre(l.data, dt);
      if (dist <= 10 && (!melhor || dist < melhor.dist)) melhor = { l, dist, base };
    });
    const mud = (l, campos) => {
      usadas.add(l.id);
      const nova = previstas.indexOf(l);
      if (nova >= 0) Object.assign(l, campos);   // previsão criada nesta rodada: já entra realizada
      else plano.atualizar.push({ id: l.id, campos });
    };
    if (melhor) {
      mud(melhor.l, { data: dt, descricao: melhor.base, valor: v, competencia: mesDe(dt), pluggy_id: String(t.id), origem: 'banco' });
      return 'substituiu a previsão (' + melhor.base + ': previsto ' + melhor.l.valor + ')';
    }
    const cats = new Set(regras.map(a => a.categoria));
    let man = null;
    L.forEach(l => {
      if (usadas.has(l.id) || l.tipo !== 'Receita' || l.pluggy_id || l.origem === 'previsto' || !cats.has(l.categoria)) return;
      const d0 = diasEntre(l.data, dt); if (d0 > 12) return;
      const dd = d0 - (Math.abs(l.valor - v) < 0.01 ? 100 : 0);
      if (!man || dd < man.dist) man = { l, dist: dd };
    });
    if (man) {
      mud(man.l, { data: dt, valor: v, competencia: mesDe(dt), pluggy_id: String(t.id), origem: 'banco' });
      return 'confirmou o lançado à mão (' + man.l.descricao + ': ' + man.l.valor + ' → ' + v + ')';
    }
    const a0 = regras.slice().sort((x, y) => Math.abs((+x.dia || 1) - dia(dt)) - Math.abs((+y.dia || 1) - dia(dt)))[0];
    plano.inserir.push(linha({ id: t.id, data: dt, desc: a0.descricao, cat: a0.categoria || 'Outras receitas', tipo: 'Receita', forma: 'Pix/Conta', resp, valor: v }, { receita_fixa_id: a0.id || null }));
    return 'lançada sem previsão (' + a0.descricao + ')';
  }
  previstas.forEach(p => { const x = Object.assign({}, p); delete x.id; if (!x.pluggy_id) x.pluggy_id = null; plano.inserir.push(Object.assign({ fatura: null, parcela_num: null, parcela_total: null, compra_id: null }, x)); });

  // ======================================================== 4) saúde de cada conexão
  for (const it of itens) {
    const p = pluggy[it.item_id];
    if (!p || p.erro) { plano.itens.push({ item_id: it.item_id, campos: { mensagem: 'ERRO — ' + ((p && p.erro) || 'sem resposta do banco') } }); continue; }
    const i = p.item || {};
    plano.itens.push({ item_id: it.item_id, campos: { status: i.status || null, detalhe: i.executionStatus || null, lido_em: i.lastUpdatedAt || null, proxima_leitura: i.nextAutoSyncAt || null } });
  }
  const lancados = plano.inserir.filter(l => l.origem === 'banco').length;
  plano.resumo = { lancados, previstas: previstas.filter(p => p.origem === 'previsto').length, trocados, contaCorrente: novasCC, receitasCasadas: plano.atualizar.length, comprasNovas: plano.compras.length };
  return plano;
}

// ---------------------------------------------------------------- Pluggy
// cliente mínimo da API (POST /auth, GET com X-API-KEY); fetch vem de fora para os testes
export function clientePluggy(clientId, clientSecret, buscar) {
  const API = 'https://api.pluggy.ai';
  let chave = null;
  const pedir = async (url, op) => {
    const r = await buscar(url, op);
    const txt = await r.text();
    if (r.status !== 200) throw new Error('Pluggy respondeu ' + r.status + ' em ' + url.split('?')[0].replace(API, '') + ': ' + txt.slice(0, 200));
    return JSON.parse(txt);
  };
  const get = async caminho => {
    if (!chave) chave = (await pedir(API + '/auth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ clientId, clientSecret }) })).apiKey;
    return pedir(/^https?:/.test(caminho) ? caminho : API + caminho, { headers: { 'X-API-KEY': chave } });
  };
  async function transacoes(contaId, desde) {
    const base = '/v2/transactions', q = '?accountId=' + encodeURIComponent(contaId) + '&dateFrom=' + encodeURIComponent(desde + 'T00:00:00.000Z');
    let url = base + q; const todas = [];
    for (let pagina = 0; pagina < 50 && url; pagina++) {
      const resp = await get(url);
      (resp.results || []).forEach(t => todas.push(t));
      const next = resp.next;
      if (!next) break;
      url = /^https?:/.test(next) ? next : next.charAt(0) === '?' ? base + next : base + q + '&after=' + encodeURIComponent(next);
    }
    return todas;
  }
  return { get, transacoes };
}

// Lê da Pluggy tudo o que planejar() precisa, conexão por conexão (uma com erro não para as outras)
export async function lerPluggy(cliente, itens, hoje) {
  const [a, m] = hoje.split('-').map(Number), d = new Date(Date.UTC(a - 1, m - 2, 1));
  const desdeCartao = d.toISOString().slice(0, 10);   // ~13 meses: pega parcelas antigas
  const out = {};
  for (const it of itens) {
    try {
      const item = await cliente.get('/items/' + encodeURIComponent(it.item_id));
      const contas = (await cliente.get('/accounts?itemId=' + encodeURIComponent(it.item_id))).results || [];
      const lista = [];
      for (const conta of contas) {
        if (conta.type === 'CREDIT') {
          if (!ehCartao(it.forma)) continue;
          let bills = [];
          try { bills = (await cliente.get('/bills?accountId=' + encodeURIComponent(conta.id))).results || []; } catch (e) { /* sem faturas: calcula pelo fechamento */ }
          lista.push({ conta, bills, transacoes: await cliente.transacoes(conta.id, desdeCartao) });
        } else {
          const desde = it.importar_desde || (it.controlar_desde ? it.controlar_desde + '-01' : hoje);
          lista.push({ conta, bills: [], transacoes: await cliente.transacoes(conta.id, desde) });
        }
      }
      out[it.item_id] = { item, contas: lista };
    } catch (e) { out[it.item_id] = { erro: e.message || String(e) }; }
  }
  return out;
}

// ---------------------------------------------------------------- banco (cliente supabase-js com a chave do servidor)
const q = async p => { const r = await p; if (r.error) throw new Error(r.error.message); return r.data; };
const TABELAS = ['cartoes', 'lancamentos', 'compras', 'categorias', 'receitas_fixas', 'pluggy_regras'];
export async function lerEspaco(db, espacoId) {
  const todas = async t => { const out = []; for (let de = 0; ; de += 1000) { const d = await q(db.from(t).select('*').eq('espaco_id', espacoId).range(de, de + 999)); out.push(...d); if (d.length < 1000) return out; } };
  const dados = { itens: await q(db.from('pluggy_itens').select('*').eq('espaco_id', espacoId)) };
  for (const t of TABELAS) dados[t] = await todas(t);
  return dados;
}

export async function aplicar(db, espacoId, plano, agora) {
  const e = { espaco_id: espacoId };
  if (plano.compras.length) await q(db.from('compras').insert(plano.compras.map(c => Object.assign({}, e, c))));
  for (let i = 0; i < plano.apagar.length; i += 200) await q(db.from('lancamentos').delete().eq('espaco_id', espacoId).in('id', plano.apagar.slice(i, i + 200)));
  for (const u of plano.atualizar) await q(db.from('lancamentos').update(u.campos).eq('espaco_id', espacoId).eq('id', u.id));
  if (plano.inserir.length) await q(db.from('lancamentos').insert(plano.inserir.map(l => Object.assign({}, e, l))));
  const r = plano.resumo;
  const paradas = plano.relatorio.filter(x => /^Mantida manual/.test(x.acao || '')).map(x => x.cartao.replace(/^Cartão\s+/, '') + ' ' + x.fatura.slice(5) + '/' + x.fatura.slice(2, 4));
  const msg = 'OK — ' + r.lancados + ' lançado(s) do banco, ' + r.trocados + ' substituído(s), ' + r.previstas + ' receita(s) prevista(s)'
    + (paradas.length ? '. Atenção: a fatura ' + paradas.join(', ') + ' tem lançamento feito à mão que o banco não mostra; as compras novas dela só entram quando ele aparecer ou for excluído' : '');
  for (const it of plano.itens) await q(db.from('pluggy_itens').update(Object.assign({ ultima_sync: agora.toISOString(), mensagem: msg }, it.campos)).eq('espaco_id', espacoId).eq('item_id', it.item_id));
  return msg;
}

// Uma rodada completa para um espaço. aplicarMudancas = false: só mostra o que faria (como testeV2).
export async function sincronizarEspaco({ db, cliente, espacoId, agora = new Date(), aplicarMudancas = true }) {
  const hoje = hojeSP(agora);
  const dados = await lerEspaco(db, espacoId);
  if (!dados.itens.length) return { ok: true, msg: 'sem conexões', resumo: null };
  const pluggy = await lerPluggy(cliente, dados.itens, hoje);
  const plano = planejar(dados, pluggy, hoje);
  const msg = aplicarMudancas ? await aplicar(db, espacoId, plano, agora) : 'TESTE (nada gravado)';
  return { ok: true, msg, resumo: plano.resumo, relatorio: plano.relatorio };
}
