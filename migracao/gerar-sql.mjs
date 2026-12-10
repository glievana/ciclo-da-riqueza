// Etapa 3 da migração: transforma as tabelas montadas por planilha.mjs num SQL para colar no
// SQL Editor do Supabase. Tudo numa transação: ou entra tudo, ou nada.
// Trava: se o espaço já tiver lançamentos, para com erro (não copia duas vezes nem mistura dados).
// O SQL gerado tem dados reais: gerar fora do repositório e apagar depois de rodar.
const COLS = {
  categorias: ['nome', 'tipo', 'ciclo_padrao', 'ordem', 'ativa'],
  cartoes: ['nome', 'banco', 'final', 'titular', 'limite', 'dia_fechamento', 'dia_vencimento', 'ordem', 'ativo'],
  compras: ['id', 'descricao', 'forma', 'valor_parcela', 'parcelas', 'primeira_fatura', 'categoria', 'ciclo'],
  receitas_fixas: ['pessoa', 'descricao', 'categoria', 'dia', 'valor', 'ativa', 'ordem'],
  contas_fixas: ['nome', 'categoria', 'dia', 'valor', 'ativa', 'ordem'],
  previsao: ['categoria', 'mes', 'valor'],
  lancamentos: ['id', 'data', 'descricao', 'categoria', 'tipo', 'forma', 'responsavel', 'valor', 'compra_id', 'parcela_num', 'parcela_total', 'fatura', 'competencia', 'ciclo', 'origem', 'pluggy_id', 'linha_planilha'],
  investimentos: ['data', 'tipo', 'valor', 'onde', 'obs'],
  corridas: ['data', 'plataforma', 'horas', 'km', 'ganhos', 'gorjetas'],
  regras: ['chave', 'categoria', 'ciclo', 'usos'],
  pluggy_itens: ['banco', 'item_id', 'forma', 'controlar_desde', 'ultima_sync', 'status'],
};
const CFG = ['pessoas', 'meta', 'mes_inicial', 'emails', 'pronto', 'investido_inicial', 'aporte_min', 'aporte_max', 'cdi', 'pct_cdi', 'ir', 'uber_km_l', 'uber_preco_litro'];

function jsonLiteral(v) {
  const s = JSON.stringify(v);
  let tag = 'j'; while (s.includes('$' + tag + '$')) tag += 'j';
  return `$${tag}$${s}$${tag}$::jsonb`;
}

export function gerarSql(t, espacoId) {
  const esp = +espacoId; if (!(esp > 0)) throw new Error('espaço inválido');
  const out = [`-- Cópia da planilha para o espaço ${esp}. Gerado em ${new Date().toISOString()}. Rodar uma vez.`, 'begin;',
    `do $$ begin
  if not exists (select 1 from public.espacos where id = ${esp}) then raise exception 'espaço ${esp} não existe'; end if;
  if exists (select 1 from public.lancamentos where espaco_id = ${esp}) then raise exception 'o espaço ${esp} já tem lançamentos: a cópia não roda duas vezes'; end if;
end $$;`];
  const cfg = Object.fromEntries(CFG.filter(c => t.config && t.config[c] !== undefined && t.config[c] !== null).map(c => [c, t.config[c]]));
  cfg.espaco_id = esp;
  const cs = Object.keys(cfg);
  out.push(`insert into public.config (${cs.join(', ')}) select ${cs.join(', ')} from jsonb_populate_record(null::public.config, ${jsonLiteral(cfg)})
  on conflict (espaco_id) do update set ${cs.filter(c => c !== 'espaco_id').map(c => `${c} = excluded.${c}`).join(', ')};`);
  for (const [tab, cols] of Object.entries(COLS)) {
    const linhas = (t[tab] || []).map(l => Object.assign(Object.fromEntries(cols.filter(c => l[c] !== undefined).map(c => [c, l[c]])), { espaco_id: esp }));
    if (!linhas.length) continue;
    const usadas = ['espaco_id', ...cols.filter(c => linhas.some(l => c in l))];
    // cartões e categorias podem já existir (configuração feita no app): atualiza pelo nome
    const conflito = tab === 'cartoes' || tab === 'categorias' ? ` on conflict (espaco_id, nome) do update set ${usadas.filter(c => c !== 'espaco_id' && c !== 'nome').map(c => `${c} = excluded.${c}`).join(', ')}` : '';
    out.push(`insert into public.${tab} (${usadas.join(', ')}) select ${usadas.join(', ')} from jsonb_populate_recordset(null::public.${tab}, ${jsonLiteral(linhas)})${conflito};`);
  }
  out.push(`select (select count(*) from public.lancamentos where espaco_id = ${esp}) as lancamentos, (select count(*) from public.compras where espaco_id = ${esp}) as compras,
  (select count(*) from public.previsao where espaco_id = ${esp}) as previsao, (select count(*) from public.cartoes where espaco_id = ${esp}) as cartoes;`);
  out.push('commit;');
  return out.join('\n');
}
