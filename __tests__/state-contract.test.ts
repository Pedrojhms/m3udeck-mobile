/**
 * A camada de estado reproduz o contrato v1: método, caminho e corpo
 * de cada operação verificados contra o snapshot congelado, usando o
 * cliente real (M3uDeckApiClient) com transporte injetado — sem mock
 * server, o fetchImpl stub registra as requisições.
 */
import { createApiClient, type FetchInitLike, type FetchLike } from '../src/api';
import { createDomainState } from '../src/state';

interface RecordedRequest {
  method: string;
  url: string;
  body?: string;
}

interface StubResponse {
  status?: number;
  body?: unknown;
}

/** Transporte stub: grava requisições e responde por chave `METHOD /caminho`. */
function contractFetch(stubs: Record<string, StubResponse | StubResponse[]>) {
  const requests: RecordedRequest[] = [];
  const callCounts = new Map<string, number>();
  const impl: FetchLike = (url, init: FetchInitLike) => {
    const method = init.method ?? 'GET';
    requests.push({ method, url, body: init.body });
    const { pathname } = new URL(url);
    const key = `${method} ${pathname}`;
    const count = (callCounts.get(key) ?? 0) + 1;
    callCounts.set(key, count);
    const stub = stubs[key];
    if (stub === undefined) {
      return Promise.resolve({
        ok: false,
        status: 404,
        json: () =>
          Promise.resolve({ error: { code: 'not_found', message: 'rota inexistente' } }),
      });
    }
    const chosen = Array.isArray(stub) ? stub[Math.min(count - 1, stub.length - 1)] : stub;
    const status = chosen.status ?? 200;
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(chosen.body ?? {}),
    });
  };
  return Object.assign(impl, { requests });
}

const BASE = 'http://192.168.0.10:8787/api/v1';
const TOKEN = 'b'.repeat(64);

function makeClient(fetchImpl: FetchLike) {
  return createApiClient({ baseUrl: BASE, token: TOKEN, fetchImpl });
}

describe('camada de estado × contrato v1', () => {
  it('favorito: POST /catalog/:id/favorite com body { favorite }', async () => {
    const fetchImpl = contractFetch({
      'POST /api/v1/catalog/canal%201/favorite': {
        body: {
          id: 'canal 1',
          sourceId: 'src-1',
          title: 'Canal 1',
          streamUrl: 'http://media.local/1',
          category: 'live',
          groupTitle: 'G',
          isFavorite: true,
        },
      },
    });
    const state = createDomainState(makeClient(fetchImpl));
    const item = await state.favorites.set('canal 1', true);
    expect(item.isFavorite).toBe(true);
    expect(fetchImpl.requests).toHaveLength(1);
    const [request] = fetchImpl.requests;
    expect(request.method).toBe('POST');
    expect(request.url).toBe(`${BASE}/catalog/canal%201/favorite`);
    expect(JSON.parse(request.body ?? '{}')).toEqual({ favorite: true });
  });

  it('histórico: PUT /history/:id com lastWatchedAt e lastPositionSec', async () => {
    const fetchImpl = contractFetch({
      'PUT /api/v1/history/filme%201': {
        body: { id: 'filme 1', lastWatchedAt: '2026-12-30T12:00:00.000Z', lastPositionSec: 300 },
      },
    });
    const state = createDomainState(makeClient(fetchImpl), {
      now: () => new Date('2026-12-30T12:00:00.000Z'),
    });
    await state.history.record('filme 1', 300);
    const [request] = fetchImpl.requests;
    expect(request.method).toBe('PUT');
    expect(request.url).toBe(`${BASE}/history/filme%201`);
    expect(JSON.parse(request.body ?? '{}')).toEqual({
      lastWatchedAt: '2026-12-30T12:00:00.000Z',
      lastPositionSec: 300,
    });
  });

  it('sync manual: POST /sources/:id/sync + polling GET /jobs/:id até done', async () => {
    const fetchImpl = contractFetch({
      'POST /api/v1/sources/fonte%201/sync': {
        status: 202,
        body: { id: 'job-9', sourceId: 'fonte 1', state: 'queued' },
      },
      'GET /api/v1/jobs/job-9': [
        { body: { id: 'job-9', state: 'running', progress: 0.5 } },
        { body: { id: 'job-9', state: 'done', itemCount: 42 } },
      ],
    });
    const state = createDomainState(makeClient(fetchImpl));
    const seen: string[] = [];
    const final = await state.sync.start('fonte 1', {
      sleep: async () => {},
      onProgress: (progress) => seen.push(`${progress.state}:${progress.progress ?? '-'}`),
    });
    expect(final.state).toBe('done');
    expect(seen).toEqual(['queued:-', 'running:0.5', 'done:-']);
    const methods = fetchImpl.requests.map(
      (request) => `${request.method} ${new URL(request.url).pathname}`,
    );
    expect(methods).toEqual([
      'POST /api/v1/sources/fonte%201/sync',
      'GET /api/v1/jobs/job-9',
      'GET /api/v1/jobs/job-9',
    ]);
  });

  it('favoritos/recentes batem em GET /catalog com os filtros do contrato', async () => {
    const fetchImpl = contractFetch({
      'GET /api/v1/catalog': { body: { items: [], total: 0, offset: 0, limit: 50 } },
    });
    const state = createDomainState(makeClient(fetchImpl));
    await state.favorites.list();
    await state.history.listRecent();
    expect(fetchImpl.requests.map((request) => request.url)).toEqual([
      `${BASE}/catalog?favoritesOnly=true&profile=mobile`,
      `${BASE}/catalog?recentOnly=true&profile=mobile`,
    ]);
  });
});