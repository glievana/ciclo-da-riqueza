// Visual vivo: abre o app no modo demonstração (casais fictícios) num iPhone simulado e confere
// o ciclo com fluxo animado, o botão + inteiro (no Safari o vidro da barra recortava o botão),
// os ciclos da fatura que filtram a lista, "reduzir movimento" parando tudo e a linguagem do app
// (despesa, nunca "gasto"). Roda no Chromium e, se estiver instalado, também no WebKit (Safari).
// Falha com código 1.
const pw = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const http = require('http'), fs = require('fs'), path = require('path');

const raiz = path.resolve(__dirname, '..'), PORTA = 8783;
const srv = http.createServer((q, r) => {
  const f = path.join(raiz, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!f.startsWith(raiz)) { r.writeHead(403); r.end(); return; }
  fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); r.end(b); });
}).listen(PORTA);
let falhas = 0;
const ok = (cond, msg, det) => { console.log((cond ? '  ok   ' : '  FALHA ') + msg + (cond || !det ? '' : ` (${det})`)); if (!cond) falhas++; };
const espera = ms => new Promise(r => setTimeout(r, ms));

// textos que a pessoa vê, direto do código: strings e HTML com "gast" (nomes internos como d.gastos não contam)
function gastoNoCodigo() {
  const linhas = fs.readFileSync(path.join(raiz, 'index.html'), 'utf8').split(/\r?\n/), achados = [];
  linhas.forEach((l, i) => {
    if (/^\s*\/\//.test(l)) return;
    const r = /gast\w*/gi; let x;
    while ((x = r.exec(l))) {
      const antes = l.slice(0, x.index), dentroDeTexto = (antes.match(/'/g) || []).length % 2 === 1 || (antes.match(/`/g) || []).length % 2 === 1 || (antes.match(/"/g) || []).length % 2 === 1 || />[^<{}]*$/.test(antes);
      const nomeInterno = /[.\w]$/.test(antes) || /^\w*\s*[:(=[]/.test(l.slice(x.index + x[0].length).replace(/^\w+/, '')) && !/\s/.test(antes.slice(-1));
      if (dentroDeTexto && !/(\$\{|\.)\s*$/.test(antes) && !nomeInterno) achados.push(`linha ${i + 1}: ${l.slice(Math.max(0, x.index - 30), x.index + 25).trim()}`);
    }
  });
  return achados;
}

(async () => {
  const g = gastoNoCodigo();
  ok(g.length === 0, 'nenhum texto do app diz "gasto" (Receita e Despesa)', g.slice(0, 3).join(' | '));
  const termos = fs.readFileSync(path.join(raiz, 'termos.html'), 'utf8').replace(/<[^>]+>/g, ' ');
  ok(!/gast/i.test(termos), 'termos e privacidade também dizem despesa, nunca gasto', (termos.match(/.{25}gast.{15}/i) || [''])[0]);

  const motores = [['Chromium', pw.chromium, 'iPhone 14 Pro']];
  try { const w = await pw.webkit.launch(); await w.close(); motores.push(['WebKit (Safari)', pw.webkit, 'iPhone 14 Pro']); }
  catch (e) { console.log('  (WebKit não instalado: rode "npx playwright install webkit" para conferir também no Safari)'); }

  for (const [nome, motor, aparelho] of motores) {
    console.log(nome);
    const b = await motor.launch();
    // fx: nível de efeitos escolhido antes de abrir (null = Automático)
    // lento: true = celular fraco (cada quadro leva uns 60 ms o tempo todo); 'inicio' = só o carregamento pesa (5 s de quadros de 200 ms), como no iPhone em 11/12
    const abrir = async (extra = {}, { fx = 'completo', lento = false } = {}) => {
      const ctx = await b.newContext({ ...pw.devices[aparelho], ...extra }), p = await ctx.newPage(), erros = [];
      await ctx.addInitScript(([fx, lento]) => {
        if (!sessionStorage.getItem('fx-pronto')) { sessionStorage.setItem('fx-pronto', '1'); localStorage.removeItem('cr_fx_auto2'); if (fx) localStorage.setItem('cr_fx', fx); }
        if (lento) { const ate = lento === 'inicio' ? performance.now() + 5000 : Infinity, ms = lento === 'inicio' ? 200 : 60;
          const pesa = () => { const t = performance.now(); if (t > ate) return; while (performance.now() - t < ms); requestAnimationFrame(pesa); }; requestAnimationFrame(pesa); }
      }, [fx, lento]);
      // o teste corta a internet: falha de rede da IA (só no WebKit vira erro) não é erro do app
      p.on('pageerror', e => { if (!/access control checks|Failed to fetch|Load failed|NetworkError/.test(e.message)) erros.push(e.message); });
      await p.route('**/*', r => r.request().url().startsWith(`http://127.0.0.1:${PORTA}`) ? r.continue() : r.abort());
      await p.goto(`http://127.0.0.1:${PORTA}/index.html?demo=otimo`); await p.waitForSelector('.abas'); await espera(700);
      return { p, ctx, erros };
    };
    const nivel = p => p.evaluate(() => document.documentElement.dataset.fx);
    const cometasNaTela = p => p.evaluate(() => document.querySelectorAll('.diagrama animateMotion').length);

    const { p, ctx, erros } = await abrir();
    ok(await p.$('.fundo-vivo') !== null, 'fundo vivo presente');
    await p.click('#bcab'); await espera(400);
    const dg = await p.evaluate(() => ({ caixas: document.querySelectorAll('.diagrama g[data-cic], .diagrama g[data-acao], .diagrama g[data-kpi]').length,
      fluxos: document.querySelectorAll('.diagrama .fluxo').length, cometas: document.querySelectorAll('.diagrama animateMotion').length,
      textos: document.querySelector('.diagrama').textContent }));
    ok(dg.fluxos >= 6, 'ciclo com o fluxo correndo nas ligações', dg.fluxos);
    ok(dg.cometas >= 2, 'cometas dando a volta no ciclo', dg.cometas);
    ok(dg.caixas >= 7 && /RECEITA/.test(dg.textos) && /EU MEREÇO/.test(dg.textos), 'as caixas do ciclo continuam tocáveis', dg.caixas);

    // o + aparece inteiro, antes e depois de tocar
    const topoMais = () => p.evaluate(() => { const r = document.querySelector('.aba.mais .bt').getBoundingClientRect(), el = document.elementFromPoint(r.left + r.width / 2, r.top + 4);
      return !!(el && el.closest('.aba.mais')) && r.top < document.querySelector('.abas').getBoundingClientRect().top; });
    ok(await topoMais(), 'botão + inteiro, saindo acima da barra');
    await p.tap('#bmais'); await espera(700);
    ok(await p.$('.folha.on [data-mm]') !== null, 'tocar no + abre o menu de lançar');
    await p.evaluate(() => fecharLanc()); await p.waitForFunction(() => !document.querySelector('.folha.on')).catch(() => {}); await espera(700);
    let inteiro = false; for (let i = 0; i < 6 && !inteiro; i++) { inteiro = await topoMais(); if (!inteiro) await espera(300); }   // a folha ainda pode estar descendo
    ok(inteiro, 'botão + continua inteiro depois de tocar');

    // fatura: tocar num ciclo filtra os lançamentos daquele ciclo
    await p.evaluate(() => irPara('cartoes')); await espera(500);
    ok(await p.$('.cc .chip') !== null, 'cartão de crédito com chip');
    await p.tap('.cc[data-ext]'); await espera(800);
    const todos = await p.$$eval('#folha li[data-ver]', l => l.length);
    const cic = await p.$$eval('#folha [data-extcic]', l => l.map(x => x.dataset.extcic));
    ok(cic.includes('Padrão de vida') && cic.includes('Eu mereço'), 'fatura mostra Padrão de vida e Eu mereço como botões', cic.join(', '));
    await p.tap('[data-extcic="Eu mereço"]'); await espera(700);
    const eu = await p.$$eval('#folha li[data-ver]', l => l.map(x => x.textContent));
    ok(eu.length > 0 && eu.length < todos && eu.every(t => /Eu mereço/.test(t)), 'tocar em Eu mereço mostra só os lançamentos do eu mereço', `${eu.length} de ${todos}`);
    ok(await p.getAttribute('[data-extcic="Eu mereço"]', 'aria-pressed') === 'true', 'o ciclo escolhido fica marcado');
    ok(/Mostrando só Eu mereço/.test(await p.textContent('.cc-filtro')), 'aviso "Mostrando só Eu mereço"');
    await p.tap('[data-extcic="Padrão de vida"]'); await espera(700);
    const pv = await p.$$eval('#folha li[data-ver]', l => l.map(x => x.textContent));
    ok(pv.length > 0 && pv.every(t => /Padrão de vida/.test(t)), 'trocar para Padrão de vida filtra pelo novo ciclo', pv.length);
    await p.tap('#ccTodas'); await espera(700);
    ok(await p.$$eval('#folha li[data-ver]', l => l.length) === todos, '"Ver todas" volta a lista inteira');
    await p.tap('[data-extcic="Padrão de vida"]'); await espera(500); await p.tap('[data-extcic="Padrão de vida"]'); await espera(500);
    ok(await p.$$eval('#folha li[data-ver]', l => l.length) === todos, 'tocar de novo no mesmo ciclo tira o filtro');

    // Configurações: engrenagem no topo com aparência, privacidade, dados e conta
    await p.evaluate(() => fecharLanc()); await p.waitForFunction(() => !document.querySelector('.folha.on')).catch(() => {}); await espera(300);
    ok(await p.getAttribute('#bajustes', 'aria-label') === 'Configurações', 'engrenagem de Configurações no topo');
    await p.tap('#bajustes'); await espera(700);
    const aj = await p.evaluate(() => ({ titulo: document.querySelector('#folha h2').textContent, secoes: [...document.querySelectorAll('#folha .aj-t')].map(x => x.textContent),
      itens: [...document.querySelectorAll('#folha [data-aj]')].map(x => x.dataset.aj), efx: document.querySelectorAll('#folha [data-efx]').length }));
    ok(aj.titulo === 'Configurações' && ['Aparência', 'Privacidade', 'Seus dados', 'Conta'].every(t => aj.secoes.includes(t)), 'Configurações com Aparência, Privacidade, Seus dados e Conta', aj.secoes.join(', '));
    ok(aj.efx === 4 && ['pct', 'saude', 'atualizar', 'termos', 'sair'].every(t => aj.itens.includes(t)), 'efeitos visuais, só porcentagens, saúde dos dados, atualizar, termos e sair', aj.itens.join(', '));
    const antesPct = await p.evaluate(() => est.soPct);
    await p.tap('#folha [data-aj="pct"]'); await espera(400);
    ok(await p.evaluate(() => est.soPct) === !antesPct && await p.getAttribute('#folha [data-aj="pct"]', 'aria-pressed') === String(!antesPct), '"Mostrar só porcentagens" liga e desliga pelas Configurações');
    await p.tap('#folha [data-aj="pct"]'); await espera(300);
    const textoAjustes = await p.evaluate(() => document.querySelector('#folha').innerText);
    await p.tap('#folha [data-aj="saude"]'); await espera(900);
    ok(await p.$('.folha.on') !== null && await p.evaluate(() => document.querySelector('#folha h2').textContent) !== 'Configurações', 'item de dados abre a folha certa');

    // textos das telas e folhas: nada de "gasto"
    await p.evaluate(() => fecharLanc()); await espera(300);
    const vistos = [textoAjustes];
    for (const t of ['ciclo', 'mes', 'cartoes', 'desafio']) { await p.evaluate(t => irPara(t), t); await espera(400); vistos.push(await p.evaluate(() => document.querySelector('#main').innerText + ' ' + [...document.querySelectorAll('[aria-label],[placeholder]')].map(e => (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('placeholder') || '')).join(' '))); }
    await p.evaluate(() => { novo.tipo = 'Despesa'; novoLanc(); }); await espera(500);
    vistos.push(await p.evaluate(() => document.querySelector('#folha').innerText + ' ' + [...document.querySelectorAll('#folha [aria-label],#folha [placeholder]')].map(e => (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('placeholder') || '')).join(' ')));
    const txt = vistos.join(' ');
    ok(!/gast/i.test(txt), 'telas e lançamento sem a palavra "gasto"', (txt.match(/.{20}gast.{20}/i) || [''])[0]);
    ok(/Despesa/.test(txt), 'telas usam "Despesa"');
    ok(erros.length === 0, 'nenhum erro no app', erros[0]);
    await ctx.close();

    // reduzir movimento: nada se mexe
    const r = await abrir({ reducedMotion: 'reduce' }, { fx: null });
    await r.p.click('#bcab'); await espera(400);
    const mov = await r.p.evaluate(() => ({ rodando: document.getAnimations().filter(a => a.playState === 'running').length, cometas: document.querySelectorAll('animateMotion').length }));
    ok(mov.rodando === 0 && mov.cometas === 0, 'com "reduzir movimento" nenhuma animação roda', JSON.stringify(mov));
    ok(await nivel(r.p) === 'minimo', 'no Automático, "reduzir movimento" do celular vale como Mínimo');
    await r.p.tap('#bajustes'); await espera(600);
    ok(/Reduzir movimento/.test(await r.p.textContent('#efxNota')), 'Configurações explicam que o celular está com "Reduzir movimento"');
    await r.p.tap('[data-efx="completo"]'); await espera(400);
    ok(await nivel(r.p) === 'completo', 'escolhendo Completo no app, os efeitos voltam mesmo com "reduzir movimento"');
    await r.ctx.close();

    // o carregamento pesado do começo não pode derrubar os efeitos (no iPhone, em 11/12, a v57 caía no Mínimo).
    // Só vale se esta máquina roda o Completo liso: o navegador do teste desenha sem placa de vídeo e, com o computador
    // ocupado, o próprio Completo cai para poucos quadros por segundo (aí descer de nível é o certo).
    const mediana = p => p.evaluate(() => new Promise(res => { const d = []; let ant = 0; const ini = performance.now();
      const q = t => { if (ant) d.push(t - ant); ant = t; if (t - ini < 3000) requestAnimationFrame(q); else { d.sort((a, b) => a - b); res(Math.round(1000 / d[Math.floor(d.length / 2)])); } }; requestAnimationFrame(q); }));
    const bc = await abrir({}, { fx: 'completo' }); await espera(2000);
    const base = await mediana(bc.p); await bc.ctx.close();
    if (base < 40) console.log(`  (pulado: esta máquina roda o Completo a ${base} quadros por segundo agora; a conferência do começo pesado só vale com 40 ou mais)`);
    else {
      const c = await abrir({}, { fx: null, lento: 'inicio' });
      await espera(12000);
      ok(await nivel(c.p) === 'completo', 'celular bom com começo pesado continua no Completo', JSON.stringify({ base, ...(await c.p.evaluate(() => FX.ultima)) }));
      await c.ctx.close();
    }

    // efeitos visuais no automático: num celular que engasga, o app desce sozinho até o Mínimo
    const l = await abrir({}, { fx: null, lento: true });
    ok(await nivel(l.p) === 'completo', 'automático começa no Completo');
    await l.p.waitForFunction(() => document.documentElement.dataset.fx === 'leve', null, { timeout: 30000 }).catch(() => {});
    ok(await nivel(l.p) === 'leve', 'celular lento: primeiro desce para o Leve', JSON.stringify(await l.p.evaluate(() => FX.ultima)));
    await l.p.waitForFunction(() => document.documentElement.dataset.fx === 'minimo', null, { timeout: 30000 }).catch(() => {});
    const med = await l.p.evaluate(() => FX.ultima);
    ok(await nivel(l.p) === 'minimo', 'celular lento: desce para Leve e depois para Mínimo sozinho', JSON.stringify(med));
    await l.p.click('#bcab').catch(() => {}); await espera(300);
    ok(await cometasNaTela(l.p) === 0, 'no Mínimo não há cometas');
    ok(await l.p.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').length) === 0, 'no Mínimo nenhuma animação roda');
    await l.p.goto(`http://127.0.0.1:${PORTA}/index.html?demo=otimo`); await l.p.waitForSelector('.abas'); await espera(300);
    ok(await nivel(l.p) === 'minimo', 'ao abrir de novo, já começa no nível que funcionou');
    // a escolha da pessoa vale mais que a medição
    await l.p.tap('#bajustes'); await espera(700);
    ok(await l.p.$('#folha [data-efx="auto"][aria-pressed="true"]') !== null, 'Configurações mostram Efeitos visuais em Automático');
    ok(/Agora: Mínimo/.test(await l.p.textContent('#efxNota')), 'nota diz o nível que o automático escolheu');
    await l.p.tap('[data-efx="completo"]'); await espera(400);
    ok(await nivel(l.p) === 'completo' && await l.p.getAttribute('[data-efx="completo"]', 'aria-pressed') === 'true', 'escolher Completo liga tudo na hora');
    await l.p.evaluate(() => fecharLanc()); await l.p.evaluate(() => irPara('ciclo')); await espera(400);
    ok(await cometasNaTela(l.p) >= 2, 'com Completo os cometas voltam ao ciclo');
    await espera(6000);
    ok(await nivel(l.p) === 'completo', 'escolhido Completo, o app não desce sozinho mesmo engasgando');
    await l.p.goto(`http://127.0.0.1:${PORTA}/index.html?demo=otimo`); await l.p.waitForSelector('.abas'); await espera(300);
    ok(await nivel(l.p) === 'completo', 'a escolha fica guardada no celular');
    await l.p.tap('#bajustes'); await espera(700); await l.p.tap('[data-efx="leve"]'); await espera(400);
    const leve = await l.p.evaluate(() => ({ vidro: getComputedStyle(document.querySelector('.abas'), '::before').backdropFilter || getComputedStyle(document.querySelector('.abas'), '::before').webkitBackdropFilter,
      fundo: getComputedStyle(document.querySelector('.fundo-vivo i')).animationName, cometas: document.querySelectorAll('.diagrama animateMotion').length, fluxo: document.querySelectorAll('.diagrama .fluxo').length }));
    ok(leve.vidro === 'none' && leve.fundo === 'none' && leve.cometas === 0 && leve.fluxo >= 6, 'Leve: sem vidro, fundo parado, sem cometas e com o fluxo do ciclo', JSON.stringify(leve));
    ok(l.erros.length === 0, 'nenhum erro ao trocar os efeitos', l.erros[0]);
    await l.ctx.close();
    await b.close();
  }
  srv.close();
  console.log(falhas ? `\n${falhas} falha(s)` : '\nvisual: tudo certo');
  process.exit(falhas ? 1 : 0);
})().catch(e => { console.error(e); srv.close(); process.exit(1); });
