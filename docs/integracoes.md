# Contas, conexões e webhooks

## Contas e permissões

Login por e-mail e senha (mínimo de 10 caracteres), sessão em cookie de 7 dias. Recuperação de senha com
link de 1 hora, que encerra as sessões abertas. Convites valem 7 dias e só para o e-mail convidado.

| Papel | Pode |
| --- | --- |
| Proprietário | Tudo, inclusive equipe, conexões e workspace. |
| Editor | Ver, editar e testar. Com a permissão de publicar, também pausa e controla execuções publicadas. |
| Operador | Ver e operar (pausar, retomar, cancelar, resolver incertezas). |
| Leitor | Ver. |

Publicar e usar credenciais armazenadas são permissões concedidas à parte; leitor nunca as recebe.

Há limite de tentativas de login. A API conta pelo endereço que ela própria enxerga. Atrás do proxy da
aplicação web todos os visitantes compartilham esse endereço: em um ambiente publicado, coloque um proxy
reverso que grave o IP real em `X-Forwarded-For` e informe o endereço confiável em
`FLOWFORGE_TRUSTED_PROXIES`.

### E-mail

Com `SMTP_URL` definido, convites e recuperação saem por SMTP. Sem ele, ficam em **Caixa local**
(`/app/mailbox`, só no modo de demonstração) e nada é enviado.

## Conexões

Em **Conexões**, cadastre nome, chave (usada pelo bloco "Chamar uma API"), endereço base HTTPS e a
autenticação: nenhuma, cabeçalho ou Bearer. O segredo é cifrado com AES-256-GCM usando
`FLOWFORGE_SECRET_KEY`, que fica fora do banco. Depois de salvo ele não é mostrado de novo; é possível
trocar ou revogar. A pré-visualização da requisição mascara a credencial.

Proteções de destino: só HTTPS; endereços privados, de loopback e de metadados são recusados também na
resolução de nomes; sem redirecionamentos; o bloco informa apenas um caminho relativo à conexão.
`FLOWFORGE_EGRESS_ALLOWLIST` restringe os hosts permitidos.

A conexão **Demonstração local** (`https://demo.local`) aponta para o serviço de `apps/demo` e só
funciona com `FLOWFORGE_DEMO=1`, fora de produção.

## Webhooks

Publicar um fluxo com "Receber evento" cria o endereço `/v1/hooks/<id>` e um segredo mostrado uma única
vez. Envie o corpo JSON (até 64 KB) com:

| Cabeçalho | Conteúdo |
| --- | --- |
| `x-flowforge-event-id` | Identificador único do evento no seu sistema. |
| `x-flowforge-timestamp` | Horário Unix em segundos; aceita-se até 5 min de diferença. |
| `x-flowforge-signature` | `v1=` + HMAC-SHA256 em hexadecimal de `timestamp.eventId.corpo`, com o segredo. |

```js
import { createHmac } from 'node:crypto';
const assinatura = 'v1=' + createHmac('sha256', segredo).update(`${timestamp}.${eventId}.${corpo}`).digest('hex');
```

Reenviar o mesmo `event-id` devolve a execução original, sem criar outra.

### Emissor de teste

```bash
pnpm emit <endereço-do-webhook> <segredo> [corpo.json] [id-do-evento]
```

No modo de demonstração, o editor também tem **Mais → Emitir evento de teste**, que assina no servidor.
