// Um "cliente Supabase" mínimo sobre o Postgres local (PGlite), para os testes.
// Faz só o que calculos.js usa: from(t).select/insert/update/delete/upsert com eq, in, order, range
// e maybeSingle, e rpc(função). Cada pedido roda como a pessoa logada (role authenticated e
// auth.uid() = uid), então o RLS de supabase/dados.sql vale como no Supabase de verdade.
// Responde como a API: { data, error }, datas em texto e números em número.
// uid = null: roda como dono do banco (para preparar os dados do teste).
// uid = 'servidor': roda como o papel service_role (chave de serviço: ignora o RLS, mas precisa das
// permissões de cada tabela), como a Edge Function da Pluggy no Supabase.
export function clienteLocal(db, uid) {
  const ident = s => '"' + String(s).replace(/"/g, '""') + '"';
  const comoUsuario = async (texto, params) => {
    if (uid == null) return db.query(texto, params);
    if (uid === 'servidor') {
      await db.exec('set role service_role');
      try { return await db.query(texto, params); } finally { await db.exec('reset role'); }
    }
    await db.exec(`set role authenticated; set app.uid = '${uid}'`);
    try { return await db.query(texto, params); } finally { await db.exec('reset role'); }
  };
  const valorSql = v => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v);

  function consulta(tabela) {
    const q = { tabela, op: 'select', colunas: '*', filtros: [], ordem: null, de: null, ate: null, um: false, dados: null, conflito: null };
    const onde = params => {
      if (!q.filtros.length) return '';
      return ' where ' + q.filtros.map(f => {
        if (f.tipo === 'eq') { params.push(f.v); return `${ident(f.c)} = $${params.length}`; }
        if (f.tipo === 'gte') { params.push(f.v); return `${ident(f.c)} >= $${params.length}`; }
        const ps = f.v.map(v => { params.push(v); return '$' + params.length; });
        return ps.length ? `${ident(f.c)} in (${ps.join(', ')})` : 'false';
      }).join(' and ');
    };
    async function rodar() {
      const params = []; let texto;
      if (q.op === 'select') {
        texto = `select coalesce(json_agg(x), '[]') as j from (select ${q.colunas} from ${ident(tabela)}${onde(params)}` +
          (q.ordem ? ` order by ${ident(q.ordem)}` : '') + (q.de != null ? ` limit ${q.ate - q.de + 1} offset ${q.de}` : '') + ') x';
      } else if (q.op === 'delete') {
        texto = `delete from ${ident(tabela)}${onde(params)}`;
      } else if (q.op === 'update') {
        const cs = Object.keys(q.dados);
        const sets = cs.map(c => { params.push(valorSql(q.dados[c])); return `${ident(c)} = $${params.length}`; });
        texto = `update ${ident(tabela)} set ${sets.join(', ')}${onde(params)}`;
      } else {   // insert / upsert
        const linhas = Array.isArray(q.dados) ? q.dados : [q.dados];
        if (!linhas.length) return { data: null, error: null };
        const cs = [...new Set(linhas.flatMap(Object.keys))];
        const vals = linhas.map(l => '(' + cs.map(c => { if (l[c] === undefined) return 'default'; params.push(valorSql(l[c])); return '$' + params.length; }).join(', ') + ')');
        texto = `insert into ${ident(tabela)} (${cs.map(ident).join(', ')}) values ${vals.join(', ')}`;
        if (q.op === 'upsert') {
          const chave = q.conflito.split(',').map(s => s.trim());
          const resto = cs.filter(c => !chave.includes(c));
          texto += ` on conflict (${chave.map(ident).join(', ')}) do ` + (resto.length ? 'update set ' + resto.map(c => `${ident(c)} = excluded.${ident(c)}`).join(', ') : 'nothing');
        }
      }
      try {
        const r = await comoUsuario(texto, params);
        if (q.op !== 'select') return { data: null, error: null };
        const linhas = r.rows[0].j;
        if (q.um) return linhas.length > 1 ? { data: null, error: { message: 'mais de uma linha' } } : { data: linhas[0] || null, error: null };
        return { data: linhas, error: null };
      } catch (e) { return { data: null, error: { message: e.message } }; }
    }
    const b = {
      select(c) { const cs = String(c || '*').split(',').map(s => s.trim()).filter(Boolean); q.colunas = cs.length && !cs.includes('*') ? cs.map(ident).join(', ') : '*'; return b; },   // só as colunas pedidas, como a API (vale o grant por coluna)
      insert(d) { q.op = 'insert'; q.dados = d; return b; },
      upsert(d, o) { q.op = 'upsert'; q.dados = d; q.conflito = (o && o.onConflict) || 'id'; return b; },
      update(d) { q.op = 'update'; q.dados = d; return b; },
      delete() { q.op = 'delete'; return b; },
      eq(c, v) { q.filtros.push({ tipo: 'eq', c, v }); return b; },
      in(c, v) { q.filtros.push({ tipo: 'in', c, v }); return b; },
      gte(c, v) { q.filtros.push({ tipo: 'gte', c, v }); return b; },
      order(c) { q.ordem = c; return b; },
      range(de, ate) { q.de = de; q.ate = ate; return b; },
      maybeSingle() { q.um = true; return b; },
      then(ok, erro) { return rodar().then(ok, erro); },
    };
    return b;
  }

  return {
    from: consulta,
    async rpc(nome) {
      try { const r = await comoUsuario(`select coalesce(json_agg(x), '[]') as j from public.${ident(nome)}() x`); return { data: r.rows[0].j, error: null }; }
      catch (e) { return { data: null, error: { message: e.message } }; }
    },
  };
}
