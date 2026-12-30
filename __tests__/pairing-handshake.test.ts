/**
 * Testes do handshake em duas etapas (M7-03) contra mock server node:http:
 * ordem /health → /info, token só no header do /info, token errado 401,
 * host morto e servidor doente — os três desfechos distintos do card.
 */
import { createApiClient } from '../src/api';
import type { M3uDeckApiClient } from '../src/api';
import { handshake } from '../src/pairing';
import { INFO_BODY, nodeFetchAdapter, startMockGateway, type MockGateway } from './support/gateway-mock';

const TOKEN = 'a'.repeat(64);

function makeClient(baseUrl: string, overrides?: { timeoutMs?: number }): M3uDeckApiClient {
  return createApiClient({
    baseUrl,
    token: TOKEN,
    timeoutMs: 2000,
    fetchImpl: nodeFetchAdapter(),
    ...overrides,
  });
}

describe('handshake — duas etapas', () => {
  let mock: MockGateway;

  afterEach(async () => {
    await mock?.close();
  });

  it('handshake ok: /health antes de /info, token só no header do /info', async () => {
    mock = await startMockGateway({
      'GET /health': { body: { status: 'ok' } },
      'GET /info': { body: INFO_BODY },
    });
    const result = await handshake(makeClient(mock.baseUrl));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.health).toEqual({ status: 'ok' });
    expect(result.info.version).toBe('0.2.0');

    // Ordem das etapas: health primeiro, info depois.
    expect(mock.requests).toHaveLength(2);
    expect(mock.requests[0].url).toBe('/api/v1/health');
    expect(mock.requests[1].url).toBe('/api/v1/info?profile=mobile');
    // /health é público: sem Authorization; /info leva o Bearer.
    expect(mock.requests[0].headers.authorization).toBeUndefined();
    expect(mock.requests[1].headers.authorization).toBe(`Bearer ${TOKEN}`);
    // Token nunca em query string.
    for (const req of mock.requests) {
      expect(req.url).not.toContain(TOKEN);
    }
  });

  it('token errado: /health ok + /info 401 → invalid_token', async () => {
    mock = await startMockGateway({
      'GET /health': { body: { status: 'ok' } },
      'GET /info': {
        status: 401,
        body: { error: { code: 'unauthorized', message: 'invalid or missing bearer token' } },
      },
    });
    const result = await handshake(makeClient(mock.baseUrl));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('invalid_token');
    expect(result.error.code).toBe('unauthorized');
    expect(result.error.status).toBe(401);
    // As duas etapas rodaram: o 401 veio do /info com o /health antes OK.
    expect(mock.requests).toHaveLength(2);
  });

  it('host morto (rede): status 0 do /health → unreachable', async () => {
    mock = await startMockGateway({ 'GET /health': { body: { status: 'ok' } } });
    const deadPort = mock.port;
    await mock.close();
    const result = await handshake(makeClient(`http://127.0.0.1:${deadPort}/api/v1`));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('unreachable');
    expect(result.error.status).toBe(0);
  });

  it('/health 5xx → server_error sem tentar /info', async () => {
    mock = await startMockGateway({
      'GET /health': { status: 500, body: { error: { code: 'internal', message: 'down' } } },
    });
    const result = await handshake(makeClient(mock.baseUrl));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('server_error');
    expect(result.error.status).toBe(500);
    expect(mock.requests).toHaveLength(1);
  });

  it('/info pendura → timeout status 0 → unreachable', async () => {
    mock = await startMockGateway({
      'GET /health': { body: { status: 'ok' } },
      'GET /info': { hang: true },
    });
    const result = await handshake(makeClient(mock.baseUrl, { timeoutMs: 60 }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('unreachable');
    expect(result.error.status).toBe(0);
  });
});