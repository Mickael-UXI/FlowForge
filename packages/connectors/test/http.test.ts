import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sendHttp } from '../src';

let server: Server;
let base = '';
const seen: { url: string; auth: string | undefined; key: string | undefined }[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    seen.push({
      url: request.url ?? '',
      auth: request.headers.authorization,
      key: request.headers['idempotency-key'] as string | undefined,
    });
    if (request.url === '/ok') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"id":"rev-1"}');
    } else if (request.url === '/drop') {
      request.socket.destroy();
    } else if (request.url === '/slow') {
      setTimeout(() => response.end('late'), 500);
    } else if (request.url === '/big') {
      response.end('x'.repeat(5000));
    } else if (request.url === '/away') {
      response.writeHead(302, { location: 'http://example.invalid/steal' });
      response.end();
    } else {
      response.writeHead(503, { 'retry-after': '2' });
      response.end('indisponível');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`;
});

afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const request = (path: string, extra: Partial<Parameters<typeof sendHttp>[0]> = {}) =>
  sendHttp({ url: new URL(path, base), method: 'GET', headers: {}, timeoutMs: 2000, maxResponseBytes: 1024, ...extra });

describe('http transport', () => {
  it('parses a JSON answer', async () => {
    const result = await request('/ok');
    expect(result).toMatchObject({ transport: 'response', status: 200, body: { id: 'rev-1' } });
  });

  it('reports the status and Retry-After of a refusal', async () => {
    const result = await request('/x');
    expect(result).toMatchObject({ transport: 'response', status: 503, retryAfter: '2' });
  });

  it('marks a connection dropped after the request as a lost response', async () => {
    expect(await request('/drop', { method: 'POST', body: '{}' })).toMatchObject({ transport: 'lost' });
  });

  it('marks a timeout after sending as lost', async () => {
    expect(await request('/slow', { timeoutMs: 100 })).toMatchObject({ transport: 'lost' });
  });

  it('marks a refused connection as not sent', async () => {
    const result = await sendHttp({ url: new URL('http://127.0.0.1:9'), method: 'POST', headers: {}, timeoutMs: 500, maxResponseBytes: 100 });
    expect(result).toMatchObject({ transport: 'not_sent' });
  });

  it('limits the response size', async () => {
    const result = await request('/big');
    expect(result).toMatchObject({ transport: 'response', status: 200, truncated: true });
  });

  it('never follows a redirect to another origin with credentials', async () => {
    const result = await request('/away', { headers: { authorization: 'Bearer segredo' } });
    expect(result).toMatchObject({ transport: 'response', status: 302 });
    expect(seen.filter((entry) => entry.url === '/steal')).toHaveLength(0);
  });
});
