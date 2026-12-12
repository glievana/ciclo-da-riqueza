// Etapa 3 da migração: converte as abas de uma planilha do Ciclo (valores como o Google Sheets
// mostra: "R$ 1.234,56", "19/09/2026", "nov./2026") nas linhas das tabelas de supabase/dados.sql.
// Não lê nem grava nada sozinho: recebe os valores das abas e devolve { config, cartoes, compras,
// lancamentos, previsao, categorias, pluggy_itens, investimentos, corridas }.
// Nunca guardar dados reais no repositório: as abas lidas ficam fora dele.
import { randomUUID } from 'crypto';
import { createRequire } from 'module';
const { planoParcelas } = createRequire(import.meta.url)('../calculos.js');

const MESES = { jan: 1, fev: 2, mar: 3, abr: 4, mai: 5, jun: 6, jul: 7, ago: 8, set: 9, out: 10, nov: 11, dez: 12 };
const pad = n => String(n).padStart(2, '0');
export const txt = v => (v == null ? '' : String(v).replace(/ /g, ' ').trim());
// "R$ 1.234,56", "-R$ 25,53", "–", "" → número (vazio e traço = null)
export function dinheiro(v) {
  const s = txt(v); if (!s || s === '–' || s === '-') return null;
  const neg = /^-|−/.test(s), n = s.replace(/[^\d,]/g, '').replace(',', '.');
  return n ? (neg ? -1 : 1) * +n : null;
}
export const pct = v => { const s = txt(v); if (!s) return null; const n = +s.replace('%', '').replace(/\./g, '').replace(',', '.'); return isNaN(n) ? null : n / 100; };
// "19/09/2026" → "2026-09-19"
export function data(v) { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(txt(v)); return m ? `${m[3]}-${pad(m[2])}-${pad(m[1])}` : null; }
// "nov./2026" ou "01/11/2026" → "2026-11"
export function mes(v) {
  const s = txt(v).toLowerCase(), m = /^([a-zç]{3})\.?\/(\d{4})$/.exec(s);
  if (m && MESES[m[1]]) return `${m[2]}-${pad(MESES[m[1]])}`;
  const d = data(s); return d ? d.slice(0, 7) : null;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CICLOS = ['Receita', 'Padrão de vida', 'Investimento', 'Alavancagem', 'Eu mereço', 'A classificar', 'Fora do ciclo'];

// abas: {
//   lancamentos: linhas a partir da 5 (A:O),     cartoes: B5:F (Cartão, Titular, Limite, Fechamento, Vencimento),
//   parcelamentos: B27:G (Descrição, Cartão, Parcela, Restantes, 1ª fatura que falta, Última),
//   previsao: A4:N (linha 4 = cabeçalho com os meses),   listas: A1:N,   inicio: { mesInicial },
//   meta,  investimentos: { saldo, min, max, cdi, pctCdi, ir, movimentos: H27:L },   corridas: A7:F,
//   pluggy: [{ banco, item_id, forma }], pluggyDesde, ultimaSync,   pessoas: ['Ele', 'Ela'],
//   fixas: [{ nome, cat, dia, previsto }] (as contas fixas não ficam em aba: estão no código do Apps Script;
//           ler de j.dados.fixas do mês atual, que a planilha devolve ao app) }
export function planilhaParaTabelas(abas) {
  const avisos = [];
  // ---- lançamentos (copia a competência e o "Ciclo usado" calculados pela planilha)
  const lancamentos = [];
  (abas.lancamentos || []).forEach((r, i) => {
    if (!r || !r.some(c => txt(c))) return;
    const linha = i + 5, [dt, desc, cat, tipo, forma, resp, valor, parc, fat, comp, , id, , , usado] = r.map(txt);
    const d = data(dt), v = Math.abs(dinheiro(valor) || 0);
    if (!d || !(v > 0) || !['Despesa', 'Receita', 'Estorno'].includes(tipo) || !cat || !forma) { avisos.push(`linha ${linha} ignorada (data, valor, tipo, categoria ou forma inválidos)`); return; }
    const p = /^(\d+)\s*\/\s*(\d+)$/.exec(parc), pn = p ? +p[1] : null, pt = p ? +p[2] : null, temParc = p && pt >= 2 && pn >= 1 && pn <= pt;
    const prev = /^PREV/i.test(id), banco = UUID.test(id);
    const ciclo = tipo === 'Receita' ? 'Receita' : CICLOS.includes(usado) ? usado : 'A classificar';
    lancamentos.push({ id: randomUUID(), data: d, descricao: (desc || cat).slice(0, 200), categoria: cat, tipo, forma, responsavel: resp || null, valor: Math.round(v * 100) / 100,
      parcela_num: temParc ? pn : null, parcela_total: temParc ? pt : null, fatura: mes(fat), competencia: mes(comp) || d.slice(0, 7), ciclo,
      origem: prev ? 'previsto' : banco ? 'banco' : 'manual', pluggy_id: banco ? id : null, linha_planilha: linha });
  });

  // ---- cartões e parcelamentos em aberto
  const cartoes = (abas.cartoes || []).filter(r => r && txt(r[0])).map((r, i) => ({ nome: txt(r[0]), titular: txt(r[1]) || null, limite: dinheiro(r[2]),
    dia_fechamento: +txt(r[3]) || null, dia_vencimento: +txt(r[4]) || null, ordem: i, ativo: true }));
  const compras = [];
  (abas.parcelamentos || []).forEach((r, i) => {
    if (!r || !txt(r[0])) return;
    const n = +txt(r[3]), primeira = mes(r[4]), v = dinheiro(r[2]);
    if (!(n >= 1) || !primeira || !(v > 0)) { avisos.push(`parcelamento ${i + 1} ignorado (parcelas, 1ª fatura ou valor inválidos)`); return; }
    // a planilha só guarda o que falta: vira uma compra com as parcelas restantes a partir da 1ª que falta
    compras.push({ id: randomUUID(), descricao: txt(r[0]), forma: txt(r[1]), valor_parcela: v, parcelas: n, primeira_fatura: primeira, categoria: null, ciclo: null });
  });
  // cada parcela lançada fica ligada à sua compra (a mesma regra do app, calculos.js planoParcelas): a compra que a
  // planilha guardava com só a última parcela volta a começar na parcela lançada; parcela sem compra cria a compra.
  const plano = planoParcelas(lancamentos, compras, { cartoes, novoId: randomUUID });
  plano.atualizar.forEach(a => Object.assign(compras.find(c => c.id === a.id), a));
  compras.push(...plano.novas);
  const ligar = new Map(plano.ligar.map(x => [x.id, x.compra_id]));
  lancamentos.forEach(l => { if (ligar.has(l.id)) l.compra_id = ligar.get(l.id); });

  // ---- previsão: coluna "Base mensal" + só os meses digitados por cima (diferentes da base)
  const prevAba = abas.previsao || [], cab = (prevAba[0] || []).map(mes), previsao = [];
  const nomeCat = s => txt(s).replace(/\s+—.*$/, '').replace(/^Uber\/99.*$/, 'Uber/99');
  prevAba.slice(1).forEach(r => {
    const cat = nomeCat(r && r[0]); if (!cat || /^(RECEITAS|DESPESAS|Total|Faturas|Aporte)/i.test(cat)) return;
    const base = dinheiro(r[1]);
    if (base != null && base !== 0) previsao.push({ categoria: cat, mes: 'base', valor: base });
    for (let c = 2; c < r.length; c++) {
      const v = dinheiro(r[c]); if (!cab[c] || v == null) continue;
      if (Math.abs(v - (base || 0)) > 0.004) previsao.push({ categoria: cat, mes: cab[c], valor: v });
    }
  });

  // ---- categorias (aba Listas, colunas M e N: categoria e ciclo padrão)
  const listas = abas.listas || [], receitasL = new Set(listas.slice(1).map(r => txt(r && r[1])).filter(Boolean));
  const categorias = listas.slice(1).filter(r => r && txt(r[12])).map((r, i) => ({ nome: txt(r[12]), tipo: receitasL.has(txt(r[12])) ? 'Receita' : 'Despesa',
    ciclo_padrao: CICLOS.includes(txt(r[13])) ? txt(r[13]) : 'A classificar', ordem: i, ativa: true }));

  // ---- investimentos e Uber
  const inv = abas.investimentos || {};
  const investimentos = [];
  (inv.movimentos || []).forEach(r => {
    const d = data(r && r[0]); if (!d) return;
    const ap = dinheiro(r[1]), rs = dinheiro(r[2]), sd = dinheiro(r[3]), onde = txt(r[4]) || null;
    if (ap) investimentos.push({ data: d, tipo: 'Aporte', valor: ap, onde });
    if (rs) investimentos.push({ data: d, tipo: 'Resgate', valor: rs, onde });
    if (sd != null) investimentos.push({ data: d, tipo: 'Saldo informado', valor: sd, onde });
  });
  const corridas = (abas.corridas || []).filter(r => r && data(r[0])).map(r => ({ data: data(r[0]), plataforma: txt(r[1]) || 'Uber', horas: dinheiro(r[2]), km: dinheiro(r[3]),
    ganhos: dinheiro(r[4]) || 0, gorjetas: dinheiro(r[5]) || 0 }));

  const config = { pessoas: (abas.pessoas || []).map(nome => ({ nome })), meta: abas.meta, mes_inicial: abas.inicio && abas.inicio.mesInicial, pronto: true,
    investido_inicial: inv.saldo, aporte_min: inv.min, aporte_max: inv.max, cdi: inv.cdi, pct_cdi: inv.pctCdi, ir: inv.ir };
  const pluggy_itens = (abas.pluggy || []).map(p => ({ banco: p.banco, item_id: p.item_id, forma: p.forma, controlar_desde: abas.pluggyDesde || null, ultima_sync: abas.ultimaSync || null, status: null }));

  const contas_fixas = (abas.fixas || []).filter(x => x && txt(x.nome)).map((x, i) => ({ nome: txt(x.nome).slice(0, 80), categoria: txt(x.cat) || null,
    dia: Math.min(Math.max(+x.dia || 0, 0), 31), valor: Math.max(+(x.valor != null ? x.valor : x.previsto) || 0, 0), ativa: true, ordem: i }));

  return { config, cartoes, compras, lancamentos, previsao, categorias, investimentos, corridas, pluggy_itens, contas_fixas, receitas_fixas: [], regras: [], avisos };
}
