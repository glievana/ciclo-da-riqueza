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

// ---------------------------------------------------------------- visual dos e-mails
// Cores do app (:root do index.html). Tabelas e estilos em linha: é o que Gmail, Outlook e Apple Mail leem.
const COR = { fundo: '#0D0C0B', cartao: '#191613', cartao2: '#24201B', linha: '#34302A', ouro: '#E4A73C', ouro2: '#F2CF86', rubi: '#D04A3F', rubi2: '#F08A7E',
  cinza: '#9A9187', marfim: '#F3EDE3', ok: '#4FB37A', risco: '#F2C94C', neg: '#E5534B' };
const FONTE = "Archivo,'Helvetica Neue',Helvetica,Arial,sans-serif";
export const COR_CICLO = { 'Padrão de vida': COR.ouro2, 'Eu mereço': COR.rubi2, 'Alavancagem': COR.ouro, 'A classificar': COR.cinza, 'Investimento': COR.ok, 'Fora do ciclo': '#6B6259' };
const TAB = 'role="presentation" cellpadding="0" cellspacing="0" border="0"';

function botao(texto, url) {
  return '<table ' + TAB + ' align="center" style="margin:26px auto 6px"><tr><td align="center" bgcolor="' + COR.ouro + '" style="border-radius:999px;background:' + COR.ouro
    + ';background-image:linear-gradient(135deg,' + COR.ouro2 + ' 0%,' + COR.ouro + ' 55%,#C9851F 100%);box-shadow:0 10px 28px rgba(228,167,60,.45)">'
    + '<a href="' + esc(url) + '" style="display:inline-block;padding:17px 42px;font-family:' + FONTE + ';font-size:17px;font-weight:800;letter-spacing:.3px;color:'
    + COR.fundo + ';text-decoration:none;border-radius:999px">' + esc(texto) + ' &rarr;</a></td></tr></table>';
}
// barra de 0 a 1 (largura mínima de 3% para aparecer)
function barra(p, cor) {
  const w = Math.max(3, Math.min(100, Math.round((p || 0) * 100)));
  return '<table ' + TAB + ' width="100%"><tr><td bgcolor="' + COR.linha + '" style="background:' + COR.linha + ';border-radius:99px;height:8px;line-height:8px;font-size:0;padding:0">'
    + '<table ' + TAB + ' width="' + w + '%"><tr><td bgcolor="' + cor + '" style="background:' + cor + ';border-radius:99px;height:8px;line-height:8px;font-size:0">&nbsp;</td></tr></table></td></tr></table>';
}
const caixa = conteudo => '<table ' + TAB + ' width="100%" bgcolor="' + COR.cartao + '" style="background:' + COR.cartao + ';border:1px solid ' + COR.linha
  + ';border-radius:18px;margin:0 0 12px"><tr><td style="padding:18px 20px">' + conteudo + '</td></tr></table>';
const rotulo = t => '<div style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:' + COR.cinza + ';font-weight:700;margin:0 0 8px">' + t + '</div>';
const miudo = (t, cor) => '<div style="font-size:12px;color:' + (cor || COR.cinza) + ';margin-top:4px;line-height:1.4">' + t + '</div>';
const bolinha = cor => '<span style="display:inline-block;width:9px;height:9px;border-radius:9px;background:' + cor + ';margin-right:8px"></span>';

// moldura comum dos e-mails: logo, título, faixa dourada, corpo, botão e rodapé
function moldura({ previa, titulo, subtitulo, corpo, botaoTexto, botaoUrl, rodape }) {
  return '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"></head>'
    + '<body style="margin:0;padding:0;background:' + COR.fundo + '">'
    + '<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:' + COR.fundo + '">' + esc(previa || '') + '</div>'
    + '<table ' + TAB + ' width="100%" bgcolor="' + COR.fundo + '" style="background:' + COR.fundo + ';background-image:radial-gradient(circle at 15% 0%,#2A2014 0%,' + COR.fundo + ' 55%)">'
    + '<tr><td align="center" style="padding:26px 12px 30px">'
    + '<table ' + TAB + ' width="100%" style="max-width:560px;font-family:' + FONTE + ';color:' + COR.marfim + '">'
    + '<tr><td style="padding:0 4px 16px"><table ' + TAB + '><tr>'
    + '<td style="padding-right:14px;vertical-align:middle"><img src="' + APP_URL + 'icon-192.png" width="46" height="46" alt="Ciclo da Riqueza" style="display:block;border-radius:13px"></td>'
    + '<td style="vertical-align:middle"><div style="font-size:11px;letter-spacing:2.5px;text-transform:uppercase;color:' + COR.ouro + ';font-weight:800">Ciclo da Riqueza</div>'
    + '<div style="font-size:22px;font-weight:800;color:' + COR.marfim + ';line-height:1.25">' + esc(titulo) + '</div>'
    + (subtitulo ? '<div style="font-size:13px;color:' + COR.cinza + ';margin-top:2px">' + esc(subtitulo) + '</div>' : '') + '</td></tr></table></td></tr>'
    + '<tr><td bgcolor="' + COR.ouro + '" style="height:3px;line-height:3px;font-size:0;background:' + COR.ouro + ';background-image:linear-gradient(90deg,' + COR.rubi + ',' + COR.ouro + ',' + COR.ouro2 + ');border-radius:3px">&nbsp;</td></tr>'
    + '<tr><td style="padding:18px 0 0">' + corpo + '</td></tr>'
    + (botaoUrl ? '<tr><td>' + botao(botaoTexto, botaoUrl) + '</td></tr>' : '')
    + '<tr><td style="padding:22px 12px 0;text-align:center;font-size:11px;line-height:1.6;color:' + COR.cinza + '">' + (rodape || '')
    + '<br>Ciclo da Riqueza · ciclodariqueza.app.br</td></tr>'
    + '</table></td></tr></table></body></html>';
}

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

  // ---- HTML: dois números grandes, situação do mês, para onde foi o dinheiro (por ciclo), maiores despesas e cartões
  const base = renda || Math.max(mes + mesInvest + mesFora, 1);
  const pMes = renda ? mes / renda : null;
  const corMes = pMes === null ? COR.ouro2 : pMes >= 1 ? COR.neg : pMes >= 0.8 ? COR.risco : COR.ok;
  const numero = (v, cor) => '<div style="font-size:28px;font-weight:800;line-height:1.15;color:' + cor + '">' + brl(v) + '</div>';
  const blocoSemana = rotulo('Despesas da semana') + numero(semana, COR.marfim) + miudo(lanc(nSemana))
    + (nSemanaFora ? miudo('+ ' + brl(semanaFora) + ' fora do ciclo (já conciliado)') : '')
    + (semanaInvest ? miudo('+ ' + brl(semanaInvest) + ' investidos', COR.ok) : '');
  const blocoMes = rotulo('Despesas do mês') + numero(mes, COR.ouro2)
    + (renda ? miudo('de ' + brl(renda) + ' de receita prevista') + '<div style="margin-top:10px">' + barra(pMes, corMes) + '</div>' : '');
  const duas = '<table ' + TAB + ' width="100%" style="margin:0 0 12px"><tr>'
    + '<td width="50%" valign="top" bgcolor="' + COR.cartao + '" style="background:' + COR.cartao + ';border:1px solid ' + COR.linha + ';border-radius:18px;padding:18px">' + blocoSemana + '</td>'
    + '<td width="12" style="font-size:0">&nbsp;</td>'
    + '<td width="50%" valign="top" bgcolor="' + COR.cartao + '" style="background:' + COR.cartao + ';border:1px solid ' + COR.linha + ';border-radius:18px;padding:18px">' + blocoMes + '</td></tr></table>';
  const sit = porDia === null ? { fundo: '#1B2330', cor: '#9CC3FF', t: 'Preencham a receita prevista do mês no app para ver quanto ainda cabe por dia.' }
    : porDia < 0 ? { fundo: '#2E1614', cor: COR.neg, t: 'A receita prevista do mês já foi ultrapassada.' }
      : { fundo: '#13271C', cor: COR.ok, t: 'Ainda cabem <b style="font-size:17px">' + brl(porDia) + '</b> por dia' };
  const situacao = '<table ' + TAB + ' width="100%" style="margin:0 0 12px"><tr><td bgcolor="' + sit.fundo + '" style="background:' + sit.fundo
    + ';border-radius:14px;padding:14px 18px;font-size:15px;color:' + sit.cor + '">' + bolinha(sit.cor) + sit.t
    + (porDia !== null ? '<span style="color:' + COR.cinza + ';font-size:12px"> · ' + diasFalta + ' dias até o fim do mês</span>' : '') + '</td></tr></table>';
  const linhaCiclo = (nome, v, cor) => '<tr><td style="padding:8px 0 4px;font-size:14px;color:' + COR.marfim + '">' + bolinha(cor) + esc(nome) + '</td>'
    + '<td align="right" style="padding:8px 0 4px;font-size:14px;font-weight:700;color:' + COR.marfim + ';white-space:nowrap">' + brl(v) + '</td></tr>'
    + '<tr><td colspan="2" style="padding:0 0 4px">' + barra(v / base, cor) + '</td></tr>';
  const porCicloHtml = caixa(rotulo('Para onde foi o dinheiro no mês') + '<table ' + TAB + ' width="100%">'
    + ciclos.map(([c, v]) => linhaCiclo(c, v, COR_CICLO[c])).join('')
    + (mesInvest ? linhaCiclo('Investimento', mesInvest, COR_CICLO.Investimento) : '')
    + (nMesFora ? linhaCiclo('Fora do ciclo (já conciliado)', mesFora, COR_CICLO['Fora do ciclo']) : '') + '</table>'
    + (aClassificar ? miudo('⚠ ' + lanc(aClassificar) + ' para classificar no app', COR.risco) : '')
    + (renda ? miudo('Barras em relação à receita prevista do mês') : ''));
  const topHtml = top.length ? caixa(rotulo('Maiores despesas do mês') + '<table ' + TAB + ' width="100%">'
    + top.map(([c, v], i) => '<tr><td width="30" style="padding:6px 0;font-size:18px;font-weight:800;color:' + COR.ouro + '">' + (i + 1) + '</td>'
      + '<td style="padding:6px 0;font-size:14px;color:' + COR.marfim + '">' + esc(c) + '</td>'
      + '<td align="right" style="padding:6px 0;font-size:14px;font-weight:700;color:' + COR.marfim + ';white-space:nowrap">' + brl(v) + '</td></tr>').join('') + '</table>') : '';
  const corCartao = c => (c.p === null ? COR.cinza : c.p >= 0.9 ? COR.neg : c.p >= 0.7 ? COR.risco : COR.ok);
  const cartoesHtml = cartoes.length ? caixa(rotulo('Cartões · fatura do mês') + '<table ' + TAB + ' width="100%">'
    + cartoes.map(c => '<tr><td style="padding:8px 0 4px;font-size:14px;color:' + COR.marfim + '">' + esc(c.n) + '</td>'
      + '<td align="right" style="padding:8px 0 4px;font-size:14px;color:' + COR.marfim + ';white-space:nowrap"><b>' + brl(c.f) + '</b>'
      + (c.p !== null ? '<span style="color:' + corCartao(c) + ';font-size:12px"> · ' + Math.round(c.p * 100) + '% do limite</span>' : '') + '</td></tr>'
      + (c.p !== null ? '<tr><td colspan="2" style="padding:0 0 4px">' + barra(c.p, corCartao(c)) + '</td></tr>' : '')).join('') + '</table>') : '';
  const html = moldura({
    previa: 'Despesas da semana: ' + brl(semana) + (porDia !== null && porDia >= 0 ? ' · ainda cabem ' + brl(porDia) + ' por dia' : ''),
    titulo, subtitulo: 'Semana de ' + periodo,
    corpo: duas + situacao + porCicloHtml + topHtml + cartoesHtml,
    botaoTexto: 'Abrir o Ciclo da Riqueza', botaoUrl: APP_URL,
    rodape: 'Vocês recebem este resumo toda segunda, às 8h.',
  });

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
  const link = APP_URL + '?lancar=' + total.toFixed(2) + '&ciclo=Investimento';
  const html = moldura({
    previa: 'Antes de qualquer despesa, separem ' + brl(total) + ' para investir.',
    titulo: 'Pague-se primeiro', subtitulo: 'A receita caiu',
    corpo: caixa(rotulo('Separem para investir') + '<div style="font-size:34px;font-weight:800;color:' + COR.ok + ';line-height:1.15">' + brl(total) + '</div>'
      + miudo('Meta de ' + Math.round(meta * 100) + '% de cada receita, antes de qualquer despesa'))
      + caixa(rotulo('Receitas que caíram') + '<table ' + TAB + ' width="100%">' + novos.map(l => '<tr><td style="padding:6px 0;font-size:14px;color:' + COR.marfim + '">' + bolinha(COR.ouro2) + esc(l.descricao)
        + '<span style="color:' + COR.cinza + ';font-size:12px"> · ' + ddmm(String(l.data).slice(0, 10)) + '</span></td><td align="right" style="padding:6px 0;font-size:14px;color:' + COR.marfim + ';white-space:nowrap">' + brl(+l.valor)
        + '<div style="font-size:12px;color:' + COR.ok + '">separar ' + brl((+l.valor) * meta) + '</div></td></tr>').join('') + '</table>'),
    botaoTexto: 'Lançar o investimento no app', botaoUrl: link,
    rodape: 'O botão abre o app com o investimento já preenchido: é só conferir e salvar.',
  });
  return { ids: novos.map(l => String(l.id)), total, assunto: 'Ciclo da Riqueza: pague-se primeiro (' + brl(total) + ')', texto, html };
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
  const html = moldura({
    previa: 'A leitura automática dos bancos precisa de atenção.',
    titulo: 'Conexão com o banco', subtitulo: 'A leitura automática precisa de atenção',
    corpo: caixa(problemas.map(p => '<div style="padding:6px 0;font-size:14px;color:' + COR.marfim + '">' + bolinha(COR.neg) + '<b>' + esc(p.banco) + '</b>'
      + '<div style="font-size:13px;color:' + COR.cinza + ';margin:2px 0 0 17px">' + esc(p.motivo) + '</div></div>').join(''))
      + miudo('Enquanto isso, os lançamentos desse banco não entram sozinhos no app. Para reconectar, abram o Meu Pluggy.'),
    botaoTexto: 'Ver as conexões no app', botaoUrl: APP_URL,
  });
  return { assunto: 'Ciclo da Riqueza: conexão com o banco precisa de atenção', texto, html, problemas };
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
    if (p) pendentes.push({ tipo: 'paguese', chaves: p.ids, assunto: p.assunto, texto: p.texto, html: p.html });
    const f = falhasConexao(await q(db.from('pluggy_itens').select('banco, status, mensagem').eq('espaco_id', espacoId)));
    if (f && !ja.has('conexao|' + hoje)) pendentes.push({ tipo: 'conexao', chaves: [hoje], assunto: f.assunto, texto: f.texto, html: f.html });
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
