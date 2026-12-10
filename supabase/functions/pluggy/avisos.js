// Avisos por e-mail, que antes saíam do Apps Script da planilha do casal (lido em 10/12/2026):
//   montarResumo_ / resumoSemanal → resumo da semana, toda segunda às 8h
//   avisoPagueSe_                 → "pague-se primeiro" quando cai uma receita (depois de cada sincronização)
// e um aviso novo: conexão com o banco que precisa de atenção (no máximo um por dia).
//
// Só envia para o espaço com config.avisos_email ligado e e-mails em config.emails. Cada aviso
// enviado fica em avisos_enviados, para não repetir. Os números do resumo vêm de montarDados()
// (calculos.js), os mesmos da tela do app.
// Sem dependências: roda no Deno (Edge Function) e no Node (testes/avisos.test.mjs).

export const APP_URL = 'https://ciclodariqueza.app.br/';
const DIA = 864e5;
const pad = n => String(n).padStart(2, '0');
const r2 = v => Math.round((+v || 0) * 100) / 100;
const somaDias = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * DIA).toISOString().slice(0, 10);
const ddmm = d => d.slice(8, 10) + '/' + d.slice(5, 7);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function brl(v) {
  const n = Math.round(Math.abs(v) * 100) / 100;
  const [i, d] = n.toFixed(2).split('.');
  return (v < 0 ? '-' : '') + 'R$ ' + i.replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + d;
}

// "AAAA-MM-DD" e "AAAA-MM-DDTHH:MM" no horário de São Paulo
export function agoraSP(agora) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(agora).map(x => [x.type, x.value]));
  const dia = `${p.year}-${p.month}-${p.day}`;
  return { dia, hora: `${dia}T${p.hour}:${p.minute}` };
}

export const destinatarios = cfg => String((cfg && cfg.emails) || '').split(/[\s,;]+/).map(s => s.trim()).filter(s => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s));

// ---------------------------------------------------------------- resumo da semana (montarResumo_)
// d: o que montarDados() devolve; hoje: "AAAA-MM-DD" em São Paulo.
// Mesma conta da planilha, com uma diferença pedida pelo Gabriel em 10/12/2026: "Fora do ciclo"
// (transferências, reembolsos, o que já foi conciliado) e Investimento aparecem à parte e não entram
// nas despesas, no "cabe por dia" nem nas maiores categorias.
export const CICLOS_DESPESA = ['Padrão de vida', 'Eu mereço', 'Alavancagem', 'A classificar'];
export function montarResumo(d, hoje) {
  const zero = hoje, ini = somaDias(hoje, -7), mesAtual = hoje.slice(0, 7);
  const sinal = l => (l.tipo === 'Despesa' ? 1 : l.tipo === 'Estorno' ? -1 : 0);
  const grupo = l => (l.ciclo === 'Fora do ciclo' ? 'fora' : l.ciclo === 'Investimento' ? 'invest' : 'ciclo');
  const sem = { ciclo: 0, fora: 0, invest: 0 }, nSem = { ciclo: 0, fora: 0, invest: 0 };
  const mesG = { ciclo: 0, fora: 0, invest: 0 }, nMes = { ciclo: 0, fora: 0, invest: 0 };
  const porCat = {}, porCiclo = {};
  let aClassificar = 0;
  (d.extrato || []).forEach(l => {
    const s = sinal(l); if (!s) return;
    const v = s * l.valor, g = grupo(l);
    if (l.data >= ini && l.data < zero) { sem[g] += v; nSem[g]++; }
    if (l.comp === mesAtual) {
      mesG[g] += v; nMes[g]++;
      if (g === 'ciclo') {
        const c = l.cat || 'Outros'; porCat[c] = (porCat[c] || 0) + v;
        const k = CICLOS_DESPESA.includes(l.ciclo) ? l.ciclo : 'A classificar';
        porCiclo[k] = (porCiclo[k] || 0) + v;
        if (k === 'A classificar' && l.tipo === 'Despesa') aClassificar++;
      }
    }
  });
  const semana = r2(sem.ciclo), semanaFora = r2(sem.fora), semanaInvest = r2(sem.invest), nSemana = nSem.ciclo, nSemanaFora = nSem.fora;
  const mes = r2(mesG.ciclo), mesFora = r2(mesG.fora), mesInvest = r2(mesG.invest), nMesFora = nMes.fora;
  const top = Object.entries(porCat).map(([c, v]) => [c, r2(v)]).sort((a, b) => b[1] - a[1]).slice(0, 3);
  const ciclos = CICLOS_DESPESA.filter(c => porCiclo[c]).map(c => [c, r2(porCiclo[c])]);

  // previsão do mês: total de receitas previsto e aporte mínimo (aba Previsão)
  const pm = (d.meses || []).find(m => m.mes === mesAtual) || {};
  const renda = r2(pm.recPrev || 0), aporte = r2((d.invest && d.invest.aporteMin) || 0);
  const [a, m] = mesAtual.split('-').map(Number), fimMes = new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10);
  const diasFalta = Math.round((Date.parse(fimMes) - Date.parse(zero)) / DIA) + 1;
  const sobra = renda - aporte - mes;
  const porDia = renda ? r2(sobra / diasFalta) : null;

  // cartões: fatura do mês ÷ limite (a fatura é a conta real a pagar: inclui tudo; a planilha só olhava os dois primeiros)
  const cm = ((d.cartoes && d.cartoes.meses) || []).find(x => x.mes === mesAtual) || { porCartao: [] };
  const cartoes = ((d.config && d.config.cartoes) || []).map((c, i) => {
    const f = r2(((cm.porCartao || [])[i] || {}).fatura || 0), l = +c.limite || 0, p = l ? f / l : null;
    return { n: String(c.nome).replace(/^Cartão\s+/i, ''), f, p, cor: p === null ? '⚪' : p >= 0.9 ? '🔴' : p >= 0.7 ? '🟡' : '🟢' };
  });

  const casal = ((d.config && d.config.pessoas) || []).length > 1;
  const titulo = 'Resumo financeiro' + (casal ? ' do casal' : '');
  const statusDia = porDia === null ? 'Preencham a receita prevista do mês no app'
    : porDia < 0 ? '🔴 A receita prevista do mês já foi ultrapassada' : '🟢 Ainda cabem ' + brl(porDia) + ' por dia';
  const periodo = ddmm(ini) + ' a ' + ddmm(somaDias(zero, -1));
  const assunto = '💰 Resumo da semana (' + periodo + '): ' + brl(semana) + ' de despesas';
  const pct = c => (c.p !== null ? ' (' + Math.round(c.p * 100) + '% do limite)' : '');
  const lanc = n => n + (n === 1 ? ' lançamento' : ' lançamentos');
  const FORA = 'Fora do ciclo (já conciliado)';
  const nomeCiclo = c => (c === 'A classificar' && aClassificar ? c + ' (' + lanc(aClassificar) + ' para classificar no app)' : c);

  const texto = [
    titulo + ' — semana de ' + periodo, '',
    'Despesas da semana: ' + brl(semana) + ' (' + lanc(nSemana) + ')',
    ...(nSemanaFora ? [FORA + ': ' + brl(semanaFora) + ' (' + lanc(nSemanaFora) + ')'] : []),
    ...(semanaInvest ? ['Investido na semana: ' + brl(semanaInvest)] : []), '',
    'Despesas do mês até agora: ' + brl(mes) + (renda ? ' de ' + brl(renda) + ' de receita prevista' : ''),
    statusDia + (porDia !== null ? ' (' + diasFalta + ' dias até o fim do mês)' : ''), '',
    'Despesas do mês por ciclo:',
    ...ciclos.map(([c, v]) => '  ' + nomeCiclo(c) + ': ' + brl(v)),
    ...(mesInvest ? ['  Investimento: ' + brl(mesInvest)] : []),
    ...(nMesFora ? ['  ' + FORA + ': ' + brl(mesFora)] : []), '',
    'Maiores despesas do mês:',
    ...top.map(([c, v], i) => '  ' + (i + 1) + '. ' + c + ': ' + brl(v)), '',
    'Cartões (fatura do mês ÷ limite):',
    ...cartoes.map(c => '  ' + c.cor + ' ' + c.n + ': ' + brl(c.f) + pct(c)), '',
    'App: ' + APP_URL,
  ].join('\n');

  const cinza = t => '<div style="font-size:11px;color:#6B7280;margin-top:2px">' + t + '</div>';
  const linhaCiclo = (c, v, cor) => '<tr><td style="padding:4px 0;color:' + (cor || '#111827') + '">' + esc(c) + '</td><td style="padding:4px 0;text-align:right;color:' + (cor || '#111827') + '"><b>' + brl(v) + '</b></td></tr>';
  const html = '<div style="font-family:Arial,sans-serif;max-width:560px;color:#111827">'
    + '<div style="background:#17324D;color:#fff;padding:14px 18px;font-size:18px;font-weight:bold">' + esc(titulo) + '</div>'
    + '<div style="background:#24496E;color:#E5E7EB;padding:6px 18px;font-size:12px">Semana de ' + periodo + '</div>'
    + '<table style="width:100%;border-collapse:collapse;margin:12px 0"><tr>'
    + '<td style="background:#F3F4F6;padding:12px;text-align:center;vertical-align:top"><div style="font-size:11px;color:#4B5563">DESPESAS DA SEMANA</div><div style="font-size:20px;font-weight:bold;color:#D93025">' + brl(semana) + '</div>'
    + cinza(lanc(nSemana)) + (nSemanaFora ? cinza('+ ' + brl(semanaFora) + ' fora do ciclo (já conciliado)') : '') + '</td>'
    + '<td style="width:8px"></td>'
    + '<td style="background:#F3F4F6;padding:12px;text-align:center;vertical-align:top"><div style="font-size:11px;color:#4B5563">DESPESAS DO MÊS</div><div style="font-size:20px;font-weight:bold;color:#17324D">' + brl(mes) + '</div>'
    + (renda ? cinza('de ' + brl(renda) + ' de receita prevista') : '') + '</td></tr></table>'
    + '<div style="padding:10px 14px;font-weight:bold;background:' + (porDia === null ? '#E8F0FE' : porDia < 0 ? '#FCE8E6' : '#E6F4EA') + '">' + statusDia + '</div>'
    + '<p style="margin:14px 0 4px;font-weight:bold">Despesas do mês por ciclo</p><table style="width:100%;border-collapse:collapse;font-size:14px">'
    + ciclos.map(([c, v]) => linhaCiclo(nomeCiclo(c), v)).join('')
    + (mesInvest ? linhaCiclo('Investimento', mesInvest, '#1E8E3E') : '')
    + (nMesFora ? '<tr><td colspan="2" style="border-top:1px solid #E5E7EB;padding:0"></td></tr>' + linhaCiclo(FORA, mesFora, '#6B7280') : '') + '</table>'
    + '<p style="margin:14px 0 4px;font-weight:bold">Maiores despesas do mês</p><ol style="margin:0">'
    + top.map(([c, v]) => '<li>' + esc(c) + ': <b>' + brl(v) + '</b></li>').join('') + '</ol>'
    + '<p style="margin:14px 0 4px;font-weight:bold">Cartões</p>'
    + cartoes.map(c => '<div>' + c.cor + ' ' + esc(c.n) + ': <b>' + brl(c.f) + '</b>' + pct(c) + '</div>').join('')
    + '<p style="margin-top:16px"><a href="' + APP_URL + '">Abrir o app</a></p></div>';

  return { assunto, texto, html, numeros: { semana, nSemana, semanaFora, nSemanaFora, semanaInvest, mes, mesFora, mesInvest, ciclos, aClassificar, top, renda, aporte, diasFalta, porDia, cartoes } };
}

// ---------------------------------------------------------------- pague-se primeiro (avisoPagueSe_)
// Receita que já caiu (até 3 dias), não prevista e dentro do ciclo, ainda não avisada.
// lancs: linhas da tabela lancamentos do espaço; jaAvisados: Set com os ids já avisados.
export function pagueSe(lancs, cfg, hoje, jaAvisados) {
  const meta = cfg && cfg.meta != null ? +cfg.meta : 0.1;
  const desde = somaDias(hoje, -3), mesAtual = hoje.slice(0, 7);
  const novos = (lancs || []).filter(l => l.tipo === 'Receita' && l.origem !== 'previsto' && l.ciclo !== 'Fora do ciclo'
    && String(l.data).slice(0, 10) >= desde && String(l.data).slice(0, 10) <= hoje && String(l.competencia) <= mesAtual
    && !jaAvisados.has(String(l.id)))
    .sort((a, b) => (String(a.data) < String(b.data) ? -1 : 1));
  if (!novos.length) return null;
  const total = r2(novos.reduce((s, l) => s + (+l.valor) * meta, 0));
  const linhas = novos.map(l => '• ' + l.descricao + ' (' + ddmm(String(l.data).slice(0, 10)) + '): ' + brl(+l.valor) + ' → separar ' + brl((+l.valor) * meta));
  const texto = 'A receita caiu. Pague-se primeiro: antes de qualquer despesa, separem ' + brl(total) + ' para investir (meta de ' + Math.round(meta * 100) + '%).\n\n'
    + linhas.join('\n') + '\n\nDepois de investir, lancem no app como Investimento:\n' + APP_URL + '?lancar=' + total.toFixed(2) + '&ciclo=Investimento';
  return { ids: novos.map(l => String(l.id)), total, assunto: 'Ciclo da Riqueza: pague-se primeiro (' + brl(total) + ')', texto };
}

// ---------------------------------------------------------------- conexão com o banco precisa de atenção (novo)
const PRECISA_ACAO = { LOGIN_ERROR: 'a senha ou o acesso mudou: é preciso conectar de novo', OUTDATED: 'o banco não atualiza há dias: é preciso conectar de novo', WAITING_USER_INPUT: 'o banco está pedindo uma confirmação (token ou código)' };
export function falhasConexao(itens) {
  const problemas = (itens || []).map(i => {
    if (PRECISA_ACAO[i.status]) return { banco: i.banco, motivo: PRECISA_ACAO[i.status] };
    if (/^ERRO/.test(String(i.mensagem || ''))) return { banco: i.banco, motivo: 'a última leitura falhou (' + String(i.mensagem).replace(/^ERRO\s*—\s*/, '').slice(0, 160) + ')' };
    return null;
  }).filter(Boolean);
  if (!problemas.length) return null;
  const texto = 'A leitura automática dos bancos precisa de atenção:\n\n' + problemas.map(p => '• ' + p.banco + ': ' + p.motivo).join('\n')
    + '\n\nEnquanto isso, os lançamentos desse banco não entram sozinhos no app. Para reconectar, abram o Meu Pluggy. A saúde de cada conexão aparece no app:\n' + APP_URL;
  return { assunto: 'Ciclo da Riqueza: conexão com o banco precisa de atenção', texto, problemas };
}

// ---------------------------------------------------------------- envio (Resend)
// enviar({ para, assunto, texto, html, chave }) → { ok, id?, erro? }
export function enviadorResend(apiKey, remetente, buscar) {
  return async ({ para, assunto, texto, html, chave }) => {
    const r = await buscar('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json', 'Idempotency-Key': chave.slice(0, 256) },
      body: JSON.stringify(Object.assign({ from: remetente, to: para, subject: assunto, text: texto }, html ? { html } : {})),
    });
    const corpo = await r.text();
    if (r.status !== 200) return { ok: false, erro: 'Resend respondeu ' + r.status + ': ' + corpo.slice(0, 200) };
    try { return { ok: true, id: JSON.parse(corpo).id }; } catch (e) { return { ok: true }; }
  };
}

// ---------------------------------------------------------------- uma rodada para um espaço
// tipo 'diario' (depois da sincronização): pague-se + conexão; tipo 'resumo' (segunda 8h).
// calc: o objeto de calculos.js (montarDados); enviar: enviadorResend(...) ou null (modo teste ou sem chave).
const TABELAS = ['cartoes', 'compras', 'lancamentos', 'previsao', 'investimentos', 'corridas', 'categorias', 'contas_fixas', 'receitas_fixas', 'regras', 'pluggy_itens'];
const q = async p => { const r = await p; if (r.error) throw new Error(r.error.message); return r.data; };

async function lerTudo(db, espacoId) {
  const todas = async t => { const out = []; for (let de = 0; ; de += 1000) { const d = await q(db.from(t).select('*').eq('espaco_id', espacoId).range(de, de + 999)); out.push(...d); if (d.length < 1000) return out; } };
  const fonte = { config: (await q(db.from('config').select('*').eq('espaco_id', espacoId)))[0] || {} };
  for (const t of TABELAS) fonte[t] = await todas(t);
  return fonte;
}

export async function rodarAvisos({ db, calc, espacoId, tipo, agora = new Date(), enviar }) {
  const { dia: hoje, hora } = agoraSP(agora);
  const cfg = (await q(db.from('config').select('*').eq('espaco_id', espacoId)))[0];
  const para = destinatarios(cfg);
  if (!cfg || !cfg.avisos_email || !para.length) return { espacoId, tipo, enviados: [], msg: 'avisos por e-mail desligados neste espaço' };
  const ja = new Set((await q(db.from('avisos_enviados').select('tipo, chave').eq('espaco_id', espacoId))).map(a => a.tipo + '|' + a.chave));
  const pendentes = [];
  if (tipo === 'resumo') {
    const chave = hoje;   // um resumo por dia, no máximo
    if (!ja.has('resumo|' + chave)) {
      const fonte = await lerTudo(db, espacoId);
      const r = montarResumo(calc.montarDados(fonte, { hoje: hora }), hoje);
      pendentes.push({ tipo: 'resumo', chaves: [chave], assunto: r.assunto, texto: r.texto, html: r.html });
    }
  } else {
    const lancs = await q(db.from('lancamentos').select('id, data, descricao, tipo, valor, origem, ciclo, competencia').eq('espaco_id', espacoId).eq('tipo', 'Receita').gte('data', somaDias(hoje, -3)));
    const avisados = new Set([...ja].filter(k => k.startsWith('paguese|')).map(k => k.slice(8)));
    const p = pagueSe(lancs, cfg, hoje, avisados);
    if (p) pendentes.push({ tipo: 'paguese', chaves: p.ids, assunto: p.assunto, texto: p.texto });
    const f = falhasConexao(await q(db.from('pluggy_itens').select('banco, status, mensagem').eq('espaco_id', espacoId)));
    if (f && !ja.has('conexao|' + hoje)) pendentes.push({ tipo: 'conexao', chaves: [hoje], assunto: f.assunto, texto: f.texto });
  }
  const enviados = [];
  for (const a of pendentes) {
    if (!enviar) { enviados.push({ tipo: a.tipo, assunto: a.assunto, texto: a.texto, enviado: false }); continue; }
    const r = await enviar({ para, assunto: a.assunto, texto: a.texto, html: a.html, chave: espacoId + '-' + a.tipo + '-' + a.chaves.join(',') });
    if (r.ok) await q(db.from('avisos_enviados').insert(a.chaves.map(chave => ({ espaco_id: espacoId, tipo: a.tipo, chave }))));
    enviados.push({ tipo: a.tipo, assunto: a.assunto, enviado: r.ok, erro: r.erro });
  }
  return { espacoId, tipo, enviados, msg: enviados.length ? enviados.map(e => e.tipo + (e.enviado ? ' enviado' : e.erro ? ' com erro: ' + e.erro : ' (não enviado)')).join('; ') : 'nada a avisar' };
}
