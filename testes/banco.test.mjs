// Banco: roda supabase/contas.sql e supabase/dados.sql num Postgres local (PGlite) com um "auth"
// mínimo igual ao do Supabase, e confere o isolamento entre contas. Falha com código 1.
import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sql = f => readFileSync(path.join(raiz, 'supabase', f), 'utf8');
const db = new PGlite();
let falhas = 0;
const ok = (cond, msg) => { console.log((cond ? '  ok   ' : '  FALHA ') + msg); if (!cond) falhas++; };
const G = '00000000-0000-0000-0000-00000000000a', O = '00000000-0000-0000-0000-00000000000b';

await db.exec(`
  create role anon; create role authenticated;
  create schema auth;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;
  grant usage on schema auth to authenticated, anon; grant execute on function auth.uid() to authenticated, anon;
  grant usage on schema public to authenticated, anon;
`);
console.log('banco');
await db.exec(sql('contas.sql'));
await db.exec(sql('dados.sql'));
await db.exec(sql('dados.sql'));
ok(true, 'contas.sql e dados.sql rodam (dados.sql duas vezes)');

await db.exec(`
  insert into auth.users values ('${G}', 'gabriel@x'), ('${O}', 'outra@x');
  insert into espacos(api_url, chave) values ('casal', 'k1'), ('outro', 'k2');
  insert into membros values (1, '${G}', 'titular', 'Gabriel'), (2, '${O}', 'titular', 'Outra');
  insert into compras(id, espaco_id, descricao, forma, valor_parcela, parcelas, primeira_fatura)
    values ('11111111-1111-1111-1111-111111111111', 1, 'Mercado*Urbanzonejean', 'Cartão Nubank', 75.55, 10, '2026-12');
  insert into lancamentos(espaco_id, data, descricao, categoria, tipo, forma, valor, compra_id, parcela_num, parcela_total, fatura, competencia, ciclo)
    values (1, '2026-12-03', 'Mercado*Urbanzonejean', 'Vestuário/Beleza', 'Despesa', 'Cartão Nubank', 75.55, '11111111-1111-1111-1111-111111111111', 1, 10, '2026-12', '2026-12', 'Eu mereço'),
           (2, '2026-12-05', 'Padaria', 'Mercado', 'Despesa', 'Pix/Conta', 20, null, null, null, null, '2026-12', 'Padrão de vida');
`);
const como = async (uid, q) => { await db.exec(`set role authenticated; set app.uid = '${uid}'`); try { return (await db.query(q)).rows; } finally { await db.exec('reset role'); } };
const falha = async p => { try { await p; return false; } catch (e) { return true; } };

ok(JSON.stringify((await como(G, 'select descricao from lancamentos')).map(r => r.descricao)) === '["Mercado*Urbanzonejean"]', 'cada conta vê só o próprio espaço');
ok(await falha(como(O, `insert into lancamentos(espaco_id, data, descricao, categoria, tipo, forma, valor, competencia) values (1, '2026-12-01', 'x', 'Mercado', 'Despesa', 'Pix/Conta', 1, '2026-12')`)), 'não grava no espaço de outra conta');
ok(await falha(como(G, `insert into lancamentos(espaco_id, data, descricao, categoria, tipo, forma, valor, competencia, parcela_num) values (1, '2026-12-01', 'x', 'Mercado', 'Despesa', 'Pix/Conta', 1, '2026-12', 3)`)), 'recusa parcela sem o total');
ok(await falha(como(G, `insert into lancamentos(espaco_id, data, descricao, categoria, tipo, forma, valor, competencia) values (1, '2026-12-01', 'x', 'Mercado', 'Despesa', 'Pix/Conta', -5, '2026-12')`)), 'recusa valor negativo (o tipo é que dá o sinal)');
ok(await falha(como(G, `insert into pluggy_itens(espaco_id, banco, item_id) values (1, 'Inter', 'x')`)), 'app não grava conexões da Pluggy');
await db.exec('set role anon');
ok(await falha(db.query('select * from lancamentos')), 'quem não está logado não lê nada');
await db.exec('reset role');

console.log(falhas ? `banco: ${falhas} falha(s)` : 'banco: tudo certo');
process.exit(falhas ? 1 : 0);
