# Revisão técnica do FlowForge

Revisão de ponta a ponta feita em 31/12/2026 (UTC) sobre a `main`, com Node 22, pnpm 10.28,
PostgreSQL 16, Redis 7 e Chromium (Playwright). Todos os dados são sintéticos; nenhum serviço externo foi
chamado.

## Resumo

- **Riscos P0 e P1 em aberto:** nenhum defeito conhecido. Isso vale para o que foi exercitado aqui; o que
  depende de ambiente externo está em [Não verificado](#não-verificado).
- **Sete ocorrências corrigidas e verificadas**, três delas P1 de perda ou conflito de rascunho no editor.
- **Os 40 critérios** (T01–T24 e R01–R16) estão aprovados no ambiente local.

### O que foi local, simulado ou depende de fora

| Parte | Executado localmente | Simulado | Depende de integração externa |
| --- | --- | --- | --- |
| Editor, publicação e versões | Navegador real contra os serviços locais | — | Outros navegadores, aparelho físico, leitor de tela |
| Execução, repetições e esperas | Worker, PostgreSQL e Redis reais | Relógio de teste; falhas injetadas no transporte | — |
| Integrações HTTP e webhooks | Assinatura, deduplicação, política de saída | API de demonstração no lugar do sistema de terceiros | APIs reais, com seus limites e idempotência |
| Contas e e-mail | Sessão, papéis, recuperação de senha | Caixa de e-mail local | Envio por SMTP |
| Implantação | Build de produção e `pnpm smoke` | — | Hospedagem, TLS, proxy reverso, backup, monitoramento |

## Funcionalidades revisadas

| Funcionalidade | Onde está | Evidência principal |
| --- | --- | --- |
| Editor de blocos arrastáveis | `apps/web/src/editor` | `tests/e2e/editor.spec.ts`, `tests/e2e/mobile.spec.ts` |
| Integração com APIs e webhooks | `packages/connectors`, `packages/runtime` | `connectors/test`, `runtime/test/triggers.int.test.ts` |
| Agendamentos | `packages/engine/src`, `packages/runtime` | `engine/test/schedule.test.ts`, `runtime/test/triggers.int.test.ts` |
| Condições e ramificações | `packages/engine` | `engine/test/conditions.test.ts`, `engine/test/graph.test.ts` |
| Histórico de execuções | `apps/api`, `apps/web/src/ui/RunSteps.tsx` | `apps/api/test/api.int.test.ts` |
| Tratamento automático de erros | `packages/engine` (repetição), `packages/runtime` | `engine/test/retry.test.ts`, `runtime/test/execution.int.test.ts` |
| Biblioteca de automações prontas | `exemplos/`, `apps/api` | `pnpm conferir`, `api.int` (cópia dos oito modelos) |

Nenhuma das sete está ausente.

## Registro de ocorrências

| ID | Prioridade | Sintoma | Evidência inicial | Causa e localização | Correção | Verificação | Situação |
| --- | --- | --- | --- | --- | --- | --- | --- |
| FF-001 | P2 | Cada execução esperava cerca de 0,2 s antes de começar (gargalo medido) | B04: mediana de fila de 205 a 218 ms | O despacho da caixa de saída só rodava a cada 250 ms (`apps/worker/src/main.ts`) | Gatilho `outbox_entry_wakeup` avisa o worker por `LISTEN/NOTIFY`; o ciclo de 250 ms continua como garantia | `runtime/test/wakeup.int.test.ts`, `coalesce.test.ts`, B04 | Corrigido e verificado |
| FF-002 | P2 | Digitar no editor de um fluxo de 100 blocos travava | B02: 120 ms por tecla e 150 mil nós de DOM | A lista de passos era montada mesmo escondida (`Editor.tsx`) | A lista só é montada quando está na tela | `tests/e2e/step-list.spec.ts`, B01, B02 | Corrigido e verificado |
| FF-003 | P2 | Integrações lentas de um workspace ocupavam todo o worker | R15: tarefa curta de outra equipe esperou 1047 ms | Sem limite por workspace (`packages/runtime/src/queue.ts`) | Cada workspace usa no máximo 4 das 5 posições; o excedente sai da fila e volta quando uma posição livra | `runtime/test/fairness.int.test.ts`, B05 | Corrigido e verificado |
| FF-004 | P1 | Falso aviso "alterado em outro lugar" com uma única aba | Pedidos de salvar repetidos durante um salvamento lento | Envios simultâneos partiam da mesma revisão (`useDraft.ts`) | Um salvamento espera o anterior | `e2e/editor`: "several requests to save during a slow one never conflict with each other" | Corrigido e verificado |
| FF-005 | P1 | Alteração perdida ao sair do editor por um link antes do salvamento automático | Reproduzido no navegador | O temporizador de 1,2 s era descartado ao desmontar (`useDraft.ts`) | O editor salva ao sair | `e2e/editor`: "leaving the editor right after a change still saves it" | Corrigido e verificado |
| FF-006 | P1 | Alteração perdida ao trocar de workspace logo depois de editar | O envio saía com o cabeçalho do novo workspace | O workspace era lido na hora do envio (`lib/api.ts`, `useDraft.ts`) | O rascunho guarda o workspace em que foi aberto | `e2e/editor`: "switching workspace right after a change saves it in the workspace it belongs to" | Corrigido e verificado |
| FF-007 | P3 | Histórico do editor mostrava execução sem dados e sem explicação | Execução com dados removidos pela retenção | O aviso só existia na página da execução | Mesmo aviso no painel do editor (`RetentionNotice`) | `e2e/editor`: "the editor history says when the data of a run was removed by retention" | Corrigido e verificado |

Cada correção teve o teste visto falhando antes e passando depois.

### Hipóteses e observações

- **Retomada de esperas (B08), em aberto:** com o worker novo, o atraso depois do vencimento subiu cerca de
  20 ms na mediana e 100 ms no p95. Medido com os dois workers alternados nas mesmas condições. O limite por
  workspace foi descartado como causa (desligado, o atraso não muda). A explicação provável, ainda não
  isolada: antes, as execuções começavam alinhadas ao ciclo de 250 ms que acorda os temporizadores; agora
  começam assim que são aceitas, e o vencimento cai em qualquer ponto do ciclo. O pior caso continua sendo
  um ciclo, e a execução inteira termina cerca de 110 ms antes. Melhoria possível: acordar o worker no
  vencimento do próximo temporizador.

- **Dependência de desenvolvimento com aviso:** `pnpm audit` aponta uma falha moderada no `esbuild` antigo
  trazido por `drizzle-kit` (GHSA-67mh-4wv8-2f99). Ela atinge o servidor de desenvolvimento do `esbuild`,
  que este projeto não inicia. Situação: em aberto, à espera de atualização do `drizzle-kit`.
- **Actions do CI** fixadas pela tag principal (`v4`), não pelo hash do commit. Endurecimento opcional.

Não foram encontrados requisitos ausentes.

## Controles de segurança conferidos

| Controle | Resultado | Evidência |
| --- | --- | --- |
| Sessões | Sair encerra também o fluxo de eventos aberto; recuperação de senha vale uma vez e derruba as sessões | `api.int` |
| Permissões por workspace | Outra equipe recebe 404 em execução, exportação, versões, eventos, stream, comparação e cancelamento, e 403 ao forjar o cabeçalho | `api.int`: "shows nothing of one team to the other, and no secret to anyone" |
| Segredos | Um marcador falso não aparece em nenhuma saída pública | Mesmo teste |
| Webhooks | Assinatura, janela de tempo, deduplicação por workspace e limite de corpo (413) | `runtime/test/triggers`, `criteria`, `api.int` |
| Saída HTTP | Endereços privados e reservados bloqueados, inclusive por troca de DNS; sem redirecionar credenciais | `connectors/test/egress`, `http` |
| Login | Limite de tentativas mesmo com endereço forjado | `auth-limits.int` |
| CI | Permissão somente de leitura e credenciais não persistidas | `.github/workflows/ci.yml` |

Nenhum segredo real foi encontrado no repositório.

## Matriz de execução

"Antes" é o estado antes desta revisão; "sem teste" significa que o comportamento já estava certo e o teste
passou ao ser escrito. Comandos: `pnpm test` (unidade), `pnpm test:integration` (PostgreSQL e Redis),
`pnpm test:e2e` (navegador), `pnpm conferir`, `pnpm demo`.

| ID | Teste correspondente | Ambiente e camada | Antes | Depois | Comando e evidência |
| --- | --- | --- | --- | --- | --- |
| T01 | `api.int`: creates a private workspace with the demo connection | API | aprovado | aprovado | `test:integration` |
| T02 | `e2e/editor`: dragging, connecting, moving, undo, redo and reopening | Navegador | aprovado | aprovado | `test:e2e` |
| T03 | `engine/graph`; `triggers.int`; `e2e/editor`: a publishing problem leads to the exact block | Motor, API, navegador | aprovado | aprovado | os três |
| T04 | `api.int`: copies templates and exports without private data; `engine/portability` | API, motor | aprovado | aprovado | `test`, `test:integration` |
| T05 | `execution.int`: records a normal order without calling the API | Worker | aprovado | aprovado | `test:integration`, `demo` |
| T06 | `execution.int`: waits one second after a 503 and records one review | Worker | aprovado | aprovado | `test:integration`, `demo` |
| T07 | `execution.int`: três 503 e um 422 | Worker | aprovado | aprovado | `test:integration`, `demo` |
| T08 | `triggers.int`: webhook delivery; `api.int` | Worker, API | aprovado | aprovado | `test:integration` |
| T09 | `triggers.int`: keeps the old version for a run in flight; `api.int`: compares two runs | Worker, API | aprovado | aprovado | `test:integration` |
| T10 | `execution.int`: preserves zero, false and null; `engine/conditions` | Motor, worker | aprovado | aprovado | `test`, `test:integration` |
| T11 | Cenários de `origem-contatos` no executor real | Worker | aprovado | aprovado | `conferir`, `test:integration` |
| T12 | `triggers.int`: fires one occurrence once, even with two schedulers | Worker | aprovado | aprovado | `test:integration` |
| T13 | `triggers.int`: does not catch up after a pause; `engine/schedule` | Motor, worker | aprovado | aprovado | `test`, `test:integration` |
| T14 | `execution.int`: survives a restart during a durable wait | Worker | aprovado | aprovado | `test:integration` |
| T15 | `execution.int`: does not start the next call after a cancel | Worker | aprovado | aprovado | `test:integration` |
| T16 | `execution.int`: reuses the committed effect; waits for a person | Worker | aprovado | aprovado | `test:integration` |
| T17 | `api.int`: streams ordered events and resumes from a cursor | API | aprovado | aprovado | `test:integration` |
| T18 | `api.int`: keeps data inside its workspace; `e2e/layout`: switching workspace | API, navegador | aprovado (com FF-006 sem cobertura) | aprovado | `test:integration`, `test:e2e` |
| T19 | `api.int`: never returns a stored secret; `execution.int` | API, worker | aprovado | aprovado | `test:integration` |
| T20 | `api.int`: reports a conflict; `e2e/editor`: a second tab cannot silently overwrite | API, navegador | aprovado (com FF-004 sem cobertura) | aprovado | `test:integration`, `test:e2e` |
| T21 | `execution.int`: template kit on the real executor (18 entradas) | Worker | aprovado | aprovado | `conferir`, `test:integration` |
| T22 | `execution.int`: keeps the persisted intent while the queue is down | Worker | aprovado | aprovado | `test:integration` |
| T23 | `e2e/mobile`: a small screen and only the keyboard are enough | Navegador, 360 px | aprovado | aprovado | `test:e2e` |
| T24 | Sequência do CI em clone novo | Ambiente limpo | aprovado | aprovado | instalação, build, `smoke`, navegador e `demo` |
| R01 | `e2e/editor`: a double click while the answer is slow starts one run | Navegador | aprovado (sem teste) | aprovado | `test:e2e` |
| R02 | `e2e/editor`: a block dragged after zooming and panning | Navegador | aprovado (sem teste) | aprovado | `test:e2e` |
| R03 | `engine/editing`: copies a condition and both of its targets | Motor | aprovado (sem teste) | aprovado | `test` |
| R04 | `triggers.int`: keeps the old version for a run in flight | Worker | aprovado | aprovado | `test:integration` |
| R05 | `engine/conditions`: matches 0, false and empty text as values | Motor | aprovado (sem teste) | aprovado | `test` |
| R06 | `triggers.int`: creates one run per event (mesmo ID, corpo diferente: 409) | Worker | aprovado | aprovado | `test:integration` |
| R07 | `criteria.int`: counts the same external event once in each workspace | Worker | aprovado (sem teste) | aprovado | `test:integration` |
| R08 | `execution.int`: waits for a person when the provider cannot confirm | Worker | aprovado | aprovado | `test:integration` |
| R09 | `criteria.int`: ends as failed with the first cause and the second error | Worker | aprovado (sem teste) | aprovado | `test:integration` |
| R10 | `criteria.int`: cannot overwrite what the new owner did | Worker | aprovado (sem teste) | aprovado | `test:integration` |
| R11 | `criteria.int`: drops the occurrence already planned | Worker | aprovado (sem teste) | aprovado | `test:integration` |
| R12 | `api.int`: resumes without a gap after payloads were removed | API | aprovado (sem teste) | aprovado ¹ | `test:integration` |
| R13 | `api.int`: neither skips nor repeats runs, records or audit entries | API | aprovado (sem teste) | aprovado | `test:integration` |
| R14 | `scripts/bench/web.mjs` B07: 20 aberturas e fechamentos | Navegador, medição | aprovado (medição) | aprovado | DOM e ouvintes estáveis, zero conexões abertas |
| R15 | `fairness.int`: runs a short task while another waits on slow calls | Worker | **reprovado** | aprovado | `test:integration` |
| R16 | `upgrade.int`: leaves existing versions, runs and records as they were | Banco, worker | aprovado (sem teste) | aprovado | `test:integration` |

¹ A retenção apaga só os dados das execuções, nunca os eventos. Por isso o cursor não sai da janela e não
há lacuna de sequência; a resposta marca quais dados foram removidos.

**Total:** 40 aprovados, nenhum reprovado, bloqueado, não executado ou não aplicável. Soma: 40.

### Contagem das suítes

| Suíte | Antes | Depois |
| --- | --- | --- |
| Unidade | 168 | 172 aprovados |
| Integração | 56 | 73 aprovados |
| Navegador | 14 | 21 aprovados |
| Cenários do kit | 18 de 18 | 18 de 18 |

Execução final em um clone novo, sem `.env` e com banco vazio.

## Desempenho

Mesmos scripts antes e depois, build de produção, banco `flowforge_bench` novo. "Variação" positiva é
melhora. Diferenças dentro da oscilação entre rodadas são marcadas como inconclusivas.

| ID | Condições e amostra | Métrica e unidade | Antes | Depois | Variação | Erros e ressalvas |
| --- | --- | --- | --- | --- | --- | --- |
| B01 | Editor, 5 reaberturas | Reabrir 20 / 100 / 100 ramificado, mediana (ms) | 234 / 770 / 752 | 186 / 242 / 280 | +21% / +69% / +63% | A primeira abertura é uma amostra só; 250 blocos são recusados (400) antes e depois |
| B01 | Idem | Nós de DOM | 4501 / 68496 / 150219 | 1125 / 3600 / 3992 | +75% / +95% / +97% | Efeito de FF-002 |
| B01 | Idem | Memória JS (MB) | 7,4 / 14,3 / 19,2 | 6,6 / 9,2 / 9,4 | +11% / +36% / +51% | |
| B02 | Fluxo ramificado de 100, 25 teclas | Tempo por tecla, mediana e p95 (ms) | 119,6 e 142,8 | 10,2 e 22,0 | +91% | Um salvamento por rajada, antes e depois |
| B02 | Idem, 123 quadros | Arraste por quadro, mediana (ms) | 4,2 | 4,6 | inconclusivo | Um bloco redesenhado por arraste |
| B02 | Idem, 1 desfazer | Desfazer (ms) | 351 | 62 | +82% | Amostra única |
| B03 | 5 rodadas de 200 | Validar e compilar 20 / 100 / ramificado (ms) | 0,10 / 0,40 / 0,40 | 0,09 / 0,38 / 0,40 | inconclusivo | Código não mudou; leituras de ligações iguais (57 / 297 / 297) |
| B04 | 3 rodadas de 100 webhooks | Aceite durável, mediana (ms) | 15,3 / 11,5 / 10,4 | 12,5 / 11,7 / 9,9 | inconclusivo | 0 erros |
| B04 | Idem | Espera na fila, mediana (ms) | 205 / 213 / 218 | 8 / 7 / 6 | +97% | Efeito de FF-001 |
| B04 | Idem | Até o primeiro efeito, mediana (ms) | 232 / 233 / 234 | 29 / 26 / 21 | +89% | Reentrega: mesma execução, um registro |
| B05 | Rajada de 40 por workspace; worker antigo e novo alternados, 3 pares de 3 rodadas | Concluídas por segundo | 77 (66 a 85) | 87 (84 a 93) | inconclusivo | 0 erros; a máquina oscila entre execuções |
| B05 | Idem | Fila da 1ª equipe, mediana (ms) | 359 (310 a 432) | 499 (486 a 513) | −39% | **Piora esperada** com o limite de FF-003 |
| B05 | Idem | Fila da 2ª equipe, mediana (ms) | 610 (517 a 676) | 280 (218 a 283) | +54% | A segunda equipe deixa de esperar atrás da primeira |
| B06 | 3 rodadas de 100 pedidos | Primeira página com 1 mil e 10 mil execuções, mediana (ms) | 7,1 e 5,8 | 6,1 e 5,3 | inconclusivo | Código não mudou; paginação completa e sem repetição; 20 340 bytes |
| B07 | 5 cliques | Do clique à conclusão na tela, mediana (ms) | 845 | 865 | inconclusivo | Distribuição com dois patamares (≈60 e ≈870 ms) nas duas medições |
| B07 | 20 aberturas e fechamentos | Memória, DOM, ouvintes | 9,4→9,9 MB; 5442→5442; 660→660 | 9,0→9,5 MB; 2070→2070; 581→581 | estável | Zero conexões abertas ao sair |
| B08 | 40 esperas de 2 s; worker antigo e novo alternados, 3 pares | Atraso depois do vencimento, mediana (ms) | 147 (147 a 150) | 167 (166 a 177) | −14% | Nenhuma espera encurtada; efeito colateral de FF-001 |
| B08 | Idem | Atraso depois do vencimento, p95 (ms) | 187 (166 a 251) | 286 (285 a 291) | −53% | Continua dentro de um ciclo de 250 ms mais o processamento |
| B08 | Idem | Da fila ao efeito, descontada a espera, mediana (ms) | 316 (294 a 334) | 205 (198 a 213) | +35% | O fluxo com espera termina antes |

As medições do navegador (B01, B02, B07) valem para a interface que está na `main`. Depois de uma troca de
desenho, precisam ser repetidas.

Para reproduzir, com os serviços compilados no ar e `DATABASE_URL` apontando para um banco terminado em
`_bench` (os scripts recusam qualquer outro):

```bash
node scripts/bench/api.mjs b04 b05 b06 b08
node scripts/bench/web.mjs
pnpm exec tsx scripts/bench/engine.mjs
```

## Implantar e voltar atrás

A única mudança de esquema é a migração `0001_outbox_wakeup`, que só acrescenta uma função e um gatilho.
Nenhuma tabela ou coluna muda.

**Implantar:** `pnpm db:migrate`, `pnpm build` e reiniciar API e worker. Conferir:

```sql
select tgname from pg_trigger where tgname = 'outbox_entry_wakeup';
```

Depois, uma execução manual deve sair da fila em poucos milissegundos (campo "Espera na fila").

**Voltar atrás:** publicar a versão anterior basta. O gatilho continua emitindo um aviso que ninguém
escuta, o que não afeta os dados. Se quiser removê-lo:

```sql
DROP TRIGGER outbox_entry_wakeup ON outbox_entry;
DROP FUNCTION flowforge_notify_outbox();
```

Removido à mão, ele não volta com `pnpm db:migrate`, porque a migração fica registrada como aplicada.

Trabalhos que já estavam na fila do Redis quando o worker novo sobe não trazem o identificador do
workspace; até serem consumidos, dividem um mesmo limite.

## Não verificado

- APIs externas reais: limites, idempotência e tempos de resposta de terceiros.
- Envio de e-mail por SMTP.
- Implantação em servidor: hospedagem, TLS, proxy reverso, backup, restauração e monitoramento.
- Navegadores além do Chromium, leitores de tela e aparelho físico.
- Carga sustentada: as medições são rajadas curtas em uma única máquina.
