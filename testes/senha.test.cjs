// Troca de senha: abre o app num iPhone simulado, com o Supabase simulado (sem e-mail real),
// em cada jeito de o link do e-mail voltar, e confere a tela que aparece. Falha com código 1.
// Precisa do Chromium do Playwright: npx playwright install chromium (uma vez).
const { chromium, devices } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');   // ambiente com Playwright próprio: aponte aqui
const http = require('http'), fs = require('fs'), path = require('path');

const raiz = path.resolve(__dirname, '..');
const umd = require.resolve('@supabase/supabase-js/dist/umd/supabase.js');
const PORTA = 8777;
const srv = http.createServer((q, r) => {
  const f = path.join(raiz, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html'));
  if (!f.startsWith(raiz)) { r.writeHead(403); r.end(); return; }
  fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200); r.end(b); });
}).listen(PORTA);
const SESSAO = { access_token: 'tok', token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'ref',
  user: { id: '00000000-0000-0000-0000-00000000000a', email: 'g@x', aud: 'authenticated', role: 'authenticated' } };
let falhas = 0;

(async () => {
  const b = await chromium.launch();
  const caso = async (nome, url, espera, opts = {}) => {
    const ctx = await b.newContext({ ...devices['iPhone 14 Pro'] }); const p = await ctx.newPage();
    if (opts.pediu) await ctx.addInitScript(() => localStorage.setItem('cr_pediu_senha', String(Date.now())));
    if (opts.verificador) await ctx.addInitScript(() => localStorage.setItem('sb-snmdluuxneqgvvwocwkg-auth-token-code-verifier', JSON.stringify('verificador/PASSWORD_RECOVERY')));
    await p.route('**/*', r => {
      const u = r.request().url();
      if (u.includes('cdn.jsdelivr.net/npm/@supabase/supabase-js')) return r.fulfill({ path: umd, contentType: 'text/javascript' });
      if (u.includes('supabase.co/auth/v1/verify')) return opts.verifyFalha
        ? r.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ code: 403, error_code: 'otp_expired', msg: 'Email link is invalid or has expired' }) })
        : r.fulfill({ contentType: 'application/json', body: JSON.stringify(SESSAO) });
      if (u.includes('supabase.co/auth/v1/token')) return r.fulfill({ contentType: 'application/json', body: JSON.stringify(SESSAO) });
      if (u.includes('supabase.co/auth/v1/user')) return r.fulfill({ contentType: 'application/json', body: JSON.stringify(SESSAO.user) });
      if (u.includes('supabase.co/')) return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: false, espera: true }) });
      if (u.startsWith(`http://127.0.0.1:${PORTA}`)) return r.continue();
      return r.abort();
    });
    const erros = []; p.on('pageerror', e => erros.push(e.message));
    await p.goto(`http://127.0.0.1:${PORTA}/${url}`); await p.waitForTimeout(3500);
    const tela = (await p.textContent('#raiz').catch(() => '')).replace(/\s+/g, ' ');
    const limpo = !/token_hash|code=|error_code/.test(p.url());
    const certo = espera.test(tela) && limpo && !erros.length;
    console.log((certo ? '  ok   ' : '  FALHA ') + nome + (certo ? '' : ` (tela: "${tela.slice(0, 120)}", endereço limpo: ${limpo}, erros: ${erros.join('; ')})`));
    if (!certo) falhas++;
    await ctx.close();
  };
  console.log('senha');
  await caso('link novo abre "Nova senha"', '?token_hash=abc&type=recovery', /Nova senha/);
  await caso('link já usado avisa e volta para pedir outro', '?token_hash=velho&type=recovery', /Este link já foi usado ou venceu/, { verifyFalha: true });
  await caso('link vencido (#error_code) avisa', '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired', /Este link já foi usado ou venceu/, { pediu: true });
  await caso('e-mail antigo (?code=) em outro navegador explica', '?code=xyz', /mesmo aparelho e navegador/, { pediu: true });
  await caso('e-mail antigo (?code=) no mesmo navegador abre "Nova senha"', '?code=xyz', /Nova senha/, { pediu: true, verificador: true });
  await caso('app aberto sem link mostra a entrada', '', /Ciclo da Riqueza/);
  await b.close(); srv.close();
  console.log(falhas ? `senha: ${falhas} falha(s)` : 'senha: tudo certo');
  process.exit(falhas ? 1 : 0);
})().catch(e => { console.log('FALHA', e.message); srv.close(); process.exit(1); });
