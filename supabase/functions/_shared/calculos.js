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
  // "Fora do ciclo" (empréstimo, transferência entre contas, reembolso): aparece no extrato, mas não conta como
  // receita nem despesa no Painel, no Ciclo e nas categorias (decisão de 10/12/2026; a planilha somava).
  // A fatura do cartão continua com tudo, porque é a conta real a pagar.
  const foraCiclo = l => l.ciclo === 'Fora do ciclo';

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

    // ---- aba Cartões, "Fatura mês a mês": fatura = o maior entre o lançado e as parcelas previstas
    // (regra da planilha do casal, 10/12: uma fatura só em parte lançada, por exemplo pela Pluggy antes
    // de fechar, não esconde as parcelas já assumidas). A planilha modelo usava "lançado, se houver".
    // Ciclo!39 "parcelas previstas" = só o que falta além do lançado: max(previsto − lançado, 0).
    const compras = (fonte.compras || []).map(c => Object.assign({}, c, { valor_parcela: num(c.valor_parcela), abertas: parcelasAbertas(c, L) }));
    const prevCartao = (nome, m) => soma(compras.filter(c => c.forma === nome && c.abertas.includes(m)), c => c.valor_parcela);
    const faturaMes = m => cartoes.map(c => {
      const lanc = r2(soma(doMes(m).filter(l => l.forma === c.nome), desp)), pv = r2(prevCartao(c.nome, m));
      return { nome: c.nome, lanc, prev: pv, fatura: Math.max(lanc, pv) };
    });
    const cartoesMeses = meses.map(m => {
      const f = faturaMes(m), a = f[0] || { lanc: 0, prev: 0, fatura: 0 }, b = f[1] || { lanc: 0, prev: 0, fatura: 0 };
      return { mes: m, interLanc: a.lanc, interPrev: a.prev, inter: a.fatura, nuLanc: b.lanc, nuPrev: b.prev, nubank: b.fatura, total: r2(soma(f, x => x.fatura)), porCartao: f };
    });
    const totalCartoes = m => (cartoesMeses.find(c => c.mes === m) || { total: 0 }).total;
    const parcPrevistas = m => soma(faturaMes(m), f => Math.max(f.prev - f.lanc, 0));

    // ---- aba Painel (um mês por vez na planilha; aqui, os 12)
    const mesesPainel = meses.map(m => {
      const recLanc = soma(doMes(m).filter(l => l.tipo === 'Receita' && !foraCiclo(l)), l => l.valor);
      const rec = r2((recLanc > 0 ? recLanc : recPrevista(m)) + uber(m));                                   // Painel!B7
      const fora = soma(doMes(m).filter(l => !nomesCartao.has(l.forma) && !foraCiclo(l)), desp)
        - soma(doMes(m).filter(l => nomesCartao.has(l.forma) && foraCiclo(l)), desp);                      // tira da fatura o que é fora do ciclo
      const foraDesp = r2(soma(doMes(m).filter(foraCiclo), desp)), foraRec = r2(soma(doMes(m).filter(l => l.tipo === 'Receita' && foraCiclo(l)), l => l.valor));
      const despPrev = r2(despPrevCats(m) + totalCartoes(m));                                                // Previsão!30
      const d = r2(futuro(m) ? Math.max(totalCartoes(m) + fora, despPrev) : totalCartoes(m) + fora);       // Painel!D7
      const ap = r2(futuro(m) ? Math.max(aporteAba(m), aporteMin) : aporteAba(m));                           // Painel!F7
      const recPrev = r2(recPrevTotal(m));                                                                   // Painel!C8
      return { mes: m, rec, desp: d, aporte: ap, sobra: r2(rec - d - ap), recPrev, despPrev, sobraPrev: r2(recPrev - despPrev - aporteMin), foraDesp, foraRec };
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
      const recLanc = soma(real(m).filter(l => l.cicloUsado === 'Receita' && !foraCiclo(l)), l => l.valor);   // Ciclo!8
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
      const g = {}; doMes(m).filter(l => l.tipo !== 'Receita' && !foraCiclo(l)).forEach(l => { g[l.categoria] = r2((g[l.categoria] || 0) + desp(l)); });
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
    // (gravada pela Edge Function "pluggy"; a tela espera datas "dd/mm/aaaa hh:mm" no horário de São Paulo, como a aba Pluggy)
    const itens = fonte.pluggy_itens || [];
    const horaSP = v => { if (!v) return ''; const p = Object.fromEntries(new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(v)).map(x => [x.type, x.value])); return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`; };
    const ultimoItem = itens.reduce((a, i) => (i.ultima_sync && (!a || String(i.ultima_sync) > String(a.ultima_sync)) ? i : a), null);
    const ultimaSync = ultimoItem ? horaSP(ultimoItem.ultima_sync) + '  ' + (ultimoItem.mensagem || '') : '';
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
      saude: { ultimaSync, conexoes: itens.map(i => ({ banco: i.banco, forma: i.forma, status: i.status || '', detalhe: i.detalhe || '', leitura: horaSP(i.lido_em), proxima: horaSP(i.proxima_leitura), ultimaSync: i.ultima_sync, desde: i.controlar_desde })), contas: [], ultimoPorForma },
      config: { pronto: !!cfg.pronto, pessoas: cfg.pessoas || [], meta, emails: cfg.emails || '', pluggy: itens.length > 0,
        fixas: fixasCad.map(f => ({ nome: f.nome, cat: f.categoria, dia: f.dia, valor: num(f.valor) })),
        salarios: (fonte.receitas_fixas || []).filter(r => r.ativa !== false).slice().sort((a, b) => num(a.ordem) - num(b.ordem))
          .map(r => ({ pessoa: Math.max(0, (cfg.pessoas || []).findIndex(p => p.nome === r.pessoa)), desc: r.descricao, dia: r.dia, valor: num(r.valor) })),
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

  // ---------------------------------------------------------------- gravar no Supabase
  // Recebe os mesmos pedidos que o app manda para o Apps Script da planilha ({ acao, ... }) e
  // devolve a mesma resposta ({ ok, erro } ou { ok, res: [...] } nos lotes). Assim as telas não mudam.
  // Os lançamentos são identificados pelo id (uuid), que montarDados() entrega como "linha".
  const TIPOS = ['Despesa', 'Receita', 'Estorno'];
  const dataOk = d => /^\d{4}-\d{2}-\d{2}$/.test(String(d || '')) && !isNaN(new Date(String(d) + 'T12:00'));
  const chaveDesc = s => String(s || '').toUpperCase().replace(/[^A-Z ]/g, '').trim().slice(0, 20);
  const nomeCartao = n => 'Cartão ' + String(n || '').trim().replace(/^Cartão\s+/i, '');

  async function gravarSupabase(sb, corpo) {
    const q = async p => { const r = await p; if (r.error) throw new Error(r.error.message); return r.data; };
    let espaco = null, cartoes = null;
    const meuEspaco = async () => {
      if (espaco == null) { const d = await q(sb.rpc('meus_espacos')); espaco = Array.isArray(d) ? (typeof d[0] === 'object' ? Object.values(d[0])[0] : d[0]) : d; }
      if (espaco == null) throw new Error('conta sem espaço');
      return espaco;
    };
    const meusCartoes = async () => cartoes || (cartoes = await q(sb.from('cartoes').select('*').eq('ativo', true)));

    // um lançamento do app ({ tipo, valor, desc, cat, ciclo, resp, forma, data, parcela, fatura }) → linha da tabela
    const linhaDe = async (l, origem) => {
      const valor = Math.round(+l.valor * 100) / 100;
      if (!TIPOS.includes(l.tipo)) throw new Error('tipo inválido');
      if (!(valor > 0)) throw new Error('valor inválido');
      if (!dataOk(l.data)) throw new Error('data inválida');
      if (!l.cat) throw new Error('categoria vazia');
      if (!l.forma) throw new Error('forma de pagamento vazia');
      const fatura = /^\d{4}-\d{2}$/.test(String(l.fatura || '')) ? String(l.fatura) : null;
      const p = /^(\d+)\s*\/\s*(\d+)$/.exec(String(l.parcela || '')), pn = p ? +p[1] : null, pt = p ? +p[2] : null;
      const parc = p && pt >= 2 && pn >= 1 && pn <= pt;
      let ciclo = l.tipo === 'Receita' ? (l.ciclo === 'Fora do ciclo' ? 'Fora do ciclo' : 'Receita') : (CICLOS.includes(l.ciclo) && l.ciclo !== 'Receita' ? l.ciclo : 'A classificar');
      const x = { espaco_id: await meuEspaco(), data: l.data, descricao: String(l.desc || l.cat).slice(0, 200), categoria: l.cat, tipo: l.tipo, forma: l.forma,
        responsavel: l.resp || null, valor, fatura, parcela_num: parc ? pn : null, parcela_total: parc ? pt : null, ciclo, origem: origem || 'manual' };
      x.competencia = competencia(x, await meusCartoes());
      return x;
    };
    const lerLanc = async id => {
      const d = await q(sb.from('lancamentos').select('*').eq('id', String(id)).maybeSingle());
      if (!d) throw new Error('lançamento não encontrado (talvez já excluído)');
      return d;
    };
    const conferir = (atual, descAntes) => { if (descAntes != null && String(atual.descricao) !== String(descAntes)) throw new Error('o lançamento mudou: atualize a tela e tente de novo'); };
    const editar = async e => {
      const atual = await lerLanc(e.linha); conferir(atual, e.descAntes);
      const c = e.campos || {}, mud = {};
      if ('valor' in c) { const v = Math.round(+c.valor * 100) / 100; if (!(v > 0)) throw new Error('valor inválido'); mud.valor = v; }
      if ('desc' in c) mud.descricao = String(c.desc || atual.categoria).slice(0, 200);
      if ('data' in c) { if (!dataOk(c.data)) throw new Error('data inválida'); mud.data = c.data; }
      if ('cat' in c) { if (!c.cat) throw new Error('categoria vazia'); mud.categoria = c.cat; }
      if ('resp' in c) mud.responsavel = c.resp || null;
      if ('forma' in c) { if (!c.forma) throw new Error('forma de pagamento vazia'); mud.forma = c.forma; }
      if ('ciclo' in c) { if (!CICLOS.includes(c.ciclo)) throw new Error('ciclo inválido'); mud.ciclo = atual.tipo === 'Receita' && c.ciclo !== 'Fora do ciclo' ? 'Receita' : c.ciclo; }
      if ('data' in mud || 'forma' in mud) mud.competencia = competencia(Object.assign({}, atual, mud), await meusCartoes());
      if (Object.keys(mud).length) await q(sb.from('lancamentos').update(mud).eq('id', atual.id));
    };
    const aprender = async itens => {   // a escolha de ciclo vira regra para as próximas sugestões (Classificar)
      const porChave = {};
      itens.forEach(i => { const ch = chaveDesc(i.desc); if (ch && i.ciclo && i.ciclo !== 'A classificar') porChave[ch] = i.ciclo; });
      const linhas = Object.keys(porChave).map(chave => ({ espaco_id: espaco, chave, ciclo: porChave[chave], atualizado_em: new Date().toISOString() }));
      if (linhas.length) await q(sb.from('regras').upsert(linhas, { onConflict: 'espaco_id,chave' }));
    };
    const lote = async (itens, f) => {   // cada item responde sozinho, como no Apps Script
      const res = [];
      for (const it of itens || []) { try { await f(it); res.push({ ok: true }); } catch (e) { res.push({ ok: false, erro: e.message || String(e) }); } }
      return { ok: true, res };
    };

    try {
      switch (corpo && corpo.acao) {
        case 'lancar': await q(sb.from('lancamentos').insert(await linhaDe(corpo.l || {}))); return { ok: true };
        case 'lancarLote': {
          const res = [], boas = [];
          for (const l of corpo.itens || []) { try { boas.push(await linhaDe(l, 'importacao')); res.push({ ok: true }); } catch (e) { res.push({ ok: false, erro: e.message }); } }
          if (boas.length) await q(sb.from('lancamentos').insert(boas));
          return { ok: true, res };
        }
        case 'editar': await editar(corpo.e || {}); return { ok: true };
        case 'editarLote': return await lote(corpo.itens, editar);
        case 'excluir': { const a = await lerLanc(corpo.linha); conferir(a, corpo.descAntes); await q(sb.from('lancamentos').delete().eq('id', a.id)); return { ok: true }; }
        case 'classificar': {
          await meuEspaco();
          const r = await lote(corpo.itens, async i => {
            const a = await lerLanc(i.linha); conferir(a, i.desc);
            if (!CICLOS.includes(i.ciclo)) throw new Error('ciclo inválido');
            await q(sb.from('lancamentos').update({ ciclo: a.tipo === 'Receita' && i.ciclo !== 'Fora do ciclo' ? 'Receita' : i.ciclo }).eq('id', a.id));
          });
          await aprender((corpo.itens || []).filter((_, k) => r.res[k].ok));
          const erro = r.res.find(x => !x.ok); return erro ? { ok: false, erro: erro.erro } : { ok: true };
        }
        case 'confirmar': {   // "Recebi": a receita prevista vira realizada, com o valor e a data de hoje
          const a = await lerLanc(corpo.linha), v = Math.round(+corpo.valor * 100) / 100;
          if (!(v > 0)) throw new Error('valor inválido'); if (!dataOk(corpo.data)) throw new Error('data inválida');
          const mud = { valor: v, data: corpo.data, origem: 'manual' };
          mud.competencia = competencia(Object.assign({}, a, mud), await meusCartoes());
          await q(sb.from('lancamentos').update(mud).eq('id', a.id)); return { ok: true };
        }
        case 'meta': {
          const m = +corpo.meta; if (!(m >= 0 && m <= 1)) throw new Error('meta inválida');
          await q(sb.from('config').upsert({ espaco_id: await meuEspaco(), meta: m }, { onConflict: 'espaco_id' })); return { ok: true };
        }
        case 'cartoes': {   // "Outros cartões": do 3º em diante; os dois primeiros ficam como estão
          const e = await meuEspaco(), todos = await q(sb.from('cartoes').select('*').order('ordem'));
          const fixos = todos.filter(c => c.ativo && c.ordem < 2).map(c => c.nome);
          const novos = (corpo.cartoes || []).map((c, i) => ({ espaco_id: e, nome: nomeCartao(c.nome), banco: String(c.nome || '').replace(/^Cartão\s+/i, ''), limite: +c.limite || null,
            dia_fechamento: +c.fech || null, dia_vencimento: +c.venc || null, ordem: 2 + i, ativo: true })).filter(c => !fixos.includes(c.nome));
          await salvarCartoes(e, todos, novos, c => c.ordem >= 2);
          return { ok: true };
        }
        case 'configurar': {
          const c = corpo.c || {}, e = await meuEspaco();
          const pessoas = (c.pessoas || []).map(p => ({ nome: String(p.nome || '').trim() })).filter(p => p.nome);
          if (!pessoas.length) throw new Error('falta o nome de quem vai usar');
          const cfg = { espaco_id: e, pessoas, pronto: true };
          if (c.meta != null) cfg.meta = +c.meta;
          if (c.emails != null) cfg.emails = String(c.emails);
          if (c.investido != null) cfg.investido_inicial = +c.investido;
          const atual = await q(sb.from('config').select('mes_inicial').maybeSingle());
          if (!atual || !atual.mes_inicial) { const d = new Date(); cfg.mes_inicial = d.getFullYear() + '-' + pad(d.getMonth() + 1); }
          await q(sb.from('config').upsert(cfg, { onConflict: 'espaco_id' }));
          // Receitas que se repetem e contas fixas: a tela manda a lista inteira. Cada item é casado com a linha que já
          // existe (pelo nome, senão pela posição) e atualizado no lugar: o id continua (lançamentos ligados a ela não se
          // perdem) e o que a tela não mostra fica (padrao = texto do salário no extrato, usado pela Pluggy; categoria).
          // Antes apagava e criava de novo: salvar "Seus dados" sem mudar nada parava a importação do salário.
          const reescrever = async (tabela, novos, nomeDe) => {
            const antes = (await q(sb.from(tabela).select('*').order('ordem'))).filter(x => x.ativa !== false);
            const livres = antes.slice(), chv = s => String(s || '').trim().toUpperCase();
            const pares = novos.map(n => { const i = livres.findIndex(x => chv(nomeDe(x)) === chv(nomeDe(n))); return i >= 0 ? livres.splice(i, 1)[0] : null; });
            novos.forEach((n, i) => { if (!pares[i] && livres.length && i < antes.length && livres.includes(antes[i])) pares[i] = livres.splice(livres.indexOf(antes[i]), 1)[0]; });
            for (const x of livres) await q(sb.from(tabela).delete().eq('id', x.id));
            for (let i = 0; i < novos.length; i++) {
              if (pares[i]) await q(sb.from(tabela).update(novos[i]).eq('id', pares[i].id));
              else await q(sb.from(tabela).insert(novos[i]));
            }
          };
          if (Array.isArray(c.salarios))
            await reescrever('receitas_fixas', c.salarios.map((s, i) => ({ espaco_id: e, pessoa: (pessoas[+s.pessoa || 0] || pessoas[0]).nome, descricao: String(s.desc || '').slice(0, 80), dia: Math.min(Math.max(+s.dia || 1, 1), 31), valor: +s.valor, ordem: i })), x => x.descricao);
          if (Array.isArray(c.fixas))
            await reescrever('contas_fixas', c.fixas.map((f, i) => ({ espaco_id: e, nome: String(f.nome || '').slice(0, 80), categoria: f.cat || null, dia: Math.min(Math.max(+f.dia || 0, 0), 31), valor: +f.valor || 0, ordem: i })), x => x.nome);
          if (Array.isArray(c.cartoes)) {   // os cartões da configuração são os primeiros (ordem 0, 1, …)
            const todos = await q(sb.from('cartoes').select('*').order('ordem'));
            const novos = c.cartoes.map((x, i) => ({ espaco_id: e, nome: nomeCartao(x.nome), banco: String(x.nome || '').replace(/^Cartão\s+/i, ''), limite: +x.limite || null,
              dia_fechamento: +x.fech || null, dia_vencimento: +x.venc || null, ordem: i, ativo: true }));
            await salvarCartoes(e, todos, novos, x => x.ordem < Math.max(2, novos.length));
          }
          return { ok: true };
        }
        default: return { ok: false, erro: 'ação desconhecida: ' + (corpo && corpo.acao) };
      }
    } catch (e) { return { ok: false, erro: e.message || String(e) }; }

    // grava a lista de cartões: atualiza pelo nome, cria os novos e desliga (sem apagar) os que saíram da lista.
    // Desligar em vez de apagar: os lançamentos antigos continuam com o nome do cartão.
    async function salvarCartoes(e, todos, novos, doGrupo) {
      const nomes = novos.map(c => c.nome);
      for (const c of novos) {
        const ja = todos.find(t => t.nome === c.nome);
        if (ja) await q(sb.from('cartoes').update(c).eq('id', ja.id)); else await q(sb.from('cartoes').insert(c));
      }
      const sair = todos.filter(t => t.ativo && doGrupo(t) && !nomes.includes(t.nome)).map(t => t.id);
      if (sair.length) await q(sb.from('cartoes').update({ ativo: false }).in('id', sair));
    }
  }

  const api = { montarDados, lerSupabase, gravarSupabase, competencia, status, cicloUsado, parcelasAbertas, somaMes, CICLO_PADRAO };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else raiz.CicloCalc = api;
})(typeof window !== 'undefined' ? window : globalThis);
