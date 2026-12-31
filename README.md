![FlowForge](marca/flowforge-github.png)

# FlowForge

⚡ FlowForge — Plataforma de automação visual com editor de blocos arrastáveis, integração com APIs e webhooks, agendamentos, condições e ramificações, histórico de execuções, tratamento automático de erros e biblioteca de automações prontas.

**Arraste. Conecte. Automatize.** Editor visual de automações: receba eventos, tome decisões, chame APIs,
agende execuções e acompanhe o que aconteceu em cada passo.

![Editor do FlowForge acompanhando uma execução](docs/imagens/editor.png)

## O que dá para fazer

- Montar fluxos arrastando blocos, ou só pelo teclado e pelo toque, a partir de 360 px de largura.
- Testar o rascunho, publicar versões imutáveis, restaurar uma versão anterior.
- Disparar por evento assinado, por horário com fuso ou manualmente.
- Ver entrada, saída, caminho, tentativas e tempos de cada execução e comparar duas delas.
- Tratar falhas temporárias sem repetir efeitos; quando o resultado é incerto, pedir confirmação.
- Começar por oito modelos, exportar e importar fluxos em JSON.
- Trabalhar em equipe com papéis e conexões com credenciais cifradas.

## Local, demonstração e integrações externas

| | Situação |
| --- | --- |
| Editor, execução durável, agenda, histórico, contas e equipe | Funcionam no ambiente local. |
| API chamada pelos modelos, emissor de eventos, conta pronta | **Demonstração local**, com dados sintéticos (`FLOWFORGE_DEMO=1`). |
| Chamadas HTTPS para APIs de terceiros | Cliente e proteções implementados; configure uma conexão. Não foi verificado contra um serviço externo real. |
| E-mail de convite e recuperação | Pendente de configuração (`SMTP_URL`). Sem ela, as mensagens ficam na caixa local. |

## Começar

Requisitos: Node.js 22.12 ou mais novo, pnpm 10, PostgreSQL 16 e Redis 7. Com Docker:

```bash
docker compose -f infra/docker-compose.yml up -d
```

Depois:

```bash
pnpm install --frozen-lockfile
pnpm setup:local     # cria o .env com segredos novos (nunca sobrescreve), migra e popula o banco
pnpm dev             # web em http://localhost:3000, API em :4000, worker e demonstração
```

Em outro terminal, com o ambiente no ar:

```bash
pnpm demo
```

O comando publica o modelo "Triagem de pedidos", envia eventos assinados, espera cada execução e confere os
efeitos; qualquer divergência encerra com erro. No fim ele mostra os endereços para abrir.

## Primeira automação

1. Em http://localhost:3000/login, clique em **Preencher a conta de demonstração local** e depois em **Entrar**.
2. **Biblioteca → Triagem de pedidos → Usar modelo**.
3. **Testar → Executar teste** com `{"pedidoId":"P-1042","totalCentavos":50000,"canal":"loja"}`. A API de
   demonstração responde 503, o FlowForge tenta de novo e grava um único registro em `revisao`.
4. **Publicar** e use **Mais → Emitir evento de teste**.

O roteiro de apresentação está em [docs/demonstracao.md](docs/demonstracao.md).

| Detalhe de uma execução | Comparação |
| --- | --- |
| ![Detalhe de uma execução](docs/imagens/execucao.png) | ![Comparação entre duas execuções](docs/imagens/comparacao.png) |

## Arquitetura

```
navegador ── apps/web (Next.js) ──> apps/api (Fastify) ──> PostgreSQL
                                          │                    ▲
                                          └─> Redis ──> apps/worker ──> API externa
```

PostgreSQL guarda versões, execuções, efeitos e eventos; o Redis leva só identificadores. Detalhes em
[docs/arquitetura.md](docs/arquitetura.md), [docs/integracoes.md](docs/integracoes.md) e
[docs/fluxos.md](docs/fluxos.md).

## Verificar

```bash
pnpm lint && pnpm typecheck
pnpm test               # unidade
pnpm conferir           # 18 cenários dos modelos
pnpm test:integration   # precisa de PostgreSQL (banco flowforge_test)
pnpm test:e2e           # navegador; usa o ambiente de `pnpm dev`
pnpm build && pnpm start
pnpm smoke              # com os serviços no ar: site, API e uma execução pelo worker
```

A situação de cada critério de aceitação está em [docs/PROGRESSO.md](docs/PROGRESSO.md). A revisão técnica,
com os defeitos encontrados, as medições de desempenho e como desfazer uma implantação, está em
[docs/REVISAO-FLOWFORGE.md](docs/REVISAO-FLOWFORGE.md).

## Limites conhecidos

- Não há implantação pronta: hospedagem, TLS, proxy reverso, backup e monitoramento ficam por sua conta.
- Atrás do proxy da aplicação web o limite de tentativas de login é compartilhado; veja
  [docs/integracoes.md](docs/integracoes.md#contas-e-permissões).
- A consulta de um efeito já aplicado existe só para a API de demonstração. Em APIs externas sem chave de
  idempotência, uma resposta perdida em uma escrita pede confirmação de uma pessoa.
- Os limites de tamanho, tempo e concorrência estão em [docs/arquitetura.md](docs/arquitetura.md#limites).
- Sem cobrança, marketplace de terceiros, execução de código arbitrário, colaboração com cursores ou IA.
