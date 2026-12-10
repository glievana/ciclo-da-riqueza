// Visual vivo: abre o app no modo demonstração (casais fictícios) num iPhone simulado e confere
// o ciclo com fluxo animado, o botão + inteiro (no Safari o vidro da barra recortava o botão),
// os ciclos da fatura que filtram a lista, "reduzir movimento" parando tudo e a linguagem do app
// (despesa, nunca "gasto"). Roda no Chromium e, se estiver instalado, também no WebKit (Safari).
// Falha com código 1.
const pw = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const http = require('http'), fs = require('fs'), path = require('path');

const raiz = path.resolve(__dirname, '..'), PORTA = 8779;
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

  const motores = [['Chromium', pw.chromium, 'iPhone 14 Pro']];
  try { const w = await pw.webkit.launch(); await w.close(); motores.push(['WebKit (Safari)', pw.webkit, 'iPhone 14 Pro']); }
  catch (e) { console.log('  (WebKit não instalado: rode "npx playwright install webkit" para conferir também no Safari)'); }

  for (const [nome, motor, aparelho] of motores) {
    console.log(nome);
    const b = await motor.launch();
    const abrir = async (extra = {}) => {
      const ctx = await b.newContext({ ...pw.devices[aparelho], ...extra }), p = await ctx.newPage(), erros = [];
      p.on('pageerror', e => erros.push(e.message));
      await p.route('**/*', r => r.request().url().startsWith(`http://127.0.0.1:${PORTA}`) ? r.continue() : r.abort());
      await p.goto(`http://127.0.0.1:${PORTA}/index.html?demo=otimo`); await p.waitForSelector('.abas'); await espera(700);
      return { p, ctx, erros };
    };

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
    await p.evaluate(() => fecharLanc()); await espera(500);
    ok(await topoMais(), 'botão + continua inteiro depois de tocar');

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

    // textos das telas e folhas: nada de "gasto"
    await p.evaluate(() => fecharLanc()); await espera(300);
    const vistos = [];
    for (const t of ['ciclo', 'mes', 'cartoes', 'desafio']) { await p.evaluate(t => irPara(t), t); await espera(400); vistos.push(await p.evaluate(() => document.querySelector('#main').innerText + ' ' + [...document.querySelectorAll('[aria-label],[placeholder]')].map(e => (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('placeholder') || '')).join(' '))); }
    await p.evaluate(() => { novo.tipo = 'Despesa'; novoLanc(); }); await espera(500);
    vistos.push(await p.evaluate(() => document.querySelector('#folha').innerText + ' ' + [...document.querySelectorAll('#folha [aria-label],#folha [placeholder]')].map(e => (e.getAttribute('aria-label') || '') + ' ' + (e.getAttribute('placeholder') || '')).join(' ')));
    const txt = vistos.join(' ');
    ok(!/gast/i.test(txt), 'telas e lançamento sem a palavra "gasto"', (txt.match(/.{20}gast.{20}/i) || [''])[0]);
    ok(/Despesa/.test(txt), 'telas usam "Despesa"');
    ok(erros.length === 0, 'nenhum erro no app', erros[0]);
    await ctx.close();

    // reduzir movimento: nada se mexe
    const r = await abrir({ reducedMotion: 'reduce' });
    await r.p.click('#bcab'); await espera(400);
    const mov = await r.p.evaluate(() => ({ rodando: document.getAnimations().filter(a => a.playState === 'running').length, cometas: document.querySelectorAll('animateMotion').length }));
    ok(mov.rodando === 0 && mov.cometas === 0, 'com "reduzir movimento" nenhuma animação roda', JSON.stringify(mov));
    await r.ctx.close();
    await b.close();
  }
  srv.close();
  console.log(falhas ? `\n${falhas} falha(s)` : '\nvisual: tudo certo');
  process.exit(falhas ? 1 : 0);
})().catch(e => { console.error(e); srv.close(); process.exit(1); });
