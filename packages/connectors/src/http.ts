import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LookupFunction } from 'node:net';

export interface HttpInput {
  url: URL;
  method: string;
  headers: Record<string, string>;
  body?: string;
  timeoutMs: number;
  maxResponseBytes: number;
  lookup?: LookupFunction;
  signal?: AbortSignal;
}

export type HttpResult =
  | {
      transport: 'response';
      status: number;
      body: unknown;
      retryAfter: string | undefined;
      truncated: boolean;
      durationMs: number;
    }
  | { transport: 'not_sent' | 'lost'; message: string; durationMs: number };

function parseBody(text: string, contentType: string): unknown {
  if (!text) return null;
  if (contentType.includes('json') || /^\s*[[{]/.test(text)) {
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  }
  return text;
}

/**
 * One HTTP exchange, without redirects or connection reuse, so it is always
 * clear whether the request could have reached the other side.
 */
export function sendHttp(input: HttpInput): Promise<HttpResult> {
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  return new Promise((resolve) => {
    let connected = false;
    let settled = false;
    const secure = input.url.protocol === 'https:';
    const finish = (result: HttpResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const failed = (message: string) => finish({ transport: connected ? 'lost' : 'not_sent', message, durationMs: elapsed() });

    const call = (secure ? httpsRequest : httpRequest)(input.url, {
      method: input.method,
      headers: {
        ...input.headers,
        ...(input.body === undefined ? {} : { 'content-length': String(Buffer.byteLength(input.body)) }),
      },
      agent: false,
      ...(input.lookup ? { lookup: input.lookup } : {}),
      ...(input.signal ? { signal: input.signal } : {}),
    });
    const timer = setTimeout(() => {
      failed(`Sem resposta em ${input.timeoutMs} ms.`);
      call.destroy();
    }, input.timeoutMs);

    call.on('socket', (socket) => {
      socket.once(secure ? 'secureConnect' : 'connect', () => {
        connected = true;
      });
    });
    call.on('error', (error: Error) => failed(error.message));
    call.on('response', (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      let truncated = false;
      const complete = () => {
        const text = Buffer.concat(chunks).toString('utf8');
        const retryAfter = response.headers['retry-after'];
        finish({
          transport: 'response',
          status: response.statusCode ?? 0,
          body: truncated ? null : parseBody(text, response.headers['content-type'] ?? ''),
          retryAfter: typeof retryAfter === 'string' ? retryAfter : undefined,
          truncated,
          durationMs: elapsed(),
        });
      };
      response.on('data', (chunk: Buffer) => {
        size += chunk.length;
        if (size > input.maxResponseBytes) {
          truncated = true;
          complete();
          call.destroy();
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', complete);
      response.on('error', (error: Error) => failed(error.message));
      response.on('aborted', () => failed('A resposta foi interrompida.'));
    });
    call.end(input.body);
  });
}
