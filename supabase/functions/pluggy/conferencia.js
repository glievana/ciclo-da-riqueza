// Conferência diária (pedida pelo Gabriel em 11/12/2026): pega erros antes de quem usa perceber.
// Todo dia às 7h30 (conferencia-agenda.sql, { "acao": "conferencia" }) a função lê:
//   * os erros do app das últimas 24 h (tabela erros_app, gravada pelo index.html), agrupados;
//   * as checagens de dados de cada espaço que já está no Supabase (tem config ou banco conectado;
//     quem ainda está na planilha não é lido): lançamentos "A classificar" acumulados, parcelas sem
//     compra ou duplicadas, fatura fechada que não bate com a soma dos lançamentos, conexão com o
//     banco parada, receita prevista que não caiu e espaço sem e-mails na configuração;
// e manda um resumo por e-mail para CONFERENCIA_PARA. Sem nada de errado, um e-mail curto "tudo
// certo" (CONFERENCIA_TUDO_CERTO = "nao" desliga esse e-mail).
// O e-mail não traz descrições de lançamentos nem o que a pessoa digitou: só contagens, meses,
// cartões e, na fatura, os dois totais que não batem.
// Sem dependências: roda no Deno (Edge Function) e no Node (testes/conferencia.test.mjs).
import { agoraSP, brl, destinatarios, falhasConexao } from './avisos.js';
import { faturaMes, somaMes } from './sync.js';

const DIA = 864e5;
const r2 = v => Math.round((+v || 0) * 100) / 100;
const somaDias = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * DIA).toISOString().slice(0, 10);
const ddmm = d => String(d).slice(8, 10) + '/' + String(d).slice(5, 7);
const mmaaaa = m => m.slice(5, 7) + '/' + m.slice(0, 4);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const plural = (n, um, varios) => n + ' ' + (n === 1 ? um : varios);
// "Loja X 3/10" e "Loja X (3/10)" → "LOJAX" (como o PREFIXO da sincronização, sem o número da parcela)
const PREFIXO = s => String(s || '').replace(/\(\s*\d{1,2}\s*\/\s*\d{1,2}\s*\)|(?:parcela\s*)?\b\d{1,2}\s*\/\s*\d{1,2}\b/gi, ' ')
  .toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
const ehCartao = forma => /^Cartão /.test(String(forma || ''));

// Limites das checagens (o que é "acumulado" ou "parado")
export const LIMITES = {
  aClassificar: 15,            // lançamentos "A classificar" no espaço
  aClassificarDias: 14,        // ou o mais antigo com mais de 14 dias
  receitaAtrasoDias: 3,        // receita prevista com a data passada há mais de 3 dias
  syncHoras: 26,               // a sincronização roda às 7h e 21h: mais de 26 h sem rodar = parada
  leituraBancoDias: 3,         // a Pluggy não lê o banco há mais de 3 dias
  faturasFechadas: 3,          // quantas faturas fechadas de cada cartão conferir
};

// ---------------------------------------------------------------- checagens de um espaço
// fonte: { config, cartoes, compras, lancamentos, pluggy_itens } (linhas das tabelas do espaço)
// calc: calculos.js (montarDados), para comparar com a fatura que o app mostra.
// Devolve uma lista de problemas { codigo, titulo, detalhes: [texto] } (vazia = tudo certo).
export function checarEspaco(fonte, calc, agora = new Date()) {
  const { dia: hoje, hora } = agoraSP(agora);
  const L = (fonte.lancamentos || []).map(l => Object.assign({}, l, { valor: +l.valor, data: String(l.data).slice(0, 10) }));
  const out = [];
  const add = (codigo, titulo, detalhes) => { if (detalhes.length) out.push({ codigo, titulo, detalhes }); };

  // 1) "A classificar" acumulados
  const ac = L.filter(l => l.ciclo === 'A classificar' && l.tipo !== 'Receita' && l.data <= hoje).sort((a, b) => (a.data < b.data ? -1 : 1));
  const velho = ac.length && ac[0].data <= somaDias(hoje, -LIMITES.aClassificarDias);
  add('a-classificar', 'Lançamentos "A classificar" acumulados',
    ac.length >= LIMITES.aClassificar || velho ? [plural(ac.length, 'lançamento', 'lançamentos') + ' para classificar (o mais antigo de ' + ddmm(ac[0].data) + ')'] : []);

  // 2) parcelas: duplicadas, compras repetidas e parcelamento com parcela fora da previsão (sem compra)
  // Calibrado com os dados do casal (espaço 12) em 11/12/2026, como o Gabriel pediu:
  //   * a compra guarda o nome mais curto que a parcela ("ADAPTAORG" × "ADAPTAORGS"): vale um nome começar pelo outro;
  //   * a última parcela pode ter 1 centavo a mais ou a menos: valor com tolerância de R$ 0,05;
  //   * duas compras iguais de verdade (dois ingressos, 2 linhas por mês e 2 compras) não são duplicadas:
  //     só é duplicada a parcela que aparece mais vezes do que o próprio parcelamento mostra.
  const compras = (fonte.compras || []).map(c => Object.assign({}, c, { valor_parcela: +c.valor_parcela, pre: PREFIXO(c.descricao), ultima: somaMes(c.primeira_fatura, (+c.parcelas || 1) - 1) }));
  const mesmaLoja = (a, b) => a === b || (Math.min(a.length, b.length) >= 5 && (a.startsWith(b) || b.startsWith(a)));
  const mesmaCompra = (c, l) => c.forma === l.forma && Math.abs(c.valor_parcela - l.valor) <= 0.05 && mesmaLoja(c.pre, PREFIXO(l.descricao));
  const mesDaLinha = l => l.fatura || l.competencia;
  const grupos = {};
  L.filter(l => l.parcela_num && l.parcela_total).forEach(l => {
    const k = l.forma + '|' + PREFIXO(l.descricao) + '|' + Math.round(l.valor) + '|' + l.parcela_total;
    (grupos[k] = grupos[k] || []).push(l);
  });
  const dup = [], semCompra = [], vezesDaCompra = new Map();
  const aberta = c => faturaMes(hoje, c && c.dia_fechamento, c && c.dia_vencimento);
  const cartaoDe = nome => (fonte.cartoes || []).find(c => c.nome === nome);
  Object.values(grupos).forEach(g => {
    const ult = g.reduce((a, x) => (x.parcela_num > a.parcela_num ? x : a));
    const iguais = compras.filter(c => mesmaCompra(c, ult) || g.some(l => l.compra_id && l.compra_id === c.id));
    const porNum = {};
    g.forEach(l => { porNum[l.parcela_num] = (porNum[l.parcela_num] || 0) + 1; });
    const contagens = Object.values(porNum);
    // quantas compras iguais o parcelamento mostra: o mínimo de linhas por parcela (com uma parcela só, o nº de compras)
    const vezes = contagens.length > 1 ? Math.min(...contagens) : Math.max(1, iguais.length);
    iguais.forEach(c => vezesDaCompra.set(c.id, Math.max(vezesDaCompra.get(c.id) || 0, Math.max(...contagens))));
    Object.entries(porNum).filter(([, n]) => n > vezes).forEach(([num, n]) => {
      const l = g.find(x => String(x.parcela_num) === num);
      dup.push(l.forma + ', fatura de ' + mmaaaa(mesDaLinha(l)) + ': parcela ' + num + '/' + l.parcela_total + ' lançada ' + n + ' vezes');
    });
    // a parcela mais alta lançada define o calendário; cada parcela seguinte precisa estar lançada ou numa compra
    // a parcela pode vir do banco com outro nome (no casal, o "Pix parcelado" 4/4): mesmo cartão, número e valor também cobrem
    const meses = new Set(g.map(mesDaLinha));
    const cobre = (m, k) => meses.has(m) || iguais.some(c => m >= c.primeira_fatura && m <= c.ultima)
      || L.some(l => l.forma === ult.forma && l.parcela_num === k && l.parcela_total === ult.parcela_total && Math.abs(l.valor - ult.valor) <= 0.05 && mesDaLinha(l) === m);
    const ab = aberta(cartaoDe(ult.forma)), desde = somaMes(ab, -LIMITES.faturasFechadas);
    const faltam = Array.from({ length: ult.parcela_total - ult.parcela_num }, (_, i) => ({ k: ult.parcela_num + i + 1, m: somaMes(mesDaLinha(ult), i + 1) }))
      .filter(p => p.m >= desde && !cobre(p.m, p.k));
    const passadas = faltam.filter(p => p.m < ab), futuras = faltam.filter(p => p.m >= ab);
    const nome = ult.forma + ': parcelamento em ' + ult.parcela_total + 'x';
    if (passadas.length) semCompra.push(nome + ' sem ' + (passadas.length === 1 ? 'a parcela ' + passadas[0].k + ' na fatura de ' + mmaaaa(passadas[0].m)
      : 'as parcelas ' + passadas[0].k + ' a ' + passadas[passadas.length - 1].k + ' nas faturas de ' + mmaaaa(passadas[0].m) + ' a ' + mmaaaa(passadas[passadas.length - 1].m)) + ' (já fechada)');
    if (futuras.length) semCompra.push(nome + ' com ' + plural(futuras.length, 'parcela futura', 'parcelas futuras')
      + ' fora da previsão (de ' + mmaaaa(futuras[0].m) + ' a ' + mmaaaa(futuras[futuras.length - 1].m) + ')');
  });
  const vistas = [];
  compras.forEach(c => {
    const iguais = vistas.filter(v => v.forma === c.forma && Math.abs(v.valor_parcela - c.valor_parcela) <= 0.05 && mesmaLoja(v.pre, c.pre)
      && c.primeira_fatura <= v.ultima && v.primeira_fatura <= c.ultima);
    // a compra repetida só é problema se houver mais compras iguais do que linhas por parcela lançadas
    if (iguais.length && iguais.length + 1 > Math.max(1, vezesDaCompra.get(c.id) || 0, ...iguais.map(v => vezesDaCompra.get(v.id) || 0)))
      dup.push(c.forma + ': compra parcelada registrada ' + (iguais.length + 1) + ' vezes (faturas de ' + mmaaaa(c.primeira_fatura) + ' a ' + mmaaaa(c.ultima) + ')');
    vistas.push(c);
  });
  add('parcelas-duplicadas', 'Parcelas duplicadas', dup);
  add('parcelas-sem-compra', 'Parcelas sem compra', semCompra);

  // 3) fatura fechada que não bate: o que o app mostra × a soma dos lançamentos daquela fatura
  const cartoes = (fonte.cartoes || []).filter(c => c.ativo !== false);
  if (cartoes.length && calc) {
    const ab = cartoes.map(aberta).sort()[0];
    const d = calc.montarDados({ config: fonte.config || {}, cartoes: fonte.cartoes, compras: fonte.compras, lancamentos: fonte.lancamentos },
      { hoje: hora, inicio: somaMes(ab, -LIMITES.faturasFechadas - 1) });
    const naoBate = [];
    cartoes.forEach(c => {
      const ab1 = aberta(c);
      for (let i = LIMITES.faturasFechadas; i >= 1; i--) {
        const m = somaMes(ab1, -i);
        const linhas = L.filter(l => l.forma === c.nome && mesDaLinha(l) === m);
        const soma = r2(linhas.reduce((s, l) => s + (l.tipo === 'Despesa' ? l.valor : l.tipo === 'Estorno' ? -l.valor : 0), 0));
        const cm = ((d.cartoes && d.cartoes.meses) || []).find(x => x.mes === m);
        const noApp = cm && (cm.porCartao || []).find(x => x.nome === c.nome);
        if (noApp && Math.abs(r2(noApp.fatura) - soma) >= 0.01)
          naoBate.push(c.nome + ', fatura de ' + mmaaaa(m) + ' (fechada): o app mostra ' + brl(noApp.fatura) + ' e os lançamentos somam ' + brl(soma));
      }
    });
    add('fatura', 'Fatura que não bate com os lançamentos', naoBate);
  }

  // 4) conexão com o banco parada
  const itens = fonte.pluggy_itens || [];
  const conexao = ((falhasConexao(itens) || {}).problemas || []).map(p => p.banco + ': ' + p.motivo);
  itens.forEach(i => {
    if (conexao.some(t => t.startsWith(i.banco + ':'))) return;
    const horas = i.ultima_sync ? (agora - Date.parse(i.ultima_sync)) / 36e5 : Infinity;
    const dias = i.lido_em ? (agora - Date.parse(i.lido_em)) / DIA : null;
    if (horas > LIMITES.syncHoras) conexao.push(i.banco + ': ' + (i.ultima_sync ? 'a sincronização não roda desde ' + ddmm(agoraSP(new Date(i.ultima_sync)).dia) : 'nunca sincronizou'));
    else if (dias !== null && dias > LIMITES.leituraBancoDias) conexao.push(i.banco + ': a Pluggy não lê o banco desde ' + ddmm(agoraSP(new Date(i.lido_em)).dia));
  });
  add('conexao', 'Conexão com o banco parada', conexao);

  // 5) receita prevista que não caiu (a data passou e continua só prevista)
  const atrasadas = L.filter(l => l.tipo === 'Receita' && l.origem === 'previsto' && l.data < somaDias(hoje, -LIMITES.receitaAtrasoDias))
    .sort((a, b) => (a.data < b.data ? -1 : 1));
  add('receita-prevista', 'Receita prevista que não caiu',
    atrasadas.length ? [plural(atrasadas.length, 'receita prevista', 'receitas previstas') + ' com a data passada (a mais antiga de ' + ddmm(atrasadas[0].data) + ')'] : []);

  // 6) sem e-mails na configuração: nenhum aviso sai e não aparece erro
  add('sem-emails', 'Espaço sem e-mails na configuração', destinatarios(fonte.config).length ? [] : ['config.emails vazio: os avisos por e-mail não saem para este espaço']);
  return out;
}

// ---------------------------------------------------------------- erros do app agrupados
// linhas: erros_app das últimas 24 h. Agrupa pela mensagem e pelo lugar no código.
export function agruparErros(linhas) {
  const g = {};
  (linhas || []).forEach(e => {
    const k = e.mensagem + '|' + (e.origem || '');
    const x = g[k] = g[k] || { mensagem: e.mensagem, origem: e.origem || '', vezes: 0, espacos: new Set(), versoes: new Set(), telas: new Set(), aparelhos: new Set(), pessoas: new Set(), ultimo: '' };
    x.vezes++;
    x.espacos.add(e.espaco_id == null ? 'sem espaço' : e.espaco_id);
    if (e.versao) x.versoes.add(e.versao);
    if (e.tela) x.telas.add(e.tela);
    if (e.aparelho) x.aparelhos.add(e.aparelho);
    if (e.user_id) x.pessoas.add(e.user_id);
    if (String(e.criado_em) > x.ultimo) x.ultimo = String(e.criado_em);
  });
  const lista = s => [...s].sort((a, b) => String(a).localeCompare(String(b), 'pt-BR', { numeric: true }));
  return Object.values(g).map(x => ({ mensagem: x.mensagem, origem: x.origem, vezes: x.vezes, pessoas: x.pessoas.size, ultimo: x.ultimo,
    espacos: lista(x.espacos), versoes: lista(x.versoes), telas: lista(x.telas), aparelhos: lista(x.aparelhos) }))
    .sort((a, b) => b.vezes - a.vezes || (a.ultimo < b.ultimo ? 1 : -1));
}

// ---------------------------------------------------------------- o e-mail
// erros: agruparErros(); espacos: [{ id, nome, problemas }] (todos os conferidos)
export function montarEmail({ erros, espacos, hoje }) {
  const comProblema = espacos.filter(e => e.problemas.length);
  const nProb = comProblema.reduce((s, e) => s + e.problemas.length, 0);
  const nErros = erros.reduce((s, e) => s + e.vezes, 0);
  const tudoCerto = !erros.length && !nProb;
  const quando = ddmm(hoje) + '/' + hoje.slice(0, 4);
  const assunto = tudoCerto ? '✅ Conferência diária (' + quando + '): tudo certo'
    : '⚠️ Conferência diária (' + quando + '): ' + [erros.length ? plural(nErros, 'erro', 'erros') + ' do app' : '', nProb ? plural(nProb, 'problema', 'problemas') + ' nos dados' : ''].filter(Boolean).join(', ');
  const nomeEsp = id => { const e = espacos.find(x => String(x.id) === String(id)); return id === 'sem espaço' ? 'sem espaço' : 'espaço ' + id + (e && e.nome ? ' (' + e.nome + ')' : ''); };
  const conferidos = plural(espacos.length, 'espaço conferido', 'espaços conferidos');

  if (tudoCerto) {
    const texto = 'Conferência diária do Ciclo da Riqueza — ' + quando + '\n\nTudo certo: nenhum erro do app nas últimas 24 h e nenhum problema nos dados (' + conferidos + ').';
    const html = pagina(assunto, '<p style="font-size:16px">Tudo certo: nenhum erro do app nas últimas 24 h e nenhum problema nos dados.</p><p style="color:#9A9187;font-size:13px">' + esc(conferidos) + '.</p>');
    return { assunto, texto, html, tudoCerto };
  }
  const linhaErro = e => e.mensagem + (e.origem ? ' [' + e.origem + ']' : '') + ' — ' + plural(e.vezes, 'vez', 'vezes')
    + ', ' + plural(e.pessoas, 'pessoa', 'pessoas') + '; ' + e.espacos.map(nomeEsp).join(', ')
    + (e.versoes.length ? '; versão ' + e.versoes.join(', ') : '') + (e.telas.length ? '; tela ' + e.telas.join(', ') : '') + (e.aparelhos.length ? '; ' + e.aparelhos.join(', ') : '');
  const texto = [
    'Conferência diária do Ciclo da Riqueza — ' + quando, '',
    'ERROS DO APP (últimas 24 h): ' + (erros.length ? plural(nErros, 'erro', 'erros') + ' em ' + plural(erros.length, 'tipo', 'tipos') : 'nenhum'),
    ...erros.map(e => '• ' + linhaErro(e)), '',
    'DADOS (' + conferidos + '): ' + (nProb ? plural(nProb, 'checagem falhou', 'checagens falharam') : 'tudo certo'),
    ...comProblema.flatMap(e => ['', nomeEsp(e.id) + ':', ...e.problemas.flatMap(p => ['  ' + p.titulo, ...p.detalhes.map(t => '    • ' + t)])]),
  ].join('\n');
  const td = 'style="padding:6px 8px;border-top:1px solid #34302A;vertical-align:top;font-size:13px"';
  const errosHtml = erros.length ? '<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse"><tr style="color:#9A9187;font-size:11px;text-transform:uppercase"><td style="padding:4px 8px">Erro</td><td style="padding:4px 8px">Vezes</td><td style="padding:4px 8px">Onde</td></tr>'
    + erros.map(e => '<tr><td ' + td + '><b>' + esc(e.mensagem) + '</b>' + (e.origem ? '<div style="color:#9A9187;font-size:12px">' + esc(e.origem) + '</div>' : '') + '</td>'
      + '<td ' + td + '>' + e.vezes + '<div style="color:#9A9187;font-size:12px">' + esc(plural(e.pessoas, 'pessoa', 'pessoas')) + '</div></td>'
      + '<td ' + td + '>' + esc(e.espacos.map(nomeEsp).join(', ')) + '<div style="color:#9A9187;font-size:12px">' + esc([e.versoes.join(', '), e.telas.length ? 'tela ' + e.telas.join(', ') : '', e.aparelhos.join(', ')].filter(Boolean).join(' · ')) + '</div></td></tr>').join('')
    + '</table>' : '<p>Nenhum erro do app nas últimas 24 h.</p>';
  const dadosHtml = nProb ? comProblema.map(e => '<h3 style="font-size:15px;margin:16px 0 6px;color:#F2CF86">' + esc(nomeEsp(e.id)) + '</h3>'
    + e.problemas.map(p => '<div style="margin:0 0 8px"><b>' + esc(p.titulo) + '</b><ul style="margin:4px 0 0 18px;padding:0">' + p.detalhes.map(t => '<li>' + esc(t) + '</li>').join('') + '</ul></div>').join('')).join('')
    : '<p>Nenhum problema nos dados.</p>';
  const html = pagina(assunto, '<h2 style="font-size:17px;margin:0 0 8px">Erros do app (últimas 24 h)</h2>' + errosHtml
    + '<h2 style="font-size:17px;margin:22px 0 4px">Dados</h2><div style="color:#9A9187;font-size:13px">' + esc(conferidos) + '</div>' + dadosHtml);
  return { assunto, texto, html, tudoCerto };
}
function pagina(titulo, corpo) {
  return '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"></head><body style="margin:0;padding:20px;background:#0D0C0B;color:#F3EDE3;font-family:Archivo,Helvetica,Arial,sans-serif">'
    + '<div style="max-width:640px;margin:0 auto"><div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;color:#E4A73C;font-weight:800">Ciclo da Riqueza · conferência diária</div>'
    + '<h1 style="font-size:20px;margin:4px 0 16px">' + esc(titulo) + '</h1>' + corpo + '</div></body></html>';
}

// ---------------------------------------------------------------- a rodada
// db: cliente Supabase com a chave do servidor; calc: calculos.js; enviar: enviadorResend(...) ou null.
// para: lista de e-mails (segredo CONFERENCIA_PARA); tudoCertoPorEmail: false não manda o "tudo certo".
const q = async p => { const r = await p; if (r.error) throw new Error(r.error.message); return r.data; };
const todas = async (db, t, espacoId) => { const out = []; for (let de = 0; ; de += 1000) { const d = await q(db.from(t).select('*').eq('espaco_id', espacoId).range(de, de + 999)); out.push(...d); if (d.length < 1000) return out; } };

export async function rodarConferencia({ db, calc, agora = new Date(), enviar, para, tudoCertoPorEmail = true }) {
  const { dia: hoje, hora } = agoraSP(agora);
  const desde = new Date(agora - DIA).toISOString();
  const erros = agruparErros(await q(db.from('erros_app').select('*').gte('criado_em', desde)));

  // só os espaços que já estão no Supabase: com configuração ou banco conectado
  const ids = [...new Set([...(await q(db.from('config').select('espaco_id'))), ...(await q(db.from('pluggy_itens').select('espaco_id')))].map(r => r.espaco_id))].sort((a, b) => a - b);
  const nomes = Object.fromEntries((await q(db.from('espacos').select('id, apelido').in('id', ids.length ? ids : [-1]))).map(e => [e.id, e.apelido]));
  const espacos = [];
  for (const id of ids) {
    let problemas;
    try {
      const fonte = { config: (await q(db.from('config').select('*').eq('espaco_id', id)))[0] || {} };
      for (const t of ['cartoes', 'compras', 'lancamentos', 'pluggy_itens']) fonte[t] = await todas(db, t, id);
      problemas = checarEspaco(fonte, calc, agora);
    } catch (e) { problemas = [{ codigo: 'erro', titulo: 'A conferência não conseguiu ler este espaço', detalhes: [String((e && e.message) || e).slice(0, 200)] }]; }
    espacos.push({ id, nome: nomes[id] || '', problemas });
  }
  const email = montarEmail({ erros, espacos, hoje });
  const res = { ok: true, hoje, erros: erros.length, problemas: espacos.reduce((s, e) => s + e.problemas.length, 0), espacos: espacos.length, assunto: email.assunto, tudoCerto: email.tudoCerto };
  if (email.tudoCerto && !tudoCertoPorEmail) return Object.assign(res, { enviado: false, msg: 'tudo certo (e-mail "tudo certo" desligado)' });
  if (!para || !para.length) return Object.assign(res, { enviado: false, msg: 'sem CONFERENCIA_PARA: nada enviado', texto: email.texto });
  if (!enviar) return Object.assign(res, { enviado: false, msg: 'modo teste ou sem chave do Resend: nada enviado', texto: email.texto });
  const r = await enviar({ para, assunto: email.assunto, texto: email.texto, html: email.html, chave: 'conferencia-' + hora });
  return Object.assign(res, { enviado: r.ok, erro: r.erro, msg: r.ok ? 'enviado' : 'erro no envio: ' + r.erro });
}
