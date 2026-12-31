# Blocos, exportação e agendamento

## Catálogo de blocos

| Bloco | Tipo | Saídas | O que faz |
| --- | --- | --- | --- |
| Iniciar manualmente | `trigger.manual` | Seguir | Começa por teste ou execução manual. |
| Receber evento | `trigger.webhook` | Seguir | Começa com um webhook assinado. |
| No horário | `trigger.schedule` | Seguir | Começa conforme a agenda. |
| Condição | `flow.if` | Sim, Não, Erro | Compara um campo. Valores monetários em centavos inteiros. |
| Escolher caso | `flow.switch` | uma por caso, Outra opção, Erro | Valor exato de um campo. |
| Aguardar | `flow.wait` | Seguir | Pausa durável. |
| Selecionar campos | `data.map` | Seguir, Erro | Mantém e renomeia campos. |
| Chamar uma API | `action.http` | Seguir, Erro | Requisição por uma conexão salva. |
| Guardar registro | `action.record` | Seguir, Erro | Salva os dados em uma lista. |

`0`, `false`, `null` e campo ausente são tratados como coisas diferentes. Ciclos, blocos soltos, portas
obrigatórias sem ligação e configuração inválida impedem a publicação; o rascunho continua editável.

## Formato de exportação

JSON com `format: "flowforge"` e `schemaVersion: 1`:

```json
{
  "format": "flowforge",
  "schemaVersion": 1,
  "id": "triagem-pedidos",
  "name": "Triagem de pedidos",
  "summary": "…",
  "category": "Vendas",
  "locale": "pt-BR",
  "nodes": [{ "id": "valor", "type": "flow.if", "label": "Total de R$ 500 ou mais?",
              "position": { "x": 320, "y": 170 },
              "config": { "path": "totalCentavos", "op": "gte", "value": 50000 } }],
  "edges": [{ "id": "evento-out-valor", "source": "evento", "sourcePort": "out",
              "target": "valor", "targetPort": "in" }]
}
```

A exportação leva estrutura e parâmetros públicos. Credenciais, dados de amostra e histórico ficam de
fora. A importação gera identificadores novos e o fluxo chega inativo.

Exemplos completos: [`exemplos/modelos`](../exemplos/modelos) traz oito fluxos e
[`exemplos/cenarios.json`](../exemplos/cenarios.json) traz 18 entradas com o resultado esperado. Por
exemplo, em `triagem-pedidos`, `{"pedidoId":"P-1042","totalCentavos":50000,"canal":"loja"}` com a API
falhando uma vez termina concluída, com um registro em `revisao`.

```bash
pnpm conferir
```

confere os 18 cenários com o motor, sem banco, em uma simulação em memória. O teste de integração roda os
mesmos cenários no executor real.

## Política de agendamento

- Cron de cinco campos, ou escolha simples de frequência, dias e horário, com fuso IANA.
  O editor mostra em linguagem comum as próximas cinco datas, calculadas pelo servidor.
- Horário que não existe (início do horário de verão) é pulado; horário repetido roda uma vez, na primeira.
- **Ocorrência perdida** (serviço parado ou fluxo pausado): `skip` ignora; `run_last` executa só a mais
  recente. Há 60 s de tolerância. Retomar um fluxo pausado não recupera o atraso.
- **Sobreposição** (execução anterior ainda ativa): `skip` pula; `allow` permite.
- Dois agendadores não disparam a mesma ocorrência.
