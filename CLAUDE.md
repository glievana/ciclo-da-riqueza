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
| Cálculos | `calculos.js` | As fórmulas da planilha modelo (Ciclo, Painel, Cartões, Previsão, Investimentos) em JavaScript. `montarDados()` monta o mesmo `j.dados` da planilha a partir das tabelas do Supabase; `lerSupabase()` lê as tabelas; `gravarSupabase()` recebe os mesmos pedidos `{ acao }` que iam para o Apps Script e grava nas tabelas. Só é carregado com `?fonte=supabase`. **Tem uma cópia idêntica em `supabase/functions/_shared/calculos.js`** (usada pela função `pluggy` no resumo por e-mail): ao mudar um, copiar para o outro; `testes/avisos.test.mjs` falha se forem diferentes |
| Cache do app | `sw.js` | **Subir a versão `cr-vNN` a cada publicação** (hoje `cr-v57`; estava parado em v49 nas publicações v50 e v51); a estratégia é rede primeiro |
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
2. **Cálculos no app: leitura e gravação feitas (09/12/2026).** `calculos.js` reproduz as fórmulas da planilha modelo (cada regra cita a célula de origem). `buscar()` escolhe a fonte: planilha (padrão) ou Supabase (`?fonte=supabase`, guardado em `cr_fonte`; `?fonte=planilha` volta). Na fonte Supabase, um desvio único em `fetch` manda todo POST que iria para a planilha (menos o login antigo) para `CicloCalc.gravarSupabase()`, que responde no formato do Apps Script; por isso as telas não mudaram. Nessa fonte o id do lançamento (`linha`) é o uuid; `idLinha()` aceita os dois. Gravação: lançar, importar (lote), editar (confere a descrição de antes e recalcula a competência), excluir, classificar (guarda a regra em `regras`), Recebi, meta, outros cartões (do 3º em diante; tirar desliga, não apaga) e configurar (receitas que se repetem com o nome da pessoa, contas fixas, cartões pelo nome; não muda o mês inicial). Comparação: `testes/calculos.test.mjs` confere mês a mês Painel, Ciclo (todas as linhas e o acumulado), Cartões, despesa por categoria, competência e status de cada lançamento contra os valores calculados pelas fórmulas de uma cópia da planilha modelo com dados fictícios (Drive: "Ciclo da Riqueza — teste de cálculos (dados fictícios)"; dados em `testes/fixtures/ficticio.json`, resultado em `ficticio-planilha.json`). Para refazer a referência: `node testes/fixtures/ficticio.mjs` gera as células, digitar na cópia, ler os valores e atualizar o JSON.
   - Parcelado lançado pelo app grava uma linha por parcela com `parcela_num`/`parcela_total`, sem criar `compras` (a previsão sai das próprias linhas futuras). Compras da fatura importada também ficam sem `compras`: rever na etapa 3.
   - Falta: regra de conta fixa paga (hoje: lançamento com `conta_fixa_id`); saúde da Pluggy; comparar com o `j.dados` real do Apps Script do casal (o código dele não está aqui e pode não usar as fórmulas da planilha).
   - Regras que a migração precisa respeitar: no Supabase o `ciclo` é gravado ao lançar (copiar a coluna O "Ciclo usado" da planilha, não a M); o status é calculado (data futura, mês futuro ou `origem = previsto` = "A realizar"), a coluna `status` da tabela não é usada; os meses digitados por cima na aba Previsão estão presos à coluna, não ao mês: converter pela linha 4 da aba.
   - **Fora do ciclo (decisão de 10/12/2026, diferença de propósito em relação à planilha):** não conta como receita nem despesa no Painel, no Ciclo e nas despesas por categoria; aparece à parte (`foraDesp`/`foraRec` em cada mês do Painel; "+ R$ X fora do ciclo" na tela). A fatura do cartão continua com tudo. Vale só na fonte Supabase: na fonte planilha os números vêm do Apps Script, que ainda soma. O e-mail de resumo segue a mesma regra.
   - `config.aporte_min` e `config.aporte_max` foram acrescentados em `dados.sql` (rodar de novo no SQL Editor).
3. **Copiar os dados: ferramenta pronta (10/12/2026).** `migracao/planilha.mjs` converte os valores das abas como o Google Sheets mostra ("R$ 1.234,56", "19/09/2026", "nov./2026") nas linhas das tabelas: copia a competência (coluna J) e o "Ciclo usado" (coluna O), ID da Pluggy vira `origem = banco`, `PREV-` vira previsto, parcelamentos em aberto viram `compras` a partir da 1ª parcela que falta (por isso `compras.parcelas` aceita 1), da Previsão só a base e os meses digitados por cima. `migracao/gerar-sql.mjs` gera o SQL para o SQL Editor, numa transação, com trava: para se o espaço já tiver lançamentos. **O SQL e as abas lidas têm dados reais: ficam fora do repositório e são apagados depois.** Nunca copiar as chaves da aba Pluggy (Client Secret, chave do app).
   - Casal: espaço **12** ("Casal Gabriel e Adna (planilha original)"), Gabriel titular e Adna parceira já com conta. Planilha "Controle_Financeiro_Casal" (dona: Adna). Em 10/12: 343 lançamentos, 29 parcelamentos, 136 de 136 valores do Ciclo e dos Cartões iguais aos da planilha.
   - A planilha do casal usa uma regra de fatura melhor que a do modelo, e o app passou a usá-la: fatura = o maior entre o lançado e as parcelas previstas; "parcelas previstas" do Ciclo = só o que falta além do lançado. A planilha modelo dos mentorados ainda usa "lançado, se houver".
   - **Pluggy no Supabase (publicado em 10/12/2026, PRs #3 e #4; no ar para o espaço 12, às 7h e 21h).** Edge Function `supabase/functions/pluggy` (`index.ts` recebe o pedido; `sync.js` tem as regras, sem dependências, testado em `testes/pluggy.test.mjs`). É a porta do Apps Script da planilha do casal (PluggySync.gs, um arquivo "Código.gs" no projeto "Projeto sem título" da Adna; lido em 10/12, não copiado para cá porque tem nomes, e-mails e hashes de senha): cartões (fatura pelo vencimento da Pluggy ou pelo fechamento; parcela do Inter pela data da compra; manuais da fatura só são trocados quando todos aparecem no banco; parcelas futuras viram `compras`), conta corrente (Pix, boleto, débito), salário (o crédito com o texto de `receitas_fixas.padrao` substitui a previsão), receitas previstas do mês e do próximo, saúde de cada conexão (`pluggy_itens`). O que era do casal no código (nomes, contas fixas, lojas) virou linhas em `pluggy_regras`; o SQL do casal com essas linhas fica fora do repositório. Quem chama: o agendamento (`supabase/pluggy-agenda.sql`, 7h e 21h, cabeçalho `x-sync-segredo`) e o Atualizar do app na fonte Supabase (login da pessoa, só o espaço dela, no máximo a cada 3 minutos). Segredos: `PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET`, `SYNC_SEGREDO` (o mesmo valor fica no Vault como `pluggy_sync_segredo`, usado pelo agendamento); "Verify JWT" desligado (a função confere). Neste projeto o papel `service_role` não recebe permissões sozinho: cada tabela que a função usa precisa de `grant` em `dados.sql` (os testes da Pluggy e dos avisos rodam como `service_role` e pegam a falta).
   - **Avisos por e-mail (publicados em 10/12/2026, PR #5; desligados até a troca).** Resend com o domínio `ciclodariqueza.app.br` verificado (DNS no Registro.br: DKIM, `send`, `rsend`, `_dmarc`; o MX do Google do `contato@` não muda), remetente `contato@ciclodariqueza.app.br`. Envio real testado em 10/12 (resumo para o casal). **A cópia dos dados não traz os e-mails** (no Apps Script eles ficam no código, `EMAILS_RESUMO`): cada espaço precisa de `config.emails` preenchido, senão nada sai e não aparece erro; no espaço 12 já foi preenchido em 10/12. `supabase/functions/pluggy/avisos.js` (testado em `testes/avisos.test.mjs`): resumo da semana (segunda 8h, agendamento `resumo-semanal` com `{ "acao": "resumo" }`), "pague-se primeiro" (receita que caiu nos últimos 3 dias, depois de cada sincronização) e conexão com o banco que precisa de atenção (no máximo um por dia). Porta de `montarResumo_`/`resumoSemanal` e `avisoPagueSe_` do Apps Script do casal, com a linguagem do app (despesa, nunca "gasto"). Só sai para o espaço com `config.avisos_email` ligado (desligado por padrão) e e-mails em `config.emails`; o que já foi enviado fica em `avisos_enviados`. Envio pelo Resend: segredos `RESEND_API_KEY` e `AVISOS_REMETENTE`; sem a chave, a função só mostra o que mandaria. No casal, ligar `avisos_email` só no dia da troca, junto com o desligamento dos gatilhos de e-mail da planilha (senão chegam dois e-mails).
4. **Casal primeiro** (semana de 14/12), uma semana usando o Supabase com a planilha de reserva. **Mentorados de 5 a 9/01/2027**, um por vez, avisando antes; a planilha fica como cópia de segurança por até 30 dias (está escrito no aviso de privacidade).

Remendo que some com a migração: `ajustarParcelas()` no `index.html` corrige no app as compras parceladas importadas, porque a planilha devolve só a última parcela (`testes/parcelas.test.mjs`).

## Testes

```
cd testes
npm install
npx playwright install chromium   # só na primeira vez (webkit também, para conferir no Safari)
npm test                          # banco + cálculos + gravar + migração + pluggy + avisos + parcelas + troca de senha + fonte + visual
```

- `banco.test.mjs`: roda `contas.sql` e `dados.sql` num Postgres local (PGlite) e confere o isolamento entre contas.
- `calculos.test.mjs`: grava o casal fictício num Postgres local com `dados.sql`, lê como a pessoa logada e compara cada total de cada mês com o que as fórmulas da planilha calcularam.
- `gravar.test.mjs`: manda cada pedido de gravação por `gravarSupabase()` num Postgres local como a pessoa logada (cliente mínimo em `fixtures/sb-local.mjs`) e confere a linha gravada, o efeito nos totais e que nada atinge outro espaço.
- `migracao.test.mjs`: escreve o casal fictício como as abas da planilha, converte, grava pelo SQL gerado num Postgres local e confere que Ciclo, Cartões e Painel saem iguais; confere as travas (não copia duas vezes, espaço que não existe).
- `pluggy.test.mjs`: sincronização com os bancos (`supabase/functions/pluggy/sync.js`) com uma Pluggy simulada e um Postgres local: cada regra do Apps Script do casal (cartões, conta corrente, salários, saúde), rodando duas vezes sem mudar nada na segunda.
- `avisos.test.mjs`: avisos por e-mail (`supabase/functions/pluggy/avisos.js`) com um casal fictício num Postgres local lido como `service_role` e um Resend simulado: números do resumo da semana, pague-se primeiro (o que entra e o que fica fora), conexão com problema, nada repetido, aviso que falhou sai na rodada seguinte, espaço com avisos desligados não recebe nada; confere também que a cópia de `calculos.js` da função é igual à do app.
- `parcelas.test.mjs`: lê `ajustarParcelas()` do próprio `index.html` e testa os casos reais de 09/12 (o teste recorta o código entre `function ajustarParcelas` e `async function buscar`: não pôr nada novo entre as duas).
- `fonte.test.cjs`: abre o app no iPhone simulado em 09/12/2026 com a planilha e o Supabase simulados e confere que as telas Ciclo e Cartões saem iguais nas duas fontes e que, lendo do Supabase, o lançamento vai para a tabela do Supabase e nada vai para a planilha.
- `senha.test.cjs`: abre o app num iPhone simulado com o Supabase simulado e testa os 6 jeitos de o link de troca de senha voltar. Se o ambiente já tiver um Playwright próprio, use `PLAYWRIGHT_MODULE=<caminho do playwright> npm run test:senha`.
- `visual.test.cjs`: abre o modo demonstração num iPhone simulado (Chromium e, se instalado, WebKit/Safari) e confere o ciclo com fluxo animado, os níveis de efeitos (um celular lento simulado desce sozinho até o Mínimo; a escolha da pessoa vale mais), o botão + inteiro antes e depois de tocar, os ciclos da fatura que filtram a lista, que "reduzir movimento" para todas as animações e que nenhum texto do app diz "gasto".

## Visual (10/12/2026)

"Visual vivo", aprovado pelo Gabriel e pelo Alcionei: fundo em movimento, ciclo com pontos correndo nas ligações (mais grossas e rápidas quanto maior a fatia da receita; as duas voltas do ciclo têm a mesma espessura de propósito, o tamanho aparece na velocidade e nos cometas), atalhos arredondados que flutuam, barra de abas em cápsula, cartões de crédito com chip. Só CSS e SVG, sem biblioteca: o que se move usa `transform`/`opacity`, e tudo para com "reduzir movimento" (CSS `prefers-reduced-motion` e `MOVE_OK()` para os cometas SVG e a onda ao tocar). No Safari, `backdrop-filter` recorta o que passa da borda: o vidro da barra de abas fica em `.abas::before`, senão o + sai cortado.

Efeitos visuais em três níveis, como a qualidade do vídeo no Netflix: **Completo**, **Leve** (sem o desfoque de vidro, fundo parado, sem cometas; o fluxo do ciclo continua) e **Mínimo** (nada se mexe). No **Automático** (padrão) `medirFluidez()` espera o app ficar pronto e parado (sem folha aberta nem carregando), mede 3 s de quadros e usa a mediana; desce um nível só com duas medições lentas seguidas (Completo → Leve abaixo de ~38 quadros por segundo, Leve → Mínimo abaixo de 20). Durante o uso só desce; o nível fica em `cr_fx_auto2` e depois de 7 dias tenta o Completo de novo (a v57 de 10/12 media durante o carregamento e derrubava o iPhone para o Mínimo; `cr_fx_auto` é apagado). "Reduzir movimento" do celular vale como Mínimo no Automático; um nível escolhido no app (`cr_fx`) vale mais. As regras do Mínimo são as de `prefers-reduced-motion` repetidas com `html.fx-min`: ao criar uma animação nova, pôr no bloco de reduzir movimento e no do Mínimo.

**Configurações** (engrenagem `#bajustes` no topo, no lugar do Sair; `abrirAjustes()`): Aparência (efeitos visuais), Privacidade (só porcentagens, o mesmo do olho), Seus dados (receitas/cartões/contas fixas/meta quando dá para editar no app, saúde dos dados, atualizar), Conta (quem usa este celular, convidar para casal, termos, sair) e a versão do cache. Opção nova do app entra aqui.

## Publicar

1. `npm test` passando.
2. Subir `cr-vNN` em `sw.js`.
3. Commit em português dizendo o que mudou para quem usa, e push na `main` (GitHub Pages publica em 1 a 2 minutos).
4. Atualizar o documento do projeto no claude.ai (`claude/ciclo-feedback-08-12.md` ou `claude/ciclo-migracao-supabase.md`).

Mudanças no Supabase (SQL, modelos de e-mail, configuração de login) ficam versionadas em `supabase/` e são aplicadas pelo SQL Editor do projeto.
