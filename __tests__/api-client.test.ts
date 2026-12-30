/**
 * Testes unitários do cliente HTTP v1 contra um mock server node:http.
 * Cobre: auth Bearer (só no header), perfil mobile default, serialização
 * de query, bodies, mapeamento de erros do contrato (400/401/404/429/500),
 * timeout, host morto e a regra "token nunca em query".
 */
import { createServer, request as httpRequest, type Server } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';

import { ApiError, M3uDeckApiClient, createApiClient } from '../src/api';
import type { FetchLike } from '../src/api';

const TOKEN = 'a'.repeat(64);

interface RecordedRequest {
  method: string;
  url: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

interface MockResponse {
  status?: number;
  body?: unknown;
  raw?: string;
  delayMs?: number;
  hang?: boolean;
}

type Route = MockResponse | ((req: RecordedRequest) => MockResponse);

interface MockServer {
  server: Server;
  requests: RecordedRequest[];
  baseUrl: string;
  close(): Promise<void>;
}

async function startMockServer(routes: Record<string, Route>): Promise<MockServer> {
  const requests: RecordedRequest[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const recorded: RecordedRequest = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body,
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
        res.end(response.raw !== undefined ? response.raw : JSON.stringify(response.body ?? {}));
      };
      if (response.delayMs !== undefined) setTimeout(send, response.delayMs);
      else send();
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return {
    server,
    requests,
    baseUrl: `http://127.0.0.1:${port}/api/v1`,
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
function nodeFetchAdapter(): FetchLike {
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

function makeClient(baseUrl: string, overrides?: { timeoutMs?: number }): M3uDeckApiClient {
  return createApiClient({ baseUrl, token: TOKEN, timeoutMs: 2000, fetchImpl: nodeFetchAdapter(), ...overrides });
}

describe('M3uDeckApiClient — transporte e auth', () => {
  let mock: MockServer;

  afterEach(async () => {
    await mock.close();
  });

  it('GET /health é público, sem auth e sem query', async () => {
    mock = await startMockServer({ 'GET /health': { body: { status: 'ok' } } });
    const client = makeClient(mock.baseUrl);
    await expect(client.getHealth()).resolves.toEqual({ status: 'ok' });
    const [req] = mock.requests;
    expect(req.url).toBe('/api/v1/health');
    expect(req.headers.authorization).toBeUndefined();
  });

  it('envia Authorization Bearer no header nas rotas autenticadas', async () => {
    mock = await startMockServer({ 'GET /info': { body: { version: '0.2.0', gateway: { port: 8787, profile: 'mobile' }, capabilities: { profiles: ['desktop', 'mobile', 'tv'], sync: true, favorite: true, history: true, stream: true } } } });
    const client = makeClient(mock.baseUrl);
    await client.getInfo();
    expect(mock.requests[0].headers.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it('setToken rotaciona o token usado nas requisições seguintes', async () => {
    mock = await startMockServer({ 'GET /health': { body: { status: 'ok' } }, 'GET /info': { body: { version: '1', gateway: { port: 1, profile: 'mobile' }, capabilities: { profiles: [], sync: false, favorite: false, history: false, stream: false } } } });
    const client = makeClient(mock.baseUrl);
    client.setToken('b'.repeat(64));
    await client.getInfo();
    expect(mock.requests[0].headers.authorization).toBe(`Bearer ${'b'.repeat(64)}`);
    expect(() => client.setToken('')).toThrow(ApiError);
  });

  it('construtor rejeita baseUrl não-http(s) e token vazio', () => {
    expect(() => createApiClient({ baseUrl: 'ftp://x/api/v1', token: TOKEN })).toThrow(ApiError);
    expect(() => createApiClient({ baseUrl: 'http://x/api/v1', token: '   ' })).toThrow(ApiError);
    expect(() => createApiClient({ baseUrl: 'http://x/api/v1', token: TOKEN, timeoutMs: 0 })).toThrow(ApiError);
  });

  it('baseUrl com barra final é normalizada e ids de path são codificados', async () => {
    mock = await startMockServer({ 'POST /catalog/a%20b%20c/favorite': { body: { id: 'x', sourceId: 's', title: 't', streamUrl: 'http://s/x', category: 'movie', groupTitle: '', isFavorite: true } } });
    const client = makeClient(`${mock.baseUrl}/`);
    await client.setFavorite('a b c', { favorite: true });
    expect(mock.requests[0].url).toBe('/api/v1/catalog/a%20b%20c/favorite');
  });
});

describe('M3uDeckApiClient — perfil BFF e query', () => {
  let mock: MockServer;

  afterEach(async () => {
    await mock.close();
  });

  it('profile=mobile por padrão nas rotas que o aceitam', async () => {
    mock = await startMockServer({
      'GET /info': { body: { version: '1', gateway: { port: 1, profile: 'mobile' }, capabilities: { profiles: [], sync: false, favorite: false, history: false, stream: false } } },
      'GET /sources': { body: { items: [] } },
      'GET /catalog': { body: { items: [], total: 0, offset: 0, limit: 100 } },
      'GET /catalog/groups': { body: { items: [] } },
      'GET /stream/x': { body: { id: 'x', url: 'http://s/x', mode: 'direct' } },
    });
    const client = makeClient(mock.baseUrl);
    await client.getInfo();
    await client.listSources();
    await client.listCatalog();
    await client.listGroups();
    await client.getStream('x');
    for (const req of mock.requests) {
      expect(req.url).toContain('profile=mobile');
    }
  });

  it('profile explícito sobrepõe o default do cliente', async () => {
    mock = await startMockServer({ 'GET /catalog': { body: { items: [], total: 0, offset: 0, limit: 100 } } });
    const client = makeClient(mock.baseUrl);
    await client.listCatalog({ profile: 'desktop' });
    expect(mock.requests[0].url).toContain('profile=desktop');
    expect(mock.requests[0].url).not.toContain('profile=mobile');
  });

  it('serializa todos os filtros do catálogo', async () => {
    mock = await startMockServer({ 'GET /catalog': { body: { items: [], total: 0, offset: 200, limit: 50 } } });
    const client = makeClient(mock.baseUrl);
    await client.listCatalog({
      category: 'movie',
      sourceId: 'src 1',
      groupTitle: 'Ação & Aventura',
      search: 'matrix',
      favoritesOnly: true,
      recentOnly: false,
      offset: 200,
      limit: 50,
    });
    const url = new URL(mock.requests[0].url, 'http://mock');
    expect(url.searchParams.get('category')).toBe('movie');
    expect(url.searchParams.get('sourceId')).toBe('src 1');
    expect(url.searchParams.get('groupTitle')).toBe('Ação & Aventura');
    expect(url.searchParams.get('search')).toBe('matrix');
    expect(url.searchParams.get('favoritesOnly')).toBe('true');
    expect(url.searchParams.get('recentOnly')).toBe('false');
    expect(url.searchParams.get('offset')).toBe('200');
    expect(url.searchParams.get('limit')).toBe('50');
  });

  it('token nunca aparece em query string nem em erros', async () => {
    mock = await startMockServer({
      'GET /catalog': { body: { items: [], total: 0, offset: 0, limit: 100 } },
      'GET /info': { status: 401, body: { error: { code: 'unauthorized', message: 'invalid or missing bearer token' } } },
    });
    const client = makeClient(mock.baseUrl);
    await client.listCatalog({ search: 'matrix' });
    await expect(client.getInfo()).rejects.toThrow(ApiError);
    for (const req of mock.requests) {
      expect(req.url).not.toContain(TOKEN);
    }
  });
});

describe('M3uDeckApiClient — operações do contrato', () => {
  let mock: MockServer;

  afterEach(async () => {
    await mock.close();
  });

  it('listSources/listGroups/setFavorite/putHistory/syncSource/getJob/getStream seguem o spec', async () => {
    const item = { id: 'i1', sourceId: 's1', title: 'Filme', streamUrl: 'http://s/x.mp4', category: 'movie' as const, groupTitle: 'Ação', isFavorite: true };
    mock = await startMockServer({
      'GET /sources': { body: { items: [{ id: 's1', name: 'Lista', kind: 'url', location: 'http://h/l.m3u', categoryHint: 'auto', enabled: true, autoRefresh: false, lastSyncedAt: null, itemCount: 10, lastError: null }] } },
      'GET /catalog/groups': { body: { items: [{ name: 'Ação', category: 'movie', count: 3 }] } },
      'POST /catalog/i1/favorite': { body: item },
      'PUT /history/i1': { body: { id: 'i1', lastWatchedAt: '2026-12-30T00:00:00.000Z', lastPositionSec: 12.5 } },
      'POST /sources/s1/sync': { status: 202, body: { id: 'j1', sourceId: 's1', state: 'queued' } },
      'GET /jobs/j1': { body: { id: 'j1', sourceId: 's1', state: 'running', progress: 0.5, itemCount: 10, error: null } },
      'GET /stream/i1': { body: { id: 'i1', url: 'http://s/x.mp4', headers: { userAgent: 'M3UDeck' }, mode: 'direct' } },
    });
    const client = makeClient(mock.baseUrl);

    const sources = await client.listSources();
    expect(sources.items[0].itemCount).toBe(10);

    const groups = await client.listGroups({ category: 'movie' });
    expect(groups.items[0].count).toBe(3);

    const fav = await client.setFavorite('i1', { favorite: true });
    expect(fav.isFavorite).toBe(true);
    expect(mock.requests[2].method).toBe('POST');
    expect(JSON.parse(mock.requests[2].body)).toEqual({ favorite: true });

    const hist = await client.putHistory('i1', { lastWatchedAt: '2026-12-30T00:00:00.000Z', lastPositionSec: 12.5 });
    expect(hist.lastPositionSec).toBe(12.5);
    expect(mock.requests[3].method).toBe('PUT');

    const job = await client.syncSource('s1');
    expect(job.state).toBe('queued');
    expect(mock.requests[4].method).toBe('POST');

    const running = await client.getJob('j1');
    expect(running.progress).toBe(0.5);

    const stream = await client.getStream('i1');
    expect(stream.url).toBe('http://s/x.mp4');
    expect(stream.headers?.userAgent).toBe('M3UDeck');
    expect(stream.mode).toBe('direct');
  });
});

describe('M3uDeckApiClient — erros padronizados', () => {
  let mock: MockServer;

  afterEach(async () => {
    await mock.close();
  });

  it.each([
    [400, 'bad_request'],
    [401, 'unauthorized'],
    [404, 'not_found'],
    [429, 'rate_limited'],
    [500, 'internal'],
  ] as const)('HTTP %i → ApiError code %s', async (status, code) => {
    mock = await startMockServer({ 'GET /info': { status, body: { error: { code, message: 'falha de teste' } } } });
    const client = makeClient(mock.baseUrl);
    const error = await client.getInfo().catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe(code);
    expect((error as ApiError).status).toBe(status);
    expect((error as ApiError).message).toBe('falha de teste');
  });

  it('corpo ilegível cai no mapeamento status → código', async () => {
    mock = await startMockServer({
      'GET /info': { status: 500, raw: 'oops não é json' },
      'GET /health': { status: 418, raw: 'teapot' },
    });
    const client = makeClient(mock.baseUrl);
    const infoError = await client.getInfo().catch((err: unknown) => err);
    expect((infoError as ApiError).code).toBe('internal');
    expect((infoError as ApiError).status).toBe(500);
    const healthError = await client.getHealth().catch((err: unknown) => err);
    expect((healthError as ApiError).code).toBe('internal');
    expect((healthError as ApiError).status).toBe(418);
  });

  it('timeout estoura como ApiError com status 0', async () => {
    mock = await startMockServer({ 'GET /info': { hang: true } });
    const client = makeClient(mock.baseUrl, { timeoutMs: 60 });
    const error = await client.getInfo().catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(0);
    expect((error as ApiError).message).toMatch(/timeout após 60ms/);
  });

  it('host morto (rede) vira ApiError status 0', async () => {
    mock = await startMockServer({ 'GET /health': { body: { status: 'ok' } } });
    const deadPort = (mock.server.address() as AddressInfo).port;
    await mock.close();
    const client = makeClient(`http://127.0.0.1:${deadPort}/api/v1`);
    const error = await client.getHealth().catch((err: unknown) => err);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(0);
    expect((error as ApiError).code).toBe('internal');
  });
});