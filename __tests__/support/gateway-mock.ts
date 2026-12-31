/**
 * Mock do gateway v1 (node:http) para os testes de pareamento.
 * Mesmo padrão do api-client.test.ts: rotas chaveadas por "METODO /caminho"
 * sem o prefixo /api/v1 (o baseUrl do cliente o traz); adaptador
 * fetch→node:http com abort/timeout para injeção no cliente.
 */
import { createServer, request as httpRequest } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import type { FetchLike } from '../../src/api';

export interface RecordedRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
}

export interface MockRouteResponse {
  status?: number;
  body?: unknown;
  delayMs?: number;
  hang?: boolean;
}

export type MockRoute = MockRouteResponse | ((req: RecordedRequest) => MockRouteResponse);

export interface MockGateway {
  baseUrl: string;
  port: number;
  requests: RecordedRequest[];
  close(): Promise<void>;
}

export async function startMockGateway(routes: Record<string, MockRoute>): Promise<MockGateway> {
  const requests: RecordedRequest[] = [];
  const server = createServer((req, res) => {
    req.setEncoding('utf8');
    req.on('data', () => {});
    req.on('end', () => {
      const recorded: RecordedRequest = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
      };
      requests.push(recorded);
      const rawPath = new URL(recorded.url, 'http://mock').pathname;
      // O mock é a raiz da API: o prefixo /api/v1 do baseUrl não entra na chave.
      const pathname = rawPath.startsWith('/api/v1')
        ? rawPath.slice('/api/v1'.length) || '/'
        : rawPath;
      const route = routes[`${recorded.method} ${pathname}`];
      const response = typeof route === 'function' ? route(recorded) : route;
      if (!response) {
        res.statusCode = 500;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ error: { code: 'internal', message: 'rota inexistente' } }));
        return;
      }
      if (response.hang) return; // nunca responde — força o timeout do cliente
      const send = () => {
        res.statusCode = response.status ?? 200;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(response.body ?? {}));
      };
      if (response.delayMs !== undefined) setTimeout(send, response.delayMs);
      else send();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}/api/v1`,
    port,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

function abortError(): Error {
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

/** Adaptador fetch→node:http para o mock server (transporte injetável). */
export function nodeFetchAdapter(): FetchLike {
  return (url, init) =>
    new Promise((resolve, reject) => {
      const req = httpRequest(url, { method: init?.method ?? 'GET', headers: init?.headers }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          const status = res.statusCode ?? 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            json: () =>
              body === '' ? Promise.reject(new Error('corpo vazio')) : Promise.resolve(JSON.parse(body)),
          });
        });
      });
      req.on('error', reject);
      const signal = init?.signal;
      if (signal) {
        if (signal.aborted) {
          req.destroy();
          reject(abortError());
        } else {
          signal.addEventListener(
            'abort',
            () => {
              req.destroy();
              reject(abortError());
            },
            { once: true },
          );
        }
      }
      if (init?.body !== undefined) req.write(init.body);
      req.end();
    });
}

/** Body canônico de GET /info para os testes. */
export const INFO_BODY = {
  version: '0.2.0',
  gateway: { port: 8787, profile: 'mobile' },
  capabilities: {
    profiles: ['desktop', 'mobile', 'tv'],
    sync: true,
    favorite: true,
    history: true,
    stream: true,
  },
} as const;