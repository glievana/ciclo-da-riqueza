'use strict';
// ================================================================ CÁLCULOS DO CICLO (fora da planilha)
// Os mesmos números que as fórmulas da planilha modelo calculam (abas Ciclo, Painel, Cartões, Previsão
// e Investimentos), agora em JavaScript, a partir das tabelas do Supabase (supabase/dados.sql).
// montarDados() devolve o mesmo formato que buscar() recebe da planilha (j.dados), para as telas
// não mudarem. Cada regra diz de qual fórmula veio. Testes: testes/calculos.test.mjs.
//
// Funciona no navegador (window.CicloCalc) e no Node (module.exports).
(function (raiz) {
  const pad = n => String(n).padStart(2, '0');
  const r2 = v => Math.round((+v || 0) * 100) / 100;
  const num = v => (v == null || v === '' ? 0 : +v);
  const mesDe = d => String(d).slice(0, 7);
  const somaMes = (k, n) => { const [a, m] = k.split('-').map(Number), d = new Date(a, m - 1 + n, 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
  const soma = (xs, f) => xs.reduce((s, x) => s + f(x), 0);

  const CICLOS = ['Receita', 'Padrão de vida', 'Investimento', 'Alavancagem', 'Eu mereço', 'A classificar', 'Fora do ciclo'];
  const FORMAS_FIXAS = ['Pix/Conta', 'Débito automático', 'Boleto', 'Dinheiro'];
  // Aba Listas da planilha modelo (colunas M e N), mais as categorias que o app usa e a planilha não tinha.
  const CICLO_PADRAO = {
    Mercado: 'Padrão de vida', 'Farmácia/Saúde': 'Padrão de vida', Combustível: 'Padrão de vida', Carro: 'Padrão de vida', Transporte: 'Padrão de vida',
    Moradia: 'Padrão de vida', 'Contas da casa': 'Padrão de vida', 'Casa/Utilidades': 'Padrão de vida', 'Restaurante/Delivery': 'Eu mereço', Lazer: 'Eu mereço',
    Assinaturas: 'Padrão de vida', 'Vestuário/Beleza': 'Eu mereço', Educação: 'Padrão de vida', Presentes: 'Eu mereço', Empréstimos: 'Padrão de vida', Pets: 'Padrão de vida',
    Filhos: 'Padrão de vida', 'Impostos/Doações': 'Padrão de vida', Outros: 'A classificar', Eletrônicos: 'Eu mereço', Investimentos: 'Investimento',
    'Salário (ele)': 'Receita', 'Salário (ela)': 'Receita', '13º/Férias': 'Receita', 'Outras receitas': 'Receita',
  };
  const RECEITAS_PADRAO = ['Salário (ele)', 'Salário (ela)', '13º/Férias', 'Outras receitas'];
  const UBER = 'Uber/99';   // linha "Uber/99" da aba Previsão

  // ---------------------------------------------------------------- regras de cada lançamento
  // Lançamentos!J (competência): mês da fatura, se informado; senão, no cartão com fechamento,
  // o mês da compra + 1 se a compra foi no dia do fechamento ou depois + 1 se o vencimento cai
  // no mesmo dia ou antes do fechamento (vence no mês seguinte); fora do cartão, o mês da data.
  function competencia(l, cartoes) {
    if (l.fatura) return mesDe(l.fatura);
    const c = (cartoes || []).find(x => x.nome === l.forma), k = mesDe(l.data);
    const fech = c ? num(c.dia_fechamento) : 0;
    if (!(fech > 0)) return k;
    const dia = +String(l.data).slice(8, 10);
    return somaMes(k, (dia >= fech ? 1 : 0) + (num(c.dia_vencimento) <= fech ? 1 : 0));
  }
  // Lançamentos!N (status): "A realizar" se a competência é depois do mês atual, a data é depois
  // de hoje ou é uma previsão (na planilha, ID Pluggy começando com PREV-); senão "Realizado".
  function status(l, comp, mesAtual, hojeData) {
    return comp > mesAtual || String(l.data) > hojeData || l.origem === 'previsto' ? 'A realizar' : 'Realizado';
  }
  // Lançamentos!O (ciclo usado): receita é sempre Receita; senão o ciclo gravado.
  // (No Supabase o ciclo é gravado na hora de lançar, já com o padrão da categoria.)
  const cicloUsado = l => (l.tipo === 'Receita' ? 'Receita' : l.ciclo || 'A classificar');
  // Lançamentos!K (valor com sinal): despesa negativa; receita e estorno positivos.
  // "Despesa líquida" = despesa − estorno (a forma usada em todas as somas de despesa).
  const desp = l => (l.tipo === 'Despesa' ? l.valor : l.tipo === 'Estorno' ? -l.valor : 0);

  // Meses que faltam lançar de cada compra parcelada (aba Cartões, "Parcelamentos em aberto"):
  // o calendário sai da compra (primeira fatura + nº de parcelas), nunca do texto "1/10".
  function parcelasAbertas(compra, lancs) {
    const lancadas = new Set(lancs.filter(l => l.compra_id === compra.id).map(l => l.comp));
    return Array.from({ length: num(compra.parcelas) }, (_, i) => somaMes(compra.primeira_fatura, i)).filter(m => !lancadas.has(m));
  }

  // ---------------------------------------------------------------- o painel inteiro
  // fonte: linhas das tabelas (config, cartoes, compras, lancamentos, previsao, investimentos,
  // corridas, categorias, contas_fixas, receitas_fixas, regras, pluggy_itens).
  // opcoes.hoje: 'AAAA-MM-DDTHH:MM' (padrão: agora). opcoes.inicio: primeiro dos 12 meses.
  function montarDados(fonte, opcoes) {
    opcoes = opcoes || {};
    const agora = opcoes.hoje ? String(opcoes.hoje) : (() => { const d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + 'T' + pad(d.getHours()) + ':' + pad(d.getMinutes()); })();
    const hojeData = agora.slice(0, 10), mesAtual = agora.slice(0, 7), anoAtual = agora.slice(0, 4);
    const cfg = fonte.config || {};
    const cartoes = (fonte.cartoes || []).filter(c => c.ativo !== false).slice().sort((a, b) => num(a.ordem) - num(b.ordem));
    const nomesCartao = new Set(cartoes.map(c => c.nome));
    const meta = cfg.meta != null ? +cfg.meta : 0.10;
    const aporteMin = num(cfg.aporte_min), aporteMax = num(cfg.aporte_max);
    const inicio = opcoes.inicio || cfg.mes_inicial || somaMes(mesAtual, -3);
    const meses = Array.from({ length: 12 }, (_, i) => somaMes(inicio, i));
    const futuro = m => m > mesAtual;

    // lançamentos já com competência, status e ciclo usado
    const L = (fonte.lancamentos || []).map(l => {
      const x = Object.assign({}, l, { valor: num(l.valor), data: String(l.data).slice(0, 10) });
      x.comp = x.competencia || competencia(x, cartoes);
      x.status = status(x, x.comp, mesAtual, hojeData);
      x.cicloUsado = cicloUsado(x);
      return x;
    });
    const doMes = m => L.filter(l => l.comp === m);
    const real = m => doMes(m).filter(l => l.status === 'Realizado');
    const aReal = m => doMes(m).filter(l => l.status === 'A realizar');

    // categorias: tabela do espaço, senão a lista padrão
    const cats = fonte.categorias && fonte.categorias.length ? fonte.categorias.filter(c => c.ativa !== false).slice().sort((a, b) => num(a.ordem) - num(b.ordem)) : null;
    const cicloPadrao = cats ? Object.fromEntries(cats.map(c => [c.nome, c.ciclo_padrao])) : Object.assign({}, CICLO_PADRAO);
    const catReceita = new Set([...(cats ? cats.filter(c => c.tipo === 'Receita').map(c => c.nome) : RECEITAS_PADRAO), UBER]);

    // aba Previsão: valor do mês, se digitado; senão a base mensal
    const prevTab = {};
    (fonte.previsao || []).forEach(p => { (prevTab[p.categoria] = prevTab[p.categoria] || {})[p.mes] = num(p.valor); });
    const prev = (cat, m) => { const t = prevTab[cat] || {}; return m in t ? t[m] : (t.base || 0); };
    const catsPrev = Object.keys(prevTab);
    const recPrevTotal = m => soma(catsPrev.filter(c => catReceita.has(c)), c => prev(c, m));                 // Previsão!11
    const recPrevista = m => recPrevTotal(m) - prev(UBER, m);                                                  // Ciclo!10
    const despPrevCats = m => soma(catsPrev.filter(c => !catReceita.has(c)), c => prev(c, m));               // Previsão!14:28

    // aba Uber e 99 (competência = mês da data) e aba Investimentos (aportes − resgates do mês)
    const uber = m => soma((fonte.corridas || []).filter(c => mesDe(c.data) === m), c => num(c.ganhos) + num(c.gorjetas));
    const invs = fonte.investimentos || [];
    const aporteAba = m => soma(invs.filter(i => mesDe(i.data) === m), i => (i.tipo === 'Aporte' ? num(i.valor) : i.tipo === 'Resgate' ? -num(i.valor) : 0));

    // ---- aba Cartões, "Fatura mês a mês": a fatura lançada substitui a previsão de parcelas
    const compras = (fonte.compras || []).map(c => Object.assign({}, c, { valor_parcela: num(c.valor_parcela), abertas: parcelasAbertas(c, L) }));
    const prevCartao = (nome, m) => soma(compras.filter(c => c.forma === nome && c.abertas.includes(m)), c => c.valor_parcela);
    const faturaMes = m => cartoes.map(c => {
      const lanc = r2(soma(doMes(m).filter(l => l.forma === c.nome), desp)), pv = r2(prevCartao(c.nome, m));
      return { nome: c.nome, lanc, prev: pv, fatura: lanc > 0 ? lanc : pv };
    });
    const cartoesMeses = meses.map(m => {
      const f = faturaMes(m), a = f[0] || { lanc: 0, prev: 0, fatura: 0 }, b = f[1] || { lanc: 0, prev: 0, fatura: 0 };
      return { mes: m, interLanc: a.lanc, interPrev: a.prev, inter: a.fatura, nuLanc: b.lanc, nuPrev: b.prev, nubank: b.fatura, total: r2(soma(f, x => x.fatura)), porCartao: f };
    });
    const totalCartoes = m => (cartoesMeses.find(c => c.mes === m) || { total: 0 }).total;
    const parcPrevistas = m => soma(cartoes, c => prevCartao(c.nome, m));

    // ---- aba Painel (um mês por vez na planilha; aqui, os 12)
    const mesesPainel = meses.map(m => {
      const recLanc = soma(doMes(m).filter(l => l.tipo === 'Receita'), l => l.valor);
      const rec = r2((recLanc > 0 ? recLanc : recPrevista(m)) + uber(m));                                   // Painel!B7
      const fora = soma(doMes(m).filter(l => !nomesCartao.has(l.forma)), desp);
      const despPrev = r2(despPrevCats(m) + totalCartoes(m));                                                // Previsão!30
      const d = r2(futuro(m) ? Math.max(totalCartoes(m) + fora, despPrev) : totalCartoes(m) + fora);       // Painel!D7
      const ap = r2(futuro(m) ? Math.max(aporteAba(m), aporteMin) : aporteAba(m));                           // Painel!F7
      const recPrev = r2(recPrevTotal(m));                                                                   // Painel!C8
      return { mes: m, rec, desp: d, aporte: ap, sobra: r2(rec - d - ap), recPrev, despPrev, sobraPrev: r2(recPrev - despPrev - aporteMin) };
    });

    // ---- aba Ciclo
    const somaCiclo = (m, c) => soma(real(m).filter(l => l.cicloUsado === c), desp);
    let seq = null, pCustoAnt = null;
    const cicloMeses = meses.map(m => {
      const aReceber = r2(soma(aReal(m).filter(l => l.tipo === 'Receita'), l => l.valor));                  // Ciclo!37
      const aPagar = r2(soma(aReal(m), desp));                                                               // Ciclo!38
      const parcelas = r2(parcPrevistas(m));                                                                 // Ciclo!39
      const fixo = { mes: m, receitaPrevista: r2(recPrevista(m)), uber: futuro(m) ? null : r2(uber(m)), aReceber, aPagar, parcelas, comprometido: r2(aPagar + parcelas) };
      const pend = doMes(m).filter(l => l.cicloUsado === 'A classificar');
      fixo.pendentes = { n: pend.length, realizado: pend.filter(l => l.status === 'Realizado').length };
      if (futuro(m)) {
        seq = null; pCustoAnt = null;
        return Object.assign(fixo, { receita: null, base: '', padrao: null, resultado: null, investimento: null, alavancagem: null, euMereco: null, aClassificar: null,
          saldoLivre: null, pCusto: null, pResultado: null, pInvestido: null, pEuMereco: null, pClassificar: null, pLivre: null, bateu: '', sequencia: null, deltaCusto: null, alerta: '' });
      }
      const recLanc = soma(real(m).filter(l => l.cicloUsado === 'Receita'), l => l.valor);                   // Ciclo!8
      const R = r2((recLanc + aReceber > 0 ? recLanc + aReceber : recPrevista(m)) + uber(m));                // Ciclo!11
      const base = aReceber > 0 ? 'lançada + a receber' : recLanc > 0 ? 'lançada' : 'prevista';             // Ciclo!12
      const padrao = r2(somaCiclo(m, 'Padrão de vida')), inv = r2(somaCiclo(m, 'Investimento') + aporteAba(m));
      const alav = r2(somaCiclo(m, 'Alavancagem')), eu = r2(somaCiclo(m, 'Eu mereço')), acl = r2(somaCiclo(m, 'A classificar'));
      const resultado = r2(R - padrao), livre = r2(resultado - inv - alav - eu - acl);
      const p = v => (R ? v / R : null);
      const pInvestido = p(inv + alav), pCusto = p(padrao);
      const bateu = R ? (pInvestido >= meta ? 'Sim' : 'Não') : '';                                         // Ciclo!31
      seq = bateu === '' ? null : bateu === 'Sim' ? (seq || 0) + 1 : 0;                                    // Ciclo!32
      const deltaCusto = pCusto != null && pCustoAnt != null ? (pCusto - pCustoAnt) * 100 : null;          // Ciclo!33 (pontos)
      pCustoAnt = pCusto;
      return Object.assign(fixo, { receita: R, base, padrao, resultado, investimento: inv, alavancagem: alav, euMereco: eu, aClassificar: acl, saldoLivre: livre,
        pCusto, pResultado: p(resultado), pInvestido, pEuMereco: p(eu), pClassificar: p(acl), pLivre: p(livre), bateu, sequencia: seq, deltaCusto,
        alerta: R && eu > inv ? 'Eu mereço acima do investimento' : '' });                                  // Ciclo!34
    });
    // Ciclo!N: acumulado do ano até o mês atual
    const doAno = cicloMeses.filter(x => x.mes.slice(0, 4) === anoAtual && x.mes <= mesAtual && x.receita != null);
    const tot = c => r2(soma(doAno, x => x[c] || 0));
    const RA = tot('receita'), pa = v => (RA ? v / RA : null);
    const acum = { rotulo: 'Acumulado ' + anoAtual, receita: RA, base: 'lançada', receitaPrevista: tot('receitaPrevista'), uber: tot('uber'), padrao: tot('padrao'),
      resultado: tot('resultado'), investimento: tot('investimento'), alavancagem: tot('alavancagem'), euMereco: tot('euMereco'), aClassificar: tot('aClassificar'),
      saldoLivre: tot('saldoLivre'), bateu: '', sequencia: doAno.length ? doAno[doAno.length - 1].sequencia : null, deltaCusto: null, alerta: '',
      aReceber: 0, aPagar: 0, parcelas: 0, comprometido: 0 };
    Object.assign(acum, { pCusto: pa(acum.padrao), pResultado: pa(acum.resultado), pInvestido: pa(acum.investimento + acum.alavancagem), pEuMereco: pa(acum.euMereco),
      pClassificar: pa(acum.aClassificar), pLivre: pa(acum.saldoLivre) });

    // ---- orçamento (Previsão por categoria) e despesa realizada por categoria (Painel, "Despesas por categoria")
    const orc = {}, gastos = {};
    meses.forEach(m => {
      orc[m] = {}; catsPrev.filter(c => !catReceita.has(c)).forEach(c => { const v = prev(c, m); if (v) orc[m][c] = r2(v); });
      const g = {}; doMes(m).filter(l => l.tipo !== 'Receita').forEach(l => { g[l.categoria] = r2((g[l.categoria] || 0) + desp(l)); });
      Object.keys(g).forEach(c => { if (!g[c]) delete g[c]; });
      if (Object.keys(g).length) gastos[m] = g;
    });

    // ---- contas fixas do mês: pagas quando há lançamento ligado a elas (conta_fixa_id) no mês
    const fixasCad = (fonte.contas_fixas || []).filter(f => f.ativa !== false).slice().sort((a, b) => num(a.ordem) - num(b.ordem));
    const fixas = {};
    meses.forEach(m => {
      fixas[m] = fixasCad.map(f => {
        const ls = doMes(m).filter(l => l.conta_fixa_id != null && String(l.conta_fixa_id) === String(f.id) && l.status === 'Realizado');
        return { nome: f.nome, cat: f.categoria, dia: f.dia, previsto: num(f.valor), pago: r2(soma(ls, desp)), dataPgto: ls.length ? ls[ls.length - 1].data : '', linhas: ls.map(l => l.id) };
      });
    });

    // ---- parcelas a realizar (só meses depois do atual) e "livres em" (primeiro mês sem parcela)
    const parcelas = compras.map(c => {
      const fut = c.abertas.filter(m => m > mesAtual); if (!fut.length) return null;
      return { desc: c.descricao, cartao: c.forma, valor: c.valor_parcela, restantes: fut.length, primeira: fut[0], ultima: fut[fut.length - 1], total: num(c.parcelas) };
    }).filter(Boolean);
    const fimParc = parcelas.reduce((a, p) => (p.ultima > a ? p.ultima : a), '');
    const livresEm = fimParc ? somaMes(fimParc, 1) : '';

    // ---- investimentos (aba Investimentos): projeção mês a mês com taxa constante
    const saldoInicial = num(cfg.investido_inicial), cdi = cfg.cdi != null ? +cfg.cdi : 0.1365, pctCdi = cfg.pct_cdi != null ? +cfg.pct_cdi : 1, ir = cfg.ir != null ? +cfg.ir : 0.15;
    const tx = Math.pow(1 + cdi * pctCdi, 1 / 12) - 1;                                                      // Investimentos!C10
    const saldos = invs.filter(i => i.tipo === 'Saldo informado').sort((a, b) => (String(a.data) < String(b.data) ? -1 : 1));
    const aportadoLiq = soma(invs, i => (i.tipo === 'Aporte' ? num(i.valor) : i.tipo === 'Resgate' ? -num(i.valor) : 0));
    const investidoHoje = r2(saldos.length ? num(saldos[saldos.length - 1].valor) : saldoInicial + aportadoLiq);   // Investimentos!M12
    const fv = (n, ap) => { let s = saldoInicial; for (let i = 0; i < n; i++) s = s * (1 + tx) + ap; return r2(s); };
    const invest = { saldoInicial, aporteMin, aporteMax, cdi, pctCdi, ir, investidoHoje, aportadoLiquido: r2(aportadoLiq),
      marcos: [['1 ano', 12], ['3 anos', 36], ['5 anos', 60], ['10 anos', 120]].map(([prazo, n]) => {
        const apMin = saldoInicial + aporteMin * n, sMin = fv(n, aporteMin), apMax = saldoInicial + aporteMax * n, sMax = fv(n, aporteMax);
        return { prazo, aportMin: r2(apMin), saldoMin: sMin, liqMin: r2(apMin + (sMin - apMin) * (1 - ir)), aportMax: r2(apMax), saldoMax: sMax, liqMax: r2(apMax + (sMax - apMax) * (1 - ir)) };
      }),
      projecao: Array.from({ length: 17 }, (_, i) => ({ mes: somaMes(inicio, i), min: fv(i, aporteMin), max: fv(i, aporteMax) })) };

    // ---- listas, extrato e fila
    const paraApp = l => {
      const c = l.compra_id ? compras.find(x => x.id === l.compra_id) : null;
      return { linha: l.id != null ? l.id : l.linha_planilha, data: l.data, desc: l.descricao, cat: l.categoria, tipo: l.tipo, forma: l.forma, resp: l.responsavel || '',
        valor: l.valor, parcela: l.parcela_num ? l.parcela_num + '/' + l.parcela_total : '', fatura: l.fatura || (nomesCartao.has(l.forma) ? l.comp : ''), comp: l.comp,
        ciclo: l.cicloUsado, escolha: l.tipo === 'Receita' ? '' : l.ciclo || '', status: l.status, origem: l.origem || 'manual', pluggy: !!l.pluggy_id,
        prev: l.status === 'A realizar', compra: c ? { id: c.id, total: num(c.parcelas), primeira: c.primeira_fatura } : null };
    };
    const ordem = (a, b) => (a.data < b.data ? 1 : a.data > b.data ? -1 : String(b.criado_em || '').localeCompare(String(a.criado_em || '')));
    const extrato = L.filter(l => l.comp <= mesAtual || l.tipo !== 'Receita').sort(ordem).map(paraApp);
    const chaveDesc = s => String(s || '').toUpperCase().replace(/[^A-Z ]/g, '').trim().slice(0, 20);
    const aprendido = Object.fromEntries((fonte.regras || []).filter(r => r.ciclo).map(r => [r.chave, r.ciclo]));
    const filaItens = L.filter(l => l.cicloUsado === 'A classificar').sort(ordem).map(l => {
      const ch = chaveDesc(l.descricao);
      return { linha: l.id, data: l.data, desc: l.descricao, cat: l.categoria, tipo: l.tipo, forma: l.forma, valor: l.valor, comp: l.comp, chave: ch, sugestao: aprendido[ch] || '' };
    });
    const despesaCats = cats ? cats.filter(c => c.tipo === 'Despesa').map(c => c.nome) : Object.keys(CICLO_PADRAO).filter(c => CICLO_PADRAO[c] !== 'Receita');
    const receitaCats = cats ? cats.filter(c => c.tipo === 'Receita').map(c => c.nome) : RECEITAS_PADRAO.slice();

    // ---- saúde da conexão com o banco
    const itens = fonte.pluggy_itens || [];
    const ultimaSync = itens.reduce((a, i) => (i.ultima_sync && String(i.ultima_sync) > a ? String(i.ultima_sync) : a), '');
    const ultimoPorForma = {};
    L.filter(l => l.pluggy_id).forEach(l => { if (!ultimoPorForma[l.forma] || l.data > ultimoPorForma[l.forma]) ultimoPorForma[l.forma] = l.data; });

    // as telas conhecem os dois primeiros cartões pelos nomes antigos "inter" e "nubank"
    const porCartao = campo => ({ inter: cartoes[0] ? num(cartoes[0][campo]) : 0, nubank: cartoes[1] ? num(cartoes[1][campo]) : 0 });
    const cartoesOut = { nomes: cartoes.map(c => c.nome), limites: porCartao('limite'), venc: porCartao('dia_vencimento'), fech: porCartao('dia_fechamento'), meses: cartoesMeses };

    return {
      fonte: 'supabase', _parcOk: true,   // as parcelas já saem da compra: o remendo ajustarParcelas() não precisa rodar
      geradoEm: agora, mesAtual, ultimaSync,
      meses: mesesPainel, cartoes: cartoesOut, orc, gastos, fixas, parcelas, livresEm, invest,
      listas: { despesa: despesaCats, receita: receitaCats, formas: [...cartoes.map(c => c.nome), ...FORMAS_FIXAS], resp: ['Ele', 'Ela', 'Casal'],
        ciclos: CICLOS.filter(c => c !== 'A classificar'), cicloPadrao },
      recentes: extrato.slice(0, 80), extrato, receitas: L.filter(l => l.tipo === 'Receita').sort(ordem).map(paraApp),
      ciclo: { meta, meses: cicloMeses, acumulado: acum },
      fila: { itens: filaItens, total: filaItens.length, aprendido },
      saude: { ultimaSync, conexoes: itens.map(i => ({ banco: i.banco, forma: i.forma, status: i.status, ultimaSync: i.ultima_sync, desde: i.controlar_desde })), contas: [], ultimoPorForma },
      config: { pronto: !!cfg.pronto, pessoas: cfg.pessoas || [], meta, emails: cfg.emails || '', pluggy: itens.length > 0,
        fixas: fixasCad.map(f => ({ nome: f.nome, cat: f.categoria, dia: f.dia, valor: num(f.valor) })),
        salarios: (fonte.receitas_fixas || []).filter(r => r.ativa !== false).map(r => ({ pessoa: r.pessoa, desc: r.descricao, dia: r.dia, valor: num(r.valor) })),
        cartoes: cartoes.map(c => ({ nome: c.nome, banco: c.banco, final: c.final, titular: c.titular, limite: num(c.limite), fech: c.dia_fechamento, venc: c.dia_vencimento })) },
    };
  }

  // ---------------------------------------------------------------- fonte Supabase
  // Lê as tabelas do espaço (o RLS já limita ao espaço de quem está logado) e monta o painel.
  // sb: cliente supabase-js já logado.
  const TABELAS = ['cartoes', 'compras', 'lancamentos', 'previsao', 'investimentos', 'corridas', 'categorias', 'contas_fixas', 'receitas_fixas', 'regras', 'pluggy_itens'];
  async function lerSupabase(sb, opcoes) {
    const todas = async t => {   // lê em páginas de 1000 (limite padrão da API)
      const out = []; for (let de = 0; ; de += 1000) {
        const { data, error } = await sb.from(t).select('*').range(de, de + 999);
        if (error) throw new Error('Não deu para ler ' + t + ': ' + error.message);
        out.push(...data); if (data.length < 1000) return out;
      }
    };
    const fonte = {};
    const [{ data: cfg, error: e1 }, ...resto] = await Promise.all([sb.from('config').select('*').maybeSingle(), ...TABELAS.map(todas)]);
    if (e1) throw new Error('Não deu para ler a configuração: ' + e1.message);
    fonte.config = cfg || {};
    TABELAS.forEach((t, i) => { fonte[t] = resto[i]; });
    return montarDados(fonte, opcoes);
  }

  const api = { montarDados, lerSupabase, competencia, status, cicloUsado, parcelasAbertas, somaMes, CICLO_PADRAO };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.CicloCalc = api;
})(typeof window !== 'undefined' ? window : globalThis);
