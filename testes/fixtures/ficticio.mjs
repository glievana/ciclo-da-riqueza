// Casal fictício (ficticio.json) nos dois formatos:
//  - fonteFicticia(): linhas das tabelas do Supabase, como o app vai gravar (ciclo e competência já gravados);
//  - abasPlanilha(): as mesmas informações nas células da planilha modelo (para digitar na cópia de teste).
import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import path from 'path';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const calc = createRequire(import.meta.url)(path.join(aqui, '..', '..', 'calculos.js'));
export const bruto = JSON.parse(readFileSync(path.join(aqui, 'ficticio.json'), 'utf8'));

export function fonteFicticia() {
  const f = structuredClone(bruto);
  const compras = f.compras;
  f.lancamentos = f.lancamentos.map(([data, descricao, categoria, tipo, forma, responsavel, valor, o = {}], i) => {
    const c = o.compra ? compras[o.compra - 1] : null;
    const l = { id: 'l' + String(i + 1).padStart(3, '0'), data, descricao, categoria, tipo, forma, responsavel, valor,
      compra_id: c ? c.id : null, parcela_num: o.parcela ? o.parcela[0] : null, parcela_total: o.parcela ? o.parcela[1] : null,
      fatura: o.fatura || null, origem: o.origem || 'manual', pluggy_id: null, linha_planilha: i + 5,
      ciclo: tipo === 'Receita' ? 'Receita' : o.ciclo || (c && c.ciclo) || calc.CICLO_PADRAO[categoria] || 'A classificar' };
    l.competencia = calc.competencia(l, f.cartoes);   // o app grava a competência ao lançar
    return l;
  });
  return f;
}

// ---- formato da planilha
const serial = iso => Math.round((Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +(iso.slice(8, 10) || 1)) - Date.UTC(1899, 11, 30)) / 864e5);
const LINHAS_PREV = { 'Salário (ele)': 6, 'Salário (ela)': 7, '13º/Férias': 8, 'Uber/99': 9, 'Outras receitas': 10, Mercado: 14, 'Farmácia/Saúde': 15, Combustível: 16,
  Carro: 17, Transporte: 18, Moradia: 19, 'Contas da casa': 20, 'Casa/Utilidades': 21, 'Restaurante/Delivery': 22, Lazer: 23, Assinaturas: 24, 'Vestuário/Beleza': 25,
  Educação: 26, Presentes: 27, Outros: 28 };
const COL = 'CDEFGHIJKLMN';

export function abasPlanilha() {
  const f = fonteFicticia(), cfg = f.config, mesesCol = Array.from({ length: 12 }, (_, i) => calc.somaMes(cfg.mes_inicial, i));
  const escritas = [];
  escritas.push({ range: "'Início'!C7", values: [[serial(cfg.mes_inicial)]] });
  escritas.push({ range: 'Ciclo!C4', values: [[cfg.meta]] });
  escritas.push({ range: "'Cartões'!B5:F6", values: f.cartoes.map(c => [c.nome, c.titular, c.limite, c.dia_fechamento, c.dia_vencimento]) });
  const L = f.lancamentos;
  const abertas = f.compras.map(c => ({ c, ab: calc.parcelasAbertas(c, L.map(l => Object.assign({ comp: l.competencia }, l))) })).filter(x => x.ab.length);
  escritas.push({ range: `'Cartões'!B27:F${26 + abertas.length}`, values: abertas.map(({ c, ab }) => [c.descricao, c.forma, c.valor_parcela, ab.length, serial(ab[0])]) });
  escritas.push({ range: `'Lançamentos'!A5:I${4 + L.length}`, values: L.map(l => [serial(l.data), l.descricao, l.categoria, l.tipo, l.forma, l.responsavel, l.valor,
    l.parcela_num ? `${l.parcela_num}/${l.parcela_total}` : '', l.fatura ? serial(l.fatura) : '']) });
  escritas.push({ range: `'Lançamentos'!L5:M${4 + L.length}`, values: L.map((l, i) => [l.origem === 'previsto' ? 'PREV-' + (i + 1) : '', l.tipo === 'Receita' ? '' : l.ciclo]) });
  f.previsao.forEach(p => {
    const lin = LINHAS_PREV[p.categoria]; if (!lin) throw new Error('categoria fora da aba Previsão: ' + p.categoria);
    const col = p.mes === 'base' ? 'B' : COL[mesesCol.indexOf(p.mes)];
    escritas.push({ range: `'Previsão'!${col}${lin}`, values: [[p.valor]] });
  });
  escritas.push({ range: 'Investimentos!C4:C6', values: [[cfg.investido_inicial], [cfg.aporte_min], [cfg.aporte_max]] });
  escritas.push({ range: `Investimentos!H27:L${26 + f.investimentos.length}`, values: f.investimentos.map(i => [serial(i.data), i.tipo === 'Aporte' ? i.valor : '', i.tipo === 'Resgate' ? i.valor : '', i.tipo === 'Saldo informado' ? i.valor : '', i.onde || '']) });
  escritas.push({ range: `'Uber e 99'!A7:F${6 + f.corridas.length}`, values: f.corridas.map(c => [serial(c.data), c.plataforma, c.horas, c.km, c.ganhos, c.gorjetas]) });
  return escritas;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) console.log(JSON.stringify(abasPlanilha()));
