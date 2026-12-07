'use strict';
// ================================================================ MODO DEMONSTRAÇÃO
// Gera dados fictícios no próprio celular, no mesmo formato da planilha. Nada é enviado nem gravado.
// Dois cenários: "ruim" (mês apertado) e "otimo" (ciclo saudável). Datas sempre relativas a hoje.
(function () {
  const pad = n => String(n).padStart(2, '0');
  const mk = (a, m) => { const d = new Date(a, m, 1); return d.getFullYear() + '-' + pad(d.getMonth() + 1); };
  const somaMes = (k, n) => { const [a, m] = k.split('-').map(Number); return mk(a, m - 1 + n); };
  const diasNoMes = k => { const [a, m] = k.split('-').map(Number); return new Date(a, m, 0).getDate(); };
  const r2 = v => Math.round(v * 100) / 100;

  const CEN = {
    ruim: {
      titulo: 'Mês apertado', pessoas: ['Camila', 'Rodrigo'], meta: 0.10,
      salarios: [{ pessoa: 0, dia: 5, valor: 4200, desc: 'Salário Camila' }, { pessoa: 1, dia: 20, valor: 2900, desc: 'Salário Rodrigo' }],
      cartoes: [{ nome: 'Nubank', fech: 28, venc: 5, limite: 6000 }, { nome: 'Itaú', fech: 1, venc: 8, limite: 4500 }],
      fixas: [
        ['Aluguel', 'Moradia', 10, 1850, 'Pix/Conta'], ['Condomínio', 'Moradia', 10, 480, 'Boleto'], ['Financiamento do carro', 'Carro', 20, 690, 'Boleto'],
        ['Conta de luz', 'Contas da casa', 15, 230, 'Débito automático'], ['Internet e celular', 'Contas da casa', 12, 180, 'Débito automático'],
        ['Parcela do empréstimo', 'Empréstimos', 18, 380, 'Débito automático']],
      variaveis: [
        // desc, cat, ciclo, valor médio, vezes no mês, forma (0/1 = cartões), resp
        ['Supermercado', 'Mercado', 'Padrão de vida', 265, 4, 0, 'Casal'], ['Posto de combustível', 'Combustível', 'Padrão de vida', 150, 3, 1, 'Ele'],
        ['Farmácia', 'Farmácia/Saúde', 'Padrão de vida', 85, 2, 0, 'Ela'],
        ['iFood', 'Restaurante/Delivery', 'Eu mereço', 58, 6, 0, 'Casal'], ['Restaurante', 'Restaurante/Delivery', 'Eu mereço', 145, 2, 1, 'Casal'],
        ['Streaming e apps', 'Assinaturas', 'Eu mereço', 42, 4, 0, 'Casal'], ['Cinema e passeio', 'Lazer', 'Eu mereço', 95, 2, 1, 'Casal'],
        ['Loja de roupas', 'Vestuário/Beleza', 'Eu mereço', 120, 1, 0, 'Ela']],
      parcelas: [['Celular novo', 'Eletrônicos', 'Eu mereço', 289, 10, -5, 1], ['Sofá retrátil', 'Casa/Utilidades', 'Padrão de vida', 245, 8, -2, 0], ['Viagem de fim de ano', 'Lazer', 'Eu mereço', 310, 6, 0, 0]],
      aportes: [], aporteSoNoInicio: [['Aporte poupança', 150]],
      classificar: [['PIX ENVIADO M SOUZA', 120, 2, 'Pix/Conta'], ['PAG*LOJASDIVERSAS', 89.9, 1, 0], ['MP*MERCADOLIVRE', 149, 1, 1], ['COMPRA DEB PADARIA', 36.5, 0, 'Pix/Conta']],
      invest: { saldoInicial: 1200, aporteMin: 150, aporteMax: 700 },
    },
    otimo: {
      titulo: 'Ciclo saudável', pessoas: ['Juliana', 'Marcos'], meta: 0.15,
      salarios: [{ pessoa: 0, dia: 5, valor: 5200, desc: 'Salário Juliana' }, { pessoa: 1, dia: 15, valor: 3800, desc: 'Salário Marcos' }],
      cartoes: [{ nome: 'Nubank', fech: 28, venc: 5, limite: 9000 }, { nome: 'Itaú', fech: 1, venc: 8, limite: 7000 }],
      fixas: [
        ['Financiamento do apartamento', 'Moradia', 10, 2100, 'Boleto'], ['Condomínio', 'Moradia', 10, 520, 'Boleto'], ['Plano de saúde', 'Farmácia/Saúde', 8, 480, 'Débito automático'],
        ['Conta de luz', 'Contas da casa', 15, 190, 'Débito automático'], ['Internet e celular', 'Contas da casa', 12, 150, 'Débito automático']],
      variaveis: [
        ['Supermercado', 'Mercado', 'Padrão de vida', 290, 4, 0, 'Casal'], ['Posto de combustível', 'Combustível', 'Padrão de vida', 190, 2, 1, 'Ele'],
        ['Farmácia', 'Farmácia/Saúde', 'Padrão de vida', 60, 1, 0, 'Ela'],
        ['Restaurante', 'Restaurante/Delivery', 'Eu mereço', 125, 2, 1, 'Casal'], ['iFood', 'Restaurante/Delivery', 'Eu mereço', 48, 2, 0, 'Casal'],
        ['Streaming', 'Assinaturas', 'Eu mereço', 45, 2, 0, 'Casal'], ['Cinema', 'Lazer', 'Eu mereço', 80, 1, 1, 'Casal'],
        ['Curso de inglês', 'Educação', 'Alavancagem', 320, 1, 'Boleto', 'Ela']],
      parcelas: [['Geladeira nova', 'Casa/Utilidades', 'Padrão de vida', 280, 8, -3, 0]],
      aportes: [['Aporte Tesouro Selic', 900, 6], ['Aporte CDB liquidez diária', 500, 16]], aporteSoNoInicio: [],
      classificar: [['PIX ENVIADO A LIMA', 60, 1, 'Pix/Conta']],
      invest: { saldoInicial: 18000, aporteMin: 1400, aporteMax: 2000 },
    },
  };

  window.DEMO_CENARIOS = { ruim: CEN.ruim.titulo, otimo: CEN.otimo.titulo };

  window.gerarDemo = function (qual, agora) {
    const C = CEN[qual] || CEN.ruim; agora = agora || new Date();
    let semente = qual === 'otimo' ? 7 : 3;
    const rnd = () => { semente = (semente * 9301 + 49297) % 233280; return semente / 233280; };
    const varia = (v, f = 0.18) => r2(v * (1 - f + rnd() * 2 * f));
    const mesAtual = agora.getFullYear() + '-' + pad(agora.getMonth() + 1);
    const hoje = Math.min(Math.max(agora.getDate(), 26), diasNoMes(mesAtual));   // a demonstração mostra o mês quase fechado
    const meses = Array.from({ length: 12 }, (_, i) => somaMes(mesAtual, i - 3));
    const passados = meses.filter(k => k < mesAtual);
    const formaC = i => typeof i === 'number' ? 'Cartão ' + C.cartoes[i].nome : i;
    const respP = r => r === 'Ele' || r === 'Ela' || r === 'Casal' ? r : 'Casal';
    let linha = 5; const L = [];
    const add = o => { const x = Object.assign({ linha: linha++, parcela: '', escolha: '', pluggy: false, prev: false, status: 'Realizado', origem: 'manual' }, o);
      x.fatura = x.fatura || x.comp; L.push(x); return x; };
    const data = (k, dia) => k + '-' + pad(Math.min(Math.max(1, dia), diasNoMes(k)));
    const jaFoi = (k, dia) => k < mesAtual || (k === mesAtual && dia <= hoje);

    const fixasMes = {};
    meses.forEach(k => {
      // salários
      C.salarios.forEach(s => {
        if (k > mesAtual) return;
        const ok = jaFoi(k, s.dia);
        add({ data: data(k, s.dia), desc: s.desc + (ok ? '' : ' (previsto)'), cat: s.pessoa ? 'Salário (ela)' : 'Salário (ele)', tipo: 'Receita', forma: 'Pix/Conta',
          resp: s.pessoa ? 'Ela' : 'Ele', valor: s.valor, comp: k, ciclo: 'Receita', prev: !ok, status: ok ? 'Realizado' : 'A realizar', origem: ok ? 'confirmado' : 'previsto' });
      });
      if (k > mesAtual) {   // meses futuros: só o salário previsto
        C.salarios.forEach(s => add({ data: data(k, s.dia), desc: s.desc + ' (previsto)', cat: s.pessoa ? 'Salário (ela)' : 'Salário (ele)', tipo: 'Receita', forma: 'Pix/Conta',
          resp: s.pessoa ? 'Ela' : 'Ele', valor: s.valor, comp: k, ciclo: 'Receita', prev: true, status: 'A realizar', origem: 'previsto' }));
        fixasMes[k] = C.fixas.map(f => ({ nome: f[0], cat: f[1], dia: f[2], previsto: f[3], pago: 0, dataPgto: '', linhas: [] }));
        if (k <= somaMes(mesAtual, 2)) C.fixas.forEach((f, i) => {   // contas fixas já programadas para os próximos 2 meses
          const x = add({ data: data(k, f[2]), desc: f[0], cat: f[1], tipo: 'Despesa', forma: f[4], resp: 'Casal', valor: f[3], comp: k, ciclo: 'Padrão de vida', status: 'A realizar', origem: 'previsto' });
          fixasMes[k][i].linhas = [x.linha]; });
        return;
      }
      // contas fixas
      fixasMes[k] = C.fixas.map(f => {
        const ok = jaFoi(k, f[2]);
        if (!ok) return { nome: f[0], cat: f[1], dia: f[2], previsto: f[3], pago: 0, dataPgto: '', linhas: [] };
        const v = /luz|internet/i.test(f[0]) ? varia(f[3], 0.08) : f[3];
        const x = add({ data: data(k, f[2]), desc: f[0], cat: f[1], tipo: 'Despesa', forma: f[4], resp: 'Casal', valor: v, comp: k, ciclo: 'Padrão de vida' });
        return { nome: f[0], cat: f[1], dia: f[2], previsto: f[3], pago: v, dataPgto: x.data, linhas: [x.linha] };
      });
      // gastos do dia a dia (no mês atual, só até hoje)
      C.variaveis.forEach(v => {
        for (let j = 0; j < v[4]; j++) {
          const dia = Math.round(2 + (j + rnd()) * (26 / v[4]));
          if (!jaFoi(k, dia)) continue;
          add({ data: data(k, dia), desc: v[0], cat: v[1], tipo: 'Despesa', forma: formaC(v[5]), resp: respP(v[6]), valor: varia(v[3]), comp: k, ciclo: v[2], origem: 'manual' });
        }
      });
      // aportes
      C.aportes.forEach(a => { if (jaFoi(k, a[2])) add({ data: data(k, a[2]), desc: a[0], cat: 'Investimentos', tipo: 'Despesa', forma: 'Pix/Conta', resp: 'Casal', valor: a[1], comp: k, ciclo: 'Investimento' }); });
      if (k === meses[0]) C.aporteSoNoInicio.forEach(a => add({ data: data(k, 7), desc: a[0], cat: 'Investimentos', tipo: 'Despesa', forma: 'Pix/Conta', resp: 'Casal', valor: a[1], comp: k, ciclo: 'Investimento' }));
      // compras parceladas: parcelas que já caíram
      C.parcelas.forEach(p => {
        const ini = somaMes(mesAtual, p[5]);
        for (let i = 0; i < p[4]; i++) { const km = somaMes(ini, i); if (km !== k) continue;
          add({ data: data(k, 3 + i % 5), desc: p[0], cat: p[1], tipo: 'Despesa', forma: formaC(p[6]), resp: 'Casal', valor: p[3], comp: k, ciclo: p[2], parcela: (i + 1) + '/' + p[4], origem: 'manual' }); }
      });
    });
    // sem ciclo (para a fila de classificação), no mês atual
    C.classificar.forEach(c => { const dia = Math.max(1, hoje - c[2]);
      add({ data: data(mesAtual, dia), desc: c[0], cat: 'Outros', tipo: 'Despesa', forma: formaC(c[3]), resp: 'Casal', valor: c[1], comp: mesAtual, ciclo: 'A classificar', origem: 'banco' }); });

    // parcelas ainda por vir
    const parcelas = [];
    C.parcelas.forEach(p => {
      const ini = somaMes(mesAtual, p[5]), ult = somaMes(ini, p[4] - 1);
      const fut = Array.from({ length: p[4] }, (_, i) => somaMes(ini, i)).filter(m => m > mesAtual);
      if (fut.length) parcelas.push({ desc: p[0], cartao: formaC(p[6]), valor: p[3], restantes: fut.length, ultima: ult, primeira: fut[0] });
    });
    const parcMes = k => parcelas.filter(p => p.primeira <= k && p.ultima >= k).reduce((s, p) => s + p.valor, 0);
    const parcMesCartao = (k, i) => parcelas.filter(p => p.cartao === formaC(i) && p.primeira <= k && p.ultima >= k).reduce((s, p) => s + p.valor, 0);

    const recPrevMes = C.salarios.reduce((s, x) => s + x.valor, 0);
    const doMes = k => L.filter(x => x.comp === k);
    const net = x => x.tipo === 'Estorno' ? -x.valor : x.valor;
    const somaCiclo = (k, c) => r2(doMes(k).filter(x => x.tipo !== 'Receita' && x.ciclo === c).reduce((s, x) => s + net(x), 0));

    // orçamento (previsto por categoria) e gastos
    const orcBase = {};
    C.fixas.forEach(f => { orcBase[f[1]] = (orcBase[f[1]] || 0) + f[3]; });
    C.variaveis.forEach(v => { orcBase[v[1]] = (orcBase[v[1]] || 0) + v[3] * v[4] * (v[2] === 'Eu mereço' ? 0.8 : 1); });
    const orc = {}, gastos = {};
    meses.forEach(k => {
      orc[k] = Object.fromEntries(Object.entries(orcBase).map(([c, v]) => [c, Math.round(v / 10) * 10]));
      const g = {}; doMes(k).filter(x => x.tipo !== 'Receita' && x.ciclo !== 'Fora do ciclo').forEach(x => { g[x.cat] = r2((g[x.cat] || 0) + net(x)); });
      if (Object.keys(g).length) gastos[k] = g;
    });

    // ciclo de cada mês
    let seq = 0, pCustoAnt = null;
    const cicloMeses = meses.map(k => {
      const base = { mes: k, pendentes: { n: 0, realizado: 0 } };
      if (k > mesAtual) {
        const comp = r2(parcMes(k) + C.fixas.reduce((s, f) => s + f[3], 0));
        return Object.assign(base, { receita: null, base: '', receitaPrevista: recPrevMes, padrao: null, resultado: null, investimento: null, alavancagem: null, euMereco: null,
          aClassificar: null, saldoLivre: null, pCusto: null, pResultado: null, pInvestido: null, pEuMereco: null, pClassificar: null, pLivre: null,
          bateu: '', sequencia: 0, deltaCusto: null, alerta: '', aReceber: recPrevMes, aPagar: comp, parcelas: r2(parcMes(k)), comprometido: comp });
      }
      const recs = doMes(k).filter(x => x.tipo === 'Receita');
      const real = recs.filter(x => !x.prev).reduce((s, x) => s + x.valor, 0), aRec = recs.filter(x => x.prev).reduce((s, x) => s + x.valor, 0);
      const R = r2(real + aRec);
      const padrao = somaCiclo(k, 'Padrão de vida'), inv = somaCiclo(k, 'Investimento'), alav = somaCiclo(k, 'Alavancagem'), eu = somaCiclo(k, 'Eu mereço'), acl = somaCiclo(k, 'A classificar');
      const livre = r2(R - padrao - inv - alav - eu - acl), pInv = (inv + alav) / R, pCusto = padrao / R;
      const bateu = k < mesAtual ? (pInv >= C.meta ? 'Sim' : 'Não') : '';
      if (k < mesAtual) seq = bateu === 'Sim' ? seq + 1 : 0;
      const pend = doMes(k).filter(x => x.ciclo === 'A classificar');
      const aPagar = fixasMes[k].filter(f => !f.pago).reduce((s, f) => s + f.previsto, 0);
      const o = Object.assign(base, { receita: R, base: aRec ? 'lançada + a receber' : 'lançada', receitaPrevista: recPrevMes, padrao, resultado: r2(R - padrao), investimento: inv,
        alavancagem: alav, euMereco: eu, aClassificar: acl, saldoLivre: livre, pCusto, pResultado: (R - padrao) / R, pInvestido: pInv, pEuMereco: eu / R,
        pClassificar: acl / R, pLivre: livre / R, bateu, sequencia: k < mesAtual ? seq : (pInv >= C.meta ? seq + 1 : seq), deltaCusto: pCustoAnt == null ? null : pCusto - pCustoAnt,
        alerta: eu > inv + alav ? 'Eu mereço acima do investimento' : '', aReceber: aRec, aPagar, parcelas: 0, comprometido: r2(aPagar),
        pendentes: { n: pend.length, realizado: pend.length } });
      pCustoAnt = pCusto; return o;
    });
    const reais = cicloMeses.filter(m => m.receita != null);
    const tot = c => r2(reais.reduce((s, m) => s + (m[c] || 0), 0));
    const RA = tot('receita'), acum = { rotulo: 'Acumulado', receita: RA, base: 'lançada', receitaPrevista: RA, padrao: tot('padrao'), resultado: tot('resultado'), investimento: tot('investimento'),
      alavancagem: tot('alavancagem'), euMereco: tot('euMereco'), aClassificar: tot('aClassificar'), saldoLivre: tot('saldoLivre'), bateu: '', sequencia: seq, deltaCusto: null, alerta: '',
      aReceber: 0, aPagar: 0, parcelas: 0, comprometido: 0 };
    Object.assign(acum, { pCusto: acum.padrao / RA, pResultado: acum.resultado / RA, pInvestido: (acum.investimento + acum.alavancagem) / RA, pEuMereco: acum.euMereco / RA,
      pClassificar: acum.aClassificar / RA, pLivre: acum.saldoLivre / RA });

    // painel do mês
    const despPrevBase = Object.values(orcBase).reduce((s, v) => s + v, 0);
    const mesesPainel = meses.map(k => {
      if (k > mesAtual) { const desp = r2(despPrevBase + parcMes(k)), ap = C.invest.aporteMin;
        return { mes: k, rec: recPrevMes, desp, aporte: ap, sobra: r2(recPrevMes - desp - ap), recPrev: recPrevMes, despPrev: desp, sobraPrev: r2(recPrevMes - desp - ap) }; }
      const xs = doMes(k), rec = r2(xs.filter(x => x.tipo === 'Receita' && !x.prev).reduce((s, x) => s + x.valor, 0));
      const desp = r2(xs.filter(x => x.tipo !== 'Receita' && x.ciclo !== 'Investimento' && x.ciclo !== 'Fora do ciclo').reduce((s, x) => s + net(x), 0));
      const ap = somaCiclo(k, 'Investimento'), despPrev = r2(Math.max(desp, despPrevBase + parcMes(k)));
      return { mes: k, rec, desp, aporte: ap, sobra: r2(rec - desp - ap), recPrev: recPrevMes, despPrev, sobraPrev: r2(recPrevMes - despPrev - C.invest.aporteMin) };
    });

    // cartões
    const cartoes = {
      nomes: C.cartoes.map(c => 'Cartão ' + c.nome),
      limites: { inter: C.cartoes[0].limite, nubank: C.cartoes[1].limite }, venc: { inter: C.cartoes[0].venc, nubank: C.cartoes[1].venc }, fech: { inter: C.cartoes[0].fech, nubank: C.cartoes[1].fech },
      meses: meses.map(k => {
        const lanc = i => r2(doMes(k).filter(x => x.forma === formaC(i)).reduce((s, x) => s + net(x), 0));
        const a = lanc(0), b = lanc(1), pa = r2(parcMesCartao(k, 0)), pb = r2(parcMesCartao(k, 1));
        const ia = k > mesAtual ? pa : a, ib = k > mesAtual ? pb : b;
        return { mes: k, interLanc: k > mesAtual ? 0 : a, interPrev: pa, inter: ia, nuLanc: k > mesAtual ? 0 : b, nuPrev: pb, nubank: ib, total: r2(ia + ib) };
      }),
    };

    // investimentos e projeção
    const tx = Math.pow(1.1365, 1 / 12) - 1, investidoHoje = r2(C.invest.saldoInicial + L.filter(x => x.ciclo === 'Investimento').reduce((s, x) => s + x.valor, 0));
    const fv = (n, ap) => { let s = investidoHoje; for (let i = 0; i < n; i++) s = s * (1 + tx) + ap; return r2(s); };
    const invest = { saldoInicial: C.invest.saldoInicial, aporteMin: C.invest.aporteMin, aporteMax: C.invest.aporteMax, cdi: 0.1365, pctCdi: 1, investidoHoje,
      marcos: [['1 ano', 12], ['3 anos', 36], ['5 anos', 60], ['10 anos', 120]].map(([prazo, n]) => {
        const sMin = fv(n, C.invest.aporteMin), sMax = fv(n, C.invest.aporteMax), apMin = investidoHoje + C.invest.aporteMin * n;
        return { prazo, aportMin: r2(apMin), saldoMin: sMin, liqMin: r2(sMin - (sMin - apMin) * 0.15), aportMax: r2(investidoHoje + C.invest.aporteMax * n), saldoMax: sMax }; }),
      projecao: Array.from({ length: 17 }, (_, i) => ({ mes: somaMes(mesAtual, i), min: fv(i, C.invest.aporteMin), max: fv(i, C.invest.aporteMax) })) };

    const despesa = ['Mercado', 'Farmácia/Saúde', 'Combustível', 'Carro', 'Transporte', 'Moradia', 'Contas da casa', 'Casa/Utilidades', 'Restaurante/Delivery', 'Lazer', 'Assinaturas', 'Vestuário/Beleza', 'Educação', 'Presentes', 'Eletrônicos', 'Empréstimos', 'Pets', 'Filhos', 'Impostos/Doações', 'Investimentos', 'Outros'];
    const cicloPadrao = { Mercado: 'Padrão de vida', 'Farmácia/Saúde': 'Padrão de vida', Combustível: 'Padrão de vida', Carro: 'Padrão de vida', Transporte: 'Padrão de vida', Moradia: 'Padrão de vida',
      'Contas da casa': 'Padrão de vida', 'Casa/Utilidades': 'Padrão de vida', 'Restaurante/Delivery': 'Eu mereço', Lazer: 'Eu mereço', Assinaturas: 'Eu mereço', 'Vestuário/Beleza': 'Eu mereço',
      Educação: 'Alavancagem', Presentes: 'Eu mereço', Eletrônicos: 'Eu mereço', Empréstimos: 'Padrão de vida', Pets: 'Padrão de vida', Filhos: 'Padrão de vida', 'Impostos/Doações': 'Padrão de vida', Investimentos: 'Investimento', Outros: 'A classificar', 'Salário (ele)': 'Receita', 'Salário (ela)': 'Receita', '13º/Férias': 'Receita', 'Outras receitas': 'Receita' };

    const ordenado = L.filter(x => x.comp <= mesAtual || x.tipo !== 'Receita').sort((a, b) => a.data < b.data ? 1 : a.data > b.data ? -1 : b.linha - a.linha);
    const fila = L.filter(x => x.ciclo === 'A classificar').map(x => ({ linha: x.linha, data: x.data, desc: x.desc, cat: x.cat, tipo: x.tipo, forma: x.forma, valor: x.valor, comp: x.comp,
      chave: x.desc.toUpperCase().replace(/[^A-Z ]/g, '').trim().slice(0, 20), sugestao: /MERCADOLIVRE|LOJAS/.test(x.desc) ? 'Eu mereço' : '' }));
    const livresEm = parcelas.reduce((m, p) => p.ultima > m ? p.ultima : m, '');

    return {
      demo: qual, geradoEm: mesAtual + '-' + pad(hoje) + 'T' + pad(agora.getHours()) + ':' + pad(agora.getMinutes()), mesAtual, ultimaSync: '',
      meses: mesesPainel, cartoes, orc, gastos, fixas: fixasMes, parcelas, livresEm, invest,
      listas: { despesa, receita: ['Salário (ele)', 'Salário (ela)', '13º/Férias', 'Outras receitas'], formas: [...cartoes.nomes, 'Pix/Conta', 'Débito automático', 'Boleto', 'Dinheiro'],
        resp: ['Ele', 'Ela', 'Casal'], ciclos: ['Receita', 'Padrão de vida', 'Investimento', 'Alavancagem', 'Eu mereço', 'Fora do ciclo'], cicloPadrao },
      recentes: ordenado.slice(0, 80), receitas: L.filter(x => x.tipo === 'Receita'), extrato: ordenado,
      ciclo: { meta: C.meta, meses: cicloMeses, acumulado: acum },
      fila: { itens: fila, total: fila.length, aprendido: {} },
      saude: { ultimaSync: '', conexoes: [], contas: [], ultimoPorForma: {} },
      config: { pronto: true, pessoas: C.pessoas.map(nome => ({ nome })), fixas: C.fixas.map(f => ({ nome: f[0], cat: f[1], dia: f[2], valor: f[3] })), meta: C.meta, emails: '',
        pluggy: false, salarios: C.salarios.map(s => ({ pessoa: s.pessoa, dia: s.dia, valor: s.valor })), cartoes: C.cartoes },
    };
  };
})();
