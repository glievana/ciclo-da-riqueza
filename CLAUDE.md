# Ciclo da Riqueza

App de finanças pessoais (individual ou casal) da **LM Soluções Tecnológicas Ltda** (Gabriel Lievana e Alcionei Miranda, sócios; Alcionei é o CEO e cuida da parte jurídica). Baseado no método da mentoria do Alcionei:

> receita → padrão de vida → resultado → investimento / alavancagem (crédito que compra ativo) / "eu mereço" (consumo)

O número principal é o **% da receita que vira investimento** (meta padrão: 10%). O app ensina e desafia; **não recomenda investimentos específicos** (regra da CVM) e a IA nunca inventa números.

Em uso hoje: Gabriel e Adna (piloto fundador) e os mentorados do Alcionei (desde 07/12/2026). Endereços: `https://ciclodariqueza.app.br` e `https://glievana.github.io/ciclo-da-riqueza/` (GitHub Pages, publica ao dar push na `main`).

## Regras de trabalho (o Gabriel pediu assim)

- Atuar como **analista crítico**: avaliar com rigor, apontar erros com evidência, comparar com concorrentes ao sugerir melhorias.
- **Nada vai para o ar sem teste.** Todo fluxo que a pessoa usa (login, troca de senha, convite, importação, parcelas) precisa de teste em `testes/` antes de publicar. Bug corrigido ganha um teste que reproduz o caso real.
- Escrever para o usuário em **português do Brasil**, simples, sem jargão técnico.
- Linguagem do app: **Receita** e **Despesa** (nunca "gasto", "entrada", "saída"); status **Realizado** / **A realizar**.
- Ciclos válidos: `Receita`, `Padrão de vida`, `Investimento`, `Alavancagem`, `Eu mereço`, `A classificar`, `Fora do ciclo`. **Alavancagem nunca é aplicada sozinha** pela IA.
- Não divulgar aos mentorados a quantidade máxima de cartões.
- Dados de mentorados são de outras pessoas: não ler, copiar ou alterar sem pedido do Gabriel; nunca colocar dados reais em testes ou no repositório.

## Arquitetura hoje

| Peça | Onde | Observação |
|---|---|---|
| App (PWA) | `index.html` (arquivo único: HTML, CSS e JS) | `demo.js` gera os casais fictícios do modo demonstração (`?demo=ruim` / `?demo=otimo`) |
| Cache do app | `sw.js` | **Subir a versão `cr-vNN` a cada publicação** (hoje `cr-v51`); a estratégia é rede primeiro |
| Termos e privacidade | `termos.html` | Versão de aceite `TERMOS_VERSAO = '1.0'` no `index.html`. Subir a versão obriga todos a aceitar de novo: só com aprovação do Alcionei |
| Login e contas | Supabase `ciclo-da-riqueza` (região São Paulo, plano Pro), `supabase/contas.sql` | Tabelas `espacos`, `membros`, `convites`, `aceites`, `fila_espera`; o app só usa as funções `meu_espaco`, `criar_convite`, `ver_convite`, `aceitar_convite`, `registrar_aceite`, `pessoas_do_espaco` |
| Dados financeiros (hoje) | Uma **planilha Google por espaço**, com Apps Script implantado como App da Web | O app chama `API?k=<chave>` (GET = ler tudo) e POST com `acao`: `lancar`, `lancarLote`, `editar`, `editarLote`, `excluir`, `classificar`, `confirmar`, `configurar`, `cartoes`, `meta`, `login`. O código do Apps Script **não está neste repositório** |
| IA | Supabase Edge Function `ia` (Anthropic) | Ações `lancar`, `veredito`, `pergunta`; chave só no segredo `ANTHROPIC_API_KEY`; uso por espaço em `uso_ia` |
| Open Finance | Pluggy (Meu Pluggy, uso pessoal) | Hoje só o casal usa, pelo Apps Script da planilha. Para mentorados será preciso plano comercial |

Logins: com e-mail/Google (Supabase) para os mentorados; o casal ainda entra pelo login antigo com a chave da planilha (`?senha` abre esse login). `CONTA_URL_PADRAO` e `CONTA_ANON_PADRAO` no `index.html` ligam o login próprio (a chave anon é pública, não é segredo).

Troca de senha: o modelo de e-mail "Reset password" do Supabase aponta para `{{ .RedirectTo }}?token_hash={{ .TokenHash }}&type=recovery`; o app confirma com `verifyOtp` em `iniciarConta()`. O cliente usa PKCE. Ver `testes/senha.test.cjs`.

## Migração das planilhas para o Supabase (em andamento)

Objetivo: tirar as contas do Apps Script (cada planilha tem uma cópia do código e cada correção precisa ser repetida) e acabar com o limite de o app só ver os lançamentos recentes.

1. **Tabelas: feito (09/12/2026).** `supabase/dados.sql`, já rodado no projeto. Doze tabelas com RLS "do meu espaço" (`espaco_id in meus_espacos()`): `config`, `categorias`, `cartoes`, `compras`, `receitas_fixas`, `contas_fixas`, `lancamentos`, `previsao`, `investimentos`, `corridas`, `regras`, `pluggy_itens` (só leitura pelo app). Compra parcelada = linha em `compras` + parcelas em `lancamentos` com `compra_id`; as parcelas futuras saem da compra, nunca do texto "1/10" da descrição. Chaves da Pluggy vão para segredos do servidor, não para tabela.
2. **Próximo: cálculos no app.** Levar para JavaScript testável o que o Apps Script calcula hoje (ver o formato de `j.dados` que `buscar()` devolve: `meses`, `cartoes`, `orc`, `gastos`, `fixas`, `parcelas`, `livresEm`, `invest`, `listas`, `recentes`, `receitas`, `ciclo`, `fila`, `saude`, `extrato`). Criar uma camada de dados com duas fontes (planilha e Supabase) que devolve o mesmo formato, para trocar sem mexer nas telas. Testes comparando os totais por mês nas duas fontes.
3. **Copiar os dados:** ler cada planilha (abas Lançamentos, Cartões, Previsão, Investimentos, Uber e 99, Listas) e gravar no Supabase; conferir mês a mês; guardar `linha_planilha`.
4. **Casal primeiro** (semana de 14/12), uma semana usando o Supabase com a planilha de reserva. **Mentorados de 5 a 9/01/2027**, um por vez, avisando antes; a planilha fica como cópia de segurança por até 30 dias (está escrito no aviso de privacidade).

Remendo que some com a migração: `ajustarParcelas()` no `index.html` corrige no app as compras parceladas importadas, porque a planilha devolve só a última parcela (`testes/parcelas.test.mjs`).

## Testes

```
cd testes
npm install
npx playwright install chromium   # só na primeira vez
npm test                          # banco + parcelas + troca de senha
```

- `banco.test.mjs`: roda `contas.sql` e `dados.sql` num Postgres local (PGlite) e confere o isolamento entre contas.
- `parcelas.test.mjs`: lê `ajustarParcelas()` do próprio `index.html` e testa os casos reais de 09/12.
- `senha.test.cjs`: abre o app num iPhone simulado com o Supabase simulado e testa os 6 jeitos de o link de troca de senha voltar. Se o ambiente já tiver um Playwright próprio, use `PLAYWRIGHT_MODULE=<caminho do playwright> npm run test:senha`.

## Publicar

1. `npm test` passando.
2. Subir `cr-vNN` em `sw.js`.
3. Commit em português dizendo o que mudou para quem usa, e push na `main` (GitHub Pages publica em 1 a 2 minutos).
4. Atualizar o documento do projeto no claude.ai (`claude/ciclo-feedback-08-12.md` ou `claude/ciclo-migracao-supabase.md`).

Mudanças no Supabase (SQL, modelos de e-mail, configuração de login) ficam versionadas em `supabase/` e são aplicadas pelo SQL Editor do projeto.
