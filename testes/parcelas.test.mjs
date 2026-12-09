// Parcelas: testa ajustarParcelas() do index.html com os casos reais de 09/12/2026.
// A função é lida do próprio index.html, então o teste sempre confere o código publicado.
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import path from 'path';

const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(path.join(raiz, 'index.html'), 'utf8');
const ini = html.indexOf('function ajustarParcelas'), fim = html.indexOf('async function buscar', ini);
if (ini < 0 || fim < 0) { console.log('FALHA ajustarParcelas não encontrada no index.html'); process.exit(1); }
const ajustarParcelas = new Function(html.slice(ini, fim) + '; return ajustarParcelas;')();

let falhas = 0;
const ok = (cond, msg) => { console.log((cond ? '  ok   ' : '  FALHA ') + msg); if (!cond) falhas++; };
console.log('parcelas');

// Como a planilha devolvia em 09/12: compra importada "1/10" aparecia só como a última parcela.
const dados = () => ({
  mesAtual: '2026-12', livresEm: '2027-12',
  parcelas: [
    { desc: 'Mercado*Urbanzonejean 10/10', cartao: 'Cartão Nubank', valor: 75.55, restantes: 1, primeira: '2027-09', ultima: '2027-09' },
    { desc: 'Kalunga Gran*Kalunga 3/3', cartao: 'Cartão Nubank', valor: 159.43, restantes: 1, primeira: '2027-02', ultima: '2027-02' },
    { desc: 'INFPAY* GRIFE IMPORTS (2/2)', cartao: 'Cartão Inter', valor: 84.95, restantes: 1, primeira: '2027-01', ultima: '2027-01' },
  ],
  meses: ['2027-01', '2027-02', '2027-08', '2027-09'].map(mes => ({ mes, desp: 1000, despPrev: 1000, sobra: 500, sobraPrev: 500 })),
  recentes: [
    { desc: 'Mercado*Urbanzonejean 1/10', parcela: '1/10', valor: 75.55, comp: '2026-12', forma: 'Cartão Nubank', tipo: 'Despesa' },
    { desc: 'Kalunga Gran*Kalunga 1/3', parcela: '1/3', valor: 159.44, comp: '2026-12', forma: 'Cartão Nubank', tipo: 'Despesa' },
    { desc: 'INFPAY GRIFE IMPORTS EMBU DAS ART BRA', parcela: '1/2', valor: 84.95, comp: '2026-12', forma: 'Cartão Inter', tipo: 'Despesa' },
  ],
});
const d = ajustarParcelas(dados());
const p = nome => d.parcelas.find(x => x.desc.startsWith(nome));

ok(p('Mercado*Urbanzone') && p('Mercado*Urbanzone').restantes === 9, 'Urbanzone 1/10 em dez/26: faltam 9 (não 1)');
ok(p('Mercado*Urbanzone').primeira === '2027-01' && p('Mercado*Urbanzone').ultima === '2027-09', 'Urbanzone: jan/27 a set/27');
ok(p('Mercado*Urbanzone').desc === 'Mercado*Urbanzonejean' && p('Mercado*Urbanzone').total === 10, 'título sem "10/10" e com o total de parcelas');
ok(p('Kalunga').restantes === 2 && p('Kalunga').primeira === '2027-01', 'Kalunga 1/3: faltam 2 (jan e fev/27)');
ok(p('INFPAY').restantes === 1 && p('INFPAY').desc.includes('(2/2)'), 'Grife 1/2: a planilha já acertava e nada muda');
const m = k => d.meses.find(x => x.mes === k);
ok(m('2027-01').desp === 1234.99, 'jan/27 ganha Urbanzone + Kalunga (R$ 234,99)');
ok(m('2027-02').desp === 1075.55, 'fev/27 ganha só a Urbanzone (a Kalunga de fev já estava na planilha)');
ok(m('2027-09').desp === 1000, 'set/27 não soma de novo (a planilha já tinha a última parcela)');
ok(m('2027-01').sobra === 265.01, 'a sobra do mês cai na mesma medida');
ok(d.livresEm === '2027-12', '"livres em" não volta para trás');
const dup = JSON.stringify(ajustarParcelas(d));
ok(dup === JSON.stringify(d), 'rodar de novo nos mesmos dados não soma duas vezes');

console.log(falhas ? `parcelas: ${falhas} falha(s)` : 'parcelas: tudo certo');
process.exit(falhas ? 1 : 0);
