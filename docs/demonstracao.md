# Roteiro de 3 minutos

Antes: `pnpm setup:local` e `pnpm dev`. Em http://localhost:3000/login, clique em **Preencher a conta de
demonstração local** e depois em **Entrar**.

**1. Do modelo ao teste (1 min).** Biblioteca → *Triagem de pedidos* → **Usar modelo**. A cópia chega
inativa. Mostre o canvas: evento, condição "R$ 500 ou mais?", revisão e três destinos.

**2. A decisão (1 min).** **Testar** com o comportamento "503 na primeira chamada, depois responde" →
**Executar teste**. No histórico: a condição sai por **Sim**, a primeira tentativa recebe 503, há uma
espera de 1 s, a segunda responde e o registro vai para `revisao`, uma vez só.

**3. Publicar e comparar (1 min).** **Publicar** → v1. **Mais → Emitir evento de teste** e envie; depois
"Reenviar o mesmo evento" mostra que nada é duplicado. Altere o total para 49999 e envie: o pedido segue
como normal. Em **Execuções → Comparar**, escolha as duas: o FlowForge aponta a condição como primeira
diferença e mostra o valor e a regra de cada lado.

Sem usar o navegador, `pnpm demo` faz o mesmo caminho pela API e termina com erro se algum resultado
divergir.
