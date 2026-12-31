# Arquitetura e execução

## Componentes

| Pasta | Papel |
| --- | --- |
| `apps/web` | Next.js e React Flow: landing, painel, editor, histórico e administração. |
| `apps/api` | Fastify com contratos Zod e OpenAPI (`/v1/openapi.json`): contas, workspaces, fluxos, execuções e webhooks. |
| `apps/worker` | Consome a fila e coordena o tempo: esperas, agendamentos, reconciliação e retenção. |
| `apps/demo` | API HTTP local e determinística que faz o papel de um sistema externo. |
| `packages/engine` | Documento do fluxo, validação, decisões, agenda, comparação. Não depende de navegador nem de banco. |
| `packages/runtime` | Execução durável sobre PostgreSQL. |
| `packages/connectors` | Chamada HTTP, proteção de destino, cofre de credenciais e assinatura de webhook. |
| `packages/db` | Esquema e migrações (Drizzle). |

O editor grava o mesmo documento que o executor interpreta. O que aparece animado no canvas vem de
eventos gravados pelo executor, não de uma simulação no navegador.

## Como uma execução anda

1. Um teste, um evento assinado ou um horário grava a execução e uma linha na *outbox*, na mesma transação.
2. O PostgreSQL avisa o worker (`LISTEN`/`NOTIFY`) assim que a transação é confirmada, e o despachante
   publica na fila (Redis/BullMQ) apenas identificadores. A varredura a cada 250 ms continua como garantia
   para o caso de um aviso se perder.
3. O worker toma a execução com uma concessão temporária, executa um bloco por vez e grava passo,
   tentativa, efeito e evento.
4. Esperas viram temporizadores no banco. Nenhum processo fica dormindo, então reiniciar o worker não
   perde a espera.
5. Se a fila perder a mensagem ou o worker morrer, a reconciliação recoloca a execução na fila quando a
   concessão expira.

Cada execução guarda uma cópia imutável do desenho usado. Publicar uma versão nova não muda uma
execução em andamento nem o histórico.

## Repetição, idempotência e resultado incerto

- Padrão: até 3 tentativas, espera inicial de 1 s dobrando a cada vez, até 20% de variação aleatória.
  `Retry-After` é respeitado. O bloco aceita no máximo 5 tentativas e a soma das esperas não passa de 5 min.
- 429 e 503 são repetidos. 502, 504 e resposta perdida são repetidos apenas quando repetir é seguro
  (GET, PUT, DELETE, ou destino que aceita chave de idempotência). Outros 4xx não são repetidos.
- Cada efeito tem uma chave estável, igual em todas as tentativas. Destinos com idempotência a recebem em
  `Idempotency-Key`.
- Quando não dá para saber se uma escrita aconteceu e o destino não permite perguntar, a execução fica
  **aguardando confirmação**: uma pessoa confere no destino e informa o resultado. Nada é reenviado sozinho.

"Retomar da falha" reaproveita os efeitos já confirmados. "Executar de novo" começa do início.

## Dados e retenção

- Toda consulta é filtrada pelo workspace, e o papel é conferido no servidor a cada requisição.
- Campos sensíveis (`senha`, `password`, `token`, `authorization`, `secret`, `apikey`, `api_key`,
  `api-key`, `cpf`, `cnpj`, `cartao`, `card`, `cvv`, mais os configurados no workspace) aparecem como
  `[mascarado]` no histórico.
- Retenção padrão de 30 dias (configurável): uma vez por hora o worker apaga entrada, saída e detalhes de
  execuções terminadas há mais tempo. O resumo (estado, tempos, caminho) continua.
  Os **registros** guardados por "Guardar registro" são dados do seu fluxo e não são apagados por essa rotina.

## Limites

100 blocos e 200 ligações por fluxo; webhook de até 64 KB; dados de até 256 KB e 12 níveis; resposta HTTP
de até 256 KB; tempo limite HTTP entre 0,5 e 30 s (padrão 10 s); espera de até 7 dias; execução de até
14 dias; 4 chamadas simultâneas por workspace e 10 por segundo por conexão em cada worker.

Cada worker processa até 5 execuções ao mesmo tempo, no máximo 4 delas do mesmo workspace: uma integração
lenta de uma equipe deixa sempre um lugar livre para as outras.

O editor envia um salvamento por vez, cada um sobre a revisão devolvida pelo anterior, e salva o que estiver
pendente ao sair da tela.
