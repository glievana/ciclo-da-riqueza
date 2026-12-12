// Entrada com conta depois da migração (caso real de 12/12/2026): o celular do casal tinha o login antigo
// (chave da planilha), a planilha foi desligada (Apps Script apagado) e o endereço não tinha ?fonte=supabase.
// O app ficava preso entre "Abrindo…" e "Carregando…": a leitura da planilha falhava, voltava para o login,
// o login abria o app de novo, e assim sem fim. Abre o app num iPhone simulado, com sessão aberta e o
// Supabase simulado, e confere: espaço já copiado lê do Supabase sozinho; espaço ainda na planilha continua
// na planilha; se nada responde, aparece "Tentar de novo" em vez do laço. Falha com código 1.
const { chromium, devices } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const http = require('http'), fs = require('fs'), path = require('path');

const raiz = path.resolve(__dirname, '..');
const umd = require.resolve('@supabase/supabase-js/dist/umd/supabase.js');
const calc = require(path.join(raiz, 'calculos.js'));
const PORTA = 8782, HOJE = '2026-12-09T10:00';
const API_FIC = 'https://script.google.com/macros/s/planilha-ficticia/exec';
const srv = http.createServer((q, r) => {
  const f = path.join(raiz, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!f.startsWith(raiz)) { r.writeHead(403); r.end(); return; }
  fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { 'Content-Type': f.endsWith('.js') ? 'text/javascript' : f.endsWith('.html') ? 'text/html' : 'application/octet-stream' }); r.end(b); });
}).listen(PORTA);
let falhas = 0;
const ok = (cond, msg, det) => { console.log((cond ? '  ok   ' : '  FALHA ') + msg + (cond || !det ? '' : ` (${det})`)); if (!cond) falhas++; };
const USER = '00000000-0000-0000-0000-00000000000a';

(async () => {
  const { fonteFicticia } = await import('./fixtures/ficticio.mjs');
  const F = fonteFicticia();
  const daPlanilha = Object.assign(calc.montarDados(F, { hoje: HOJE }), { fonte: undefined, _parcOk: undefined });
  const b = await chromium.launch();

  // migrado: o espaço tem configuração no Supabase; planilha: 'apagada' (Apps Script excluído) ou 'ok'
  // celular: 'antigo' (login pela chave da planilha), 'conta' (já entrou com a conta antes), 'saiu' (alguém saiu e ficou a fonte dele)
  async function abrir({ migrado, planilha, url = '', celular = 'antigo', sair = false }) {
    const ctx = await b.newContext({ ...devices['iPhone 14 Pro'] }); const p = await ctx.newPage();
    await p.clock.setFixedTime(new Date(HOJE));
    const exp = Math.floor(new Date(HOJE).getTime() / 1000) + 3600;
    await ctx.addInitScript(([user, api, expira, cel]) => {
      if (sessionStorage.getItem('pronto')) return; sessionStorage.setItem('pronto', '1');   // só na 1ª abertura: o app recarrega depois do login
      const ses = { access_token: 'tok', token_type: 'bearer', expires_in: 3600, expires_at: expira, refresh_token: 'ref',
        user: { id: user, email: 'g@x', aud: 'authenticated', role: 'authenticated', user_metadata: { nome: 'Ana' } } };
      localStorage.setItem('sb-snmdluuxneqgvvwocwkg-auth-token', JSON.stringify(ses));
      localStorage.setItem('cr_aceite_ok', user + '|1.0');
      // o celular como estava: login antigo pela chave da planilha, sem escolher a fonte
      if (cel === 'saiu') { localStorage.setItem('cr_fonte', 'supabase'); return; }
      localStorage.setItem('cr_chave', 'chave-ficticia'); localStorage.setItem('cr_api', api);
      localStorage.setItem('cr_nome', 'Ana'); localStorage.setItem('cr_resp', 'Ela');
      if (cel === 'conta') localStorage.setItem('cr_conta_user', user);
    }, [USER, API_FIC, exp, celular]);
    const pedidos = { planilhaGet: 0, meuEspaco: 0, tabelas: new Set() };
    await p.route('**/*', r => {
      const q = r.request(), u = q.url();
      if (u.includes('cdn.jsdelivr.net/npm/@supabase/supabase-js')) return r.fulfill({ path: umd, contentType: 'text/javascript' });
      if (u.includes('/rest/v1/rpc/meu_espaco')) { pedidos.meuEspaco++; return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, api: API_FIC, chave: 'chave-ficticia', papel: 'titular', nome: 'Ana' }) }); }
      if (u.includes('/rest/v1/rpc/')) return r.fulfill({ contentType: 'application/json', body: '[1]' });
      const t = (u.match(/supabase\.co\/rest\/v1\/([a-z_]+)/) || [])[1];
      if (t === 'erros_app') return r.fulfill({ status: 201, contentType: 'application/json', body: '' });
      if (t) { pedidos.tabelas.add(t); const linhas = !migrado ? [] : t === 'config' ? [F.config] : F[t] || []; return r.fulfill({ contentType: 'application/json', body: JSON.stringify(linhas) }); }
      if (u.includes('supabase.co/auth/v1/user')) return r.fulfill({ contentType: 'application/json', body: '{}' });
      if (u.includes('supabase.co/auth/v1/')) return r.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
      if (u.includes('script.google.com')) {
        pedidos.planilhaGet++;
        if (planilha === 'apagada') return r.fulfill({ status: 404, contentType: 'text/html', body: '<html><body>Desculpe, não foi possível abrir o arquivo.</body></html>' });
        return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, dados: daPlanilha }) });
      }
      if (u.startsWith(`http://127.0.0.1:${PORTA}`)) return r.continue();
      return r.abort();
    });
    const erros = []; p.on('pageerror', e => erros.push(e.message));
    await p.goto(`http://127.0.0.1:${PORTA}/${url}`); await p.waitForTimeout(4000);
    const tela = (await p.textContent('#raiz').catch(() => '')).replace(/\s+/g, ' ');
    const fonte = await p.evaluate(() => localStorage.getItem('cr_fonte'));
    let depoisDeSair = null;
    if (sair) {
      await p.evaluate(() => { localStorage.setItem('cr_erros_fila', '[]'); sairConta(); }).catch(() => {}); await p.waitForTimeout(1500);
      depoisDeSair = await p.evaluate(() => ['cr_fonte', 'cr_convite', 'cr_erros_fila', 'cr_conta_user', 'cr_chave'].filter(k => localStorage.getItem(k) != null)).catch(e => [e.message]);
    }
    await ctx.close();
    return { tela, fonte, pedidos, erros, depoisDeSair };
  }

  console.log('entrada');
  const a = await abrir({ migrado: true, planilha: 'apagada' });
  ok(a.fonte === 'supabase' && a.pedidos.tabelas.has('lancamentos'), 'espaço já copiado para o Supabase: lê do Supabase sem ?fonte=supabase no link', `fonte ${a.fonte}, tabelas ${[...a.pedidos.tabelas]}`);
  ok(/10\.800/.test(a.tela) && !/Abrindo|Carregando/.test(a.tela), 'abre o Ciclo (receita de R$ 10.800), sem ficar preso em "Abrindo…" / "Carregando…"', a.tela.slice(0, 140));
  ok(a.pedidos.meuEspaco <= 2, 'sem laço: entra uma vez só', `${a.pedidos.meuEspaco} entradas`);
  ok(!a.erros.length, 'nenhum erro na tela', a.erros.join('; '));

  const m = await abrir({ migrado: false, planilha: 'ok' });
  ok(m.fonte !== 'supabase' && m.pedidos.planilhaGet > 0 && /10\.800/.test(m.tela), 'espaço ainda na planilha (mentorados até janeiro): continua lendo da planilha', `fonte ${m.fonte}, tela ${m.tela.slice(0, 80)}`);

  const x = await abrir({ migrado: false, planilha: 'apagada' });
  ok(/Tentar de novo/.test(x.tela) && x.pedidos.meuEspaco <= 2, 'nada responde: mostra "Tentar de novo" em vez de voltar para o login sem fim', `${x.pedidos.meuEspaco} entradas, tela: ${x.tela.slice(0, 120)}`);

  const c = await abrir({ migrado: true, planilha: 'ok', celular: 'conta', sair: true });
  ok(c.fonte === 'supabase' && c.pedidos.planilhaGet === 0 && /10\.800/.test(c.tela), 'celular que já tinha entrado com a conta: espaço copiado depois passa a ler do Supabase ao abrir, mesmo com a planilha ainda no ar', `fonte ${c.fonte}, planilha ${c.pedidos.planilhaGet}`);
  ok(c.depoisDeSair && !c.depoisDeSair.length, 'Sair apaga a fonte, o convite guardado e a fila de erros de quem saiu', JSON.stringify(c.depoisDeSair));
  const s = await abrir({ migrado: false, planilha: 'ok', celular: 'saiu' });
  ok(s.fonte !== 'supabase' && s.pedidos.planilhaGet > 0 && /10\.800/.test(s.tela), 'outra pessoa entra no mesmo celular com o espaço ainda na planilha: não herda o Supabase de quem saiu', `fonte ${s.fonte}, tela ${s.tela.slice(0, 80)}`);

  const pl = await abrir({ migrado: true, planilha: 'ok', url: '?fonte=planilha' });
  ok(pl.fonte === 'planilha' && pl.pedidos.planilhaGet > 0, '?fonte=planilha no endereço continua valendo (volta para a planilha, se um dia precisar)', `fonte ${pl.fonte}`);

  ok(!/Carregando a demonstração/.test(require('fs').readFileSync(path.join(raiz, 'index.html'), 'utf8').match(/function montarVazio[^\n]*/)[0].replace(/DEMO \? 'Carregando a demonstração…'/, '')),
    'fora da demonstração, a espera diz só "Carregando…"');
  await b.close(); srv.close();
  console.log(falhas ? `entrada: ${falhas} falha(s)` : 'entrada: tudo certo');
  process.exit(falhas ? 1 : 0);
})().catch(e => { console.log('FALHA', e.message); srv.close(); process.exit(1); });
