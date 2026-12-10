// Fonte dos dados: abre o app num iPhone simulado, em 09/12/2026, com o casal fictício
// (fixtures/ficticio.json) servido de dois jeitos — pela "planilha" (Apps Script simulado) e pelo
// Supabase simulado (tabelas) — e confere que as telas mostram exatamente o mesmo, e que lendo do
// Supabase o lançamento é gravado no Supabase e nada vai para a planilha. Falha com código 1.
const { chromium, devices } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const http = require('http'), fs = require('fs'), path = require('path');

const raiz = path.resolve(__dirname, '..');
const umd = require.resolve('@supabase/supabase-js/dist/umd/supabase.js');
const calc = require(path.join(raiz, 'calculos.js'));
const PORTA = 8778, HOJE = '2026-12-09T10:00';
const srv = http.createServer((q, r) => {
  const f = path.join(raiz, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!f.startsWith(raiz)) { r.writeHead(403); r.end(); return; }
  fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); r.end(b); });
}).listen(PORTA);
let falhas = 0;
const ok = (cond, msg, det) => { console.log((cond ? '  ok   ' : '  FALHA ') + msg + (cond || !det ? '' : ` (${det})`)); if (!cond) falhas++; };

(async () => {
  const { fonteFicticia } = await import('./fixtures/ficticio.mjs');
  const F = fonteFicticia();
  // o que a planilha devolveria: o mesmo formato, montado com os mesmos dados
  const daPlanilha = Object.assign(calc.montarDados(F, { hoje: HOJE }), { fonte: undefined, _parcOk: undefined });
  const b = await chromium.launch();

  async function abrir(fonte, telas) {
    const ctx = await b.newContext({ ...devices['iPhone 14 Pro'] }); const p = await ctx.newPage();
    await p.clock.setFixedTime(new Date(HOJE));
    await ctx.addInitScript(f => { localStorage.setItem('cr_chave', 'chave-ficticia'); localStorage.setItem('cr_nome', 'Ana'); localStorage.setItem('cr_resp', 'Ela'); if (f) localStorage.setItem('cr_fonte', f); }, fonte);
    const pedidos = { planilhaGet: 0, planilhaPost: 0, tabelas: new Set(), gravacoes: [], pluggy: 0 };
    await p.route('**/*', r => {
      const q = r.request(), u = q.url();
      if (u.includes('cdn.jsdelivr.net/npm/@supabase/supabase-js')) return r.fulfill({ path: umd, contentType: 'text/javascript' });
      const t = (u.match(/supabase\.co\/rest\/v1\/([a-z_]+)/) || [])[1];
      if (u.includes('/functions/v1/pluggy')) {   // com os cabeçalhos CORS que a função devolve
        const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info, x-sync-segredo', 'Access-Control-Allow-Methods': 'POST, OPTIONS' };
        if (q.method() === 'OPTIONS') return r.fulfill({ status: 200, headers: cors, body: 'ok' });
        pedidos.pluggy++; return r.fulfill({ headers: cors, contentType: 'application/json', body: '{"ok":true,"res":[{"ok":true,"msg":"OK"}]}' }); }
      if (u.includes('/rest/v1/rpc/meus_espacos')) return r.fulfill({ contentType: 'application/json', body: '[1]' });
      if (t && q.method() !== 'GET') { pedidos.gravacoes.push({ tabela: t, metodo: q.method(), corpo: JSON.parse(q.postData() || 'null') }); return r.fulfill({ status: 201, contentType: 'application/json', body: '' }); }
      if (t) { pedidos.tabelas.add(t); const linhas = t === 'config' ? [F.config] : F[t] || []; return r.fulfill({ contentType: 'application/json', body: JSON.stringify(linhas) }); }
      if (u.includes('supabase.co/auth/v1/')) return r.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
      if (u.includes('script.google.com')) {
        if (q.method() === 'POST') { pedidos.planilhaPost++; return r.fulfill({ contentType: 'application/json', body: '{"ok":true}' }); }
        pedidos.planilhaGet++; return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, dados: daPlanilha }) });
      }
      if (u.startsWith(`http://127.0.0.1:${PORTA}`)) return r.continue();
      return r.abort();
    });
    const erros = []; p.on('pageerror', e => erros.push(e.message));
    await p.goto(`http://127.0.0.1:${PORTA}/`); await p.waitForTimeout(2500);
    const textos = {};
    for (const tela of telas) {
      await p.evaluate(t => irPara(t), tela).catch(e => erros.push(e.message)); await p.waitForTimeout(300);
      textos[tela] = (await p.textContent('#raiz').catch(() => '')).replace(/\s+/g, ' ');
    }
    // grava um lançamento do jeito que o app grava (gravarFundo → fetch na API da planilha)
    const gravou = await p.evaluate(async () => {
      const l = { tipo: 'Despesa', valor: 42.5, desc: 'Teste fonte', cat: 'Mercado', ciclo: 'Padrão de vida', resp: 'Ela', forma: 'Cartão Inter', data: '2026-12-28' };
      try { const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ k: chave(), acao: 'lancar', l }) }); return await r.json(); } catch (e) { return { ok: false, erro: e.message }; }
    });
    // Atualizar sem banco conectado e depois com banco conectado (a Edge Function "pluggy" só é chamada lendo do Supabase)
    await p.evaluate(() => document.querySelector('#sync').click()); await p.waitForTimeout(1200);
    const pluggySem = pedidos.pluggy;
    // o relógio do teste está parado: sem isto, a proteção contra toque duplo (450 ms) engoliria o 2º toque
    await p.evaluate(() => { est.d.config = Object.assign({}, est.d.config || {}, { pluggy: true }); toqueUlt = null; });
    await p.evaluate(() => document.querySelector('#sync').click()); await p.waitForTimeout(1500);
    const toastFim = await p.textContent('#toast'), toastTxt = toastFim !== 'Atualizado';
    await ctx.close();
    return { textos, erros, pedidos, gravou, pluggySem, toastTxt, toastFim };
  }

  console.log('fonte');
  const TELAS = ['ciclo', 'cartoes'];
  const pl = await abrir(null, TELAS), sb = await abrir('supabase', TELAS);
  ok(pl.pedidos.planilhaGet > 0 && !pl.pedidos.tabelas.size, 'sem escolher a fonte, o app continua lendo da planilha');
  ok(sb.pedidos.planilhaGet === 0 && sb.pedidos.tabelas.has('lancamentos') && sb.pedidos.tabelas.has('config'), 'com ?fonte=supabase, lê as tabelas e não a planilha', [...sb.pedidos.tabelas].join(','));
  ok(!pl.erros.length && !sb.erros.length, 'nenhum erro na tela', pl.erros.concat(sb.erros).join('; '));
  ok(/10\.800/.test(sb.textos.ciclo), 'Ciclo de dez/26 mostra a receita de R$ 10.800', sb.textos.ciclo.slice(0, 160));
  TELAS.forEach(t => ok(pl.textos[t] === sb.textos[t] && pl.textos[t].length > 200, `tela "${t}" igual nas duas fontes`,
    (() => { const a = pl.textos[t], c = sb.textos[t]; let i = 0; while (i < a.length && a[i] === c[i]) i++; return `planilha: "…${a.slice(i - 30, i + 50)}" x supabase: "…${c.slice(i - 30, i + 50)}"`; })()));
  const ins = sb.pedidos.gravacoes.find(g => g.tabela === 'lancamentos' && g.metodo === 'POST');
  const linha = ins && (Array.isArray(ins.corpo) ? ins.corpo[0] : ins.corpo);
  ok(sb.gravou.ok === true && sb.pedidos.planilhaPost === 0, 'lendo do Supabase, nada é gravado na planilha', JSON.stringify(sb.gravou));
  ok(linha && linha.espaco_id === 1 && linha.descricao === 'Teste fonte' && linha.valor === 42.5 && linha.competencia === '2027-02' && linha.ciclo === 'Padrão de vida',
    'o lançamento vai para a tabela do Supabase, com a competência da fatura do Inter (fev/27)', JSON.stringify(sb.pedidos.gravacoes));
  ok(pl.gravou.ok === true && pl.pedidos.planilhaPost === 1 && !pl.pedidos.gravacoes.length, 'lendo da planilha, a gravação continua indo para a planilha');
  ok(sb.pluggySem === 0 && sb.pedidos.pluggy === 1 && !sb.toastTxt, 'Atualizar lendo do Supabase com banco conectado pede a leitura dos bancos ao servidor (sem banco, não pede)', sb.pluggySem + '/' + sb.pedidos.pluggy + ' ' + sb.toastFim);
  ok(pl.pedidos.pluggy === 0, 'lendo da planilha, o Atualizar não chama o servidor (a planilha continua sincronizando sozinha)');
  await b.close(); srv.close();
  console.log(falhas ? `fonte: ${falhas} falha(s)` : 'fonte: tudo certo');
  process.exit(falhas ? 1 : 0);
})().catch(e => { console.log('FALHA', e.message); srv.close(); process.exit(1); });
