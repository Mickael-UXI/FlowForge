import { fileURLToPath } from 'node:url';
import { createDemoServer, loadKitScripts } from './server';

if (process.env.NODE_ENV === 'production' || process.env.FLOWFORGE_DEMO !== '1') {
  console.log('Serviço de demonstração desligado (só roda com FLOWFORGE_DEMO=1 fora de produção).');
  process.exit(0);
}

const port = Number(process.env.DEMO_PORT || 4100);
const host = process.env.DEMO_HOST || '127.0.0.1';
const kit = process.env.DEMO_SCENARIOS || fileURLToPath(new URL('../../../exemplos/cenarios.json', import.meta.url));
const { server } = createDemoServer(loadKitScripts(kit));
server.listen(port, host, () => console.log(`API de demonstração em http://${host}:${port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    server.closeAllConnections();
    server.close(() => process.exit(0));
  });
}
