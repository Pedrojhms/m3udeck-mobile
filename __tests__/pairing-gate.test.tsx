/**
 * Testes do gate de pareamento (M7-04): restore de credenciais salvas,
 * pareamento manual, token salvo rejeitado, host morto em retentativa,
 * cancelamento, despareamento e unmount limpo — contra o gateway mock.
 */
import { act, createElement, useEffect } from 'react';
import TestRenderer from 'react-test-renderer';
import {
  SECURE_KEY_BASE_URL,
  SECURE_KEY_TOKEN,
  type SecureStoreLike,
} from '../src/pairing';
import { usePairingGate, type GateOptions, type GateResult } from '../src/ui/pairing-gate';
import {
  INFO_BODY,
  nodeFetchAdapter,
  startMockGateway,
  type MockGateway,
  type MockRoute,
} from './support/gateway-mock';

const TOKEN = 'a'.repeat(64);
const OK_HEALTH: MockRoute = { body: { status: 'ok' } };
const OK_INFO: MockRoute = { body: INFO_BODY };

interface MemoryStore extends SecureStoreLike {
  dump(): Record<string, string>;
}

function memoryStore(initial?: Record<string, string>): MemoryStore {
  const map = new Map(Object.entries(initial ?? {}));
  return {
    getItemAsync: async (key) => (map.has(key) ? map.get(key) ?? null : null),
    setItemAsync: async (key, value) => {
      map.set(key, value);
    },
    deleteItemAsync: async (key) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map),
  };
}

async function mountGate(options: GateOptions) {
  const box: { current: GateResult | null } = { current: null };
  function Harness() {
    const gate = usePairingGate(options);
    useEffect(() => {
      box.current = gate;
    });
    return null;
  }
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(createElement(Harness));
  });
  return { tree, box };
}

async function waitFor(
  box: { current: GateResult | null },
  predicate: (gate: GateResult) => boolean,
  timeoutMs = 3000,
): Promise<GateResult> {
  const start = Date.now();
  for (;;) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    const gate = box.current;
    if (gate && predicate(gate)) return gate;
    if (Date.now() - start > timeoutMs) throw new Error('waitFor: tempo esgotado');
  }
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('usePairingGate — restore', () => {
  let gateway: MockGateway;

  beforeEach(async () => {
    gateway = await startMockGateway({ 'GET /health': OK_HEALTH, 'GET /info': OK_INFO });
  });

  afterEach(async () => {
    await gateway.close();
  });

  it('sem credenciais salvas → fase form com sessão idle', async () => {
    const store = memoryStore();
    const { tree, box } = await mountGate({ store, fetchImpl: nodeFetchAdapter() });
    const gate = await waitFor(box, (g) => g.phase === 'form');
    expect(gate.state.kind).toBe('idle');
    expect(gate.paired).toBeNull();
    tree.unmount();
  });

  it('credenciais salvas válidas → restore pareado com /info e credenciais', async () => {
    const store = memoryStore({
      [SECURE_KEY_BASE_URL]: gateway.baseUrl,
      [SECURE_KEY_TOKEN]: TOKEN,
    });
    const { tree, box } = await mountGate({ store, fetchImpl: nodeFetchAdapter() });
    const gate = await waitFor(box, (g) => g.phase === 'paired');
    expect(gate.paired?.info.version).toBe(INFO_BODY.version);
    expect(gate.paired?.credentials.token).toBe(TOKEN);
    expect(gate.paired?.credentials.baseUrl).toBe(gateway.baseUrl);
    expect(gate.initialHost).toBe(`127.0.0.1:${gateway.port}`);
    const info = await gate.paired?.client.getInfo();
    expect(info?.version).toBe(INFO_BODY.version);
    tree.unmount();
  });

  it('token salvo rejeitado (401) → volta ao form com aviso e host pré-preenchido', async () => {
    const denyGateway = await startMockGateway({
      'GET /health': OK_HEALTH,
      'GET /info': { status: 401, body: { error: { code: 'unauthorized', message: 'token' } } },
    });
    const store = memoryStore({
      [SECURE_KEY_BASE_URL]: denyGateway.baseUrl,
      [SECURE_KEY_TOKEN]: TOKEN,
    });
    const { tree, box } = await mountGate({ store, fetchImpl: nodeFetchAdapter() });
    const gate = await waitFor(box, (g) => g.phase === 'form' && g.state.kind === 'failed');
    expect(gate.notice).toContain('não é mais válido');
    expect(gate.initialHost).toBe(`127.0.0.1:${denyGateway.port}`);
    await denyGateway.close();
    tree.unmount();
  });

  it('host morto no restore → form com retentativa unreachable', async () => {
    const dead = await startMockGateway({});
    const deadUrl = dead.baseUrl;
    await dead.close();
    const store = memoryStore({
      [SECURE_KEY_BASE_URL]: deadUrl,
      [SECURE_KEY_TOKEN]: TOKEN,
    });
    const { tree, box } = await mountGate({ store, fetchImpl: nodeFetchAdapter() });
    const gate = await waitFor(
      box,
      (g) => g.phase === 'form' && g.state.kind === 'retrying' && g.state.reason === 'unreachable',
    );
    if (gate.state.kind === 'retrying') {
      expect(gate.state.attempt).toBeGreaterThanOrEqual(1);
    } else {
      throw new Error('estado inesperado');
    }
    expect(gate.initialHost).toBe(`127.0.0.1:${new URL(deadUrl).port}`);
    tree.unmount();
  });
});

describe('usePairingGate — pareamento manual', () => {
  let gateway: MockGateway;

  beforeEach(async () => {
    gateway = await startMockGateway({ 'GET /health': OK_HEALTH, 'GET /info': OK_INFO });
  });

  afterEach(async () => {
    await gateway.close();
  });

  it('pair com entrada válida → pareado e credenciais persistidas', async () => {
    const store = memoryStore();
    const { tree, box } = await mountGate({ store, fetchImpl: nodeFetchAdapter() });
    await waitFor(box, (g) => g.phase === 'form');
    act(() => {
      box.current?.pair(`127.0.0.1:${gateway.port}`, TOKEN);
    });
    const gate = await waitFor(box, (g) => g.phase === 'paired');
    expect(gate.paired?.info.version).toBe(INFO_BODY.version);
    expect(store.dump()[SECURE_KEY_BASE_URL]).toBe(gateway.baseUrl);
    expect(store.dump()[SECURE_KEY_TOKEN]).toBe(TOKEN);
    tree.unmount();
  });

  it('pair com token errado → failed invalid_token sem aviso de restore', async () => {
    const denyGateway = await startMockGateway({
      'GET /health': OK_HEALTH,
      'GET /info': { status: 401, body: { error: { code: 'unauthorized', message: 'token' } } },
    });
    const store = memoryStore();
    const { tree, box } = await mountGate({ store, fetchImpl: nodeFetchAdapter() });
    await waitFor(box, (g) => g.phase === 'form');
    act(() => {
      box.current?.pair(`127.0.0.1:${denyGateway.port}`, TOKEN);
    });
    const gate = await waitFor(box, (g) => g.state.kind === 'failed');
    if (gate.state.kind === 'failed') {
      expect(gate.state.reason).toBe('invalid_token');
    } else {
      throw new Error('estado inesperado');
    }
    expect(gate.notice).toBeNull();
    await denyGateway.close();
    tree.unmount();
  });

  it('pair com entrada inválida → notice de parse, permanece no form', async () => {
    const store = memoryStore();
    const { tree, box } = await mountGate({ store, fetchImpl: nodeFetchAdapter() });
    await waitFor(box, (g) => g.phase === 'form');
    act(() => {
      box.current?.pair('não-um-host', TOKEN);
    });
    await waitFor(box, (g) => g.notice !== null);
    expect(box.current?.notice).toContain('host inválido');
    expect(box.current?.phase).toBe('form');
    tree.unmount();
  });

  it('cancel durante pairing → volta ao form com estado idle', async () => {
    const slow = await startMockGateway({
      'GET /health': { body: { status: 'ok' }, delayMs: 300 },
      'GET /info': OK_INFO,
    });
    const store = memoryStore();
    const { tree, box } = await mountGate({ store, fetchImpl: nodeFetchAdapter() });
    await waitFor(box, (g) => g.phase === 'form');
    act(() => {
      box.current?.pair(`127.0.0.1:${slow.port}`, TOKEN);
    });
    await waitFor(box, (g) => g.state.kind === 'pairing');
    act(() => {
      box.current?.cancel();
    });
    const gate = await waitFor(box, (g) => g.phase === 'form' && g.state.kind === 'idle');
    expect(gate.paired).toBeNull();
    await slow.close();
    tree.unmount();
  });

  it('unpair apaga credenciais e volta ao form com aviso', async () => {
    const store = memoryStore();
    const { tree, box } = await mountGate({ store, fetchImpl: nodeFetchAdapter() });
    await waitFor(box, (g) => g.phase === 'form');
    act(() => {
      box.current?.pair(`127.0.0.1:${gateway.port}`, TOKEN);
    });
    await waitFor(box, (g) => g.phase === 'paired');
    act(() => {
      box.current?.paired?.unpair();
    });
    const gate = await waitFor(box, (g) => g.phase === 'form');
    expect(gate.paired).toBeNull();
    expect(store.dump()).toEqual({});
    expect(gate.notice).toContain('Despareado');
    tree.unmount();
  });

  it('unmount durante restore não vaza estado', async () => {
    const store = memoryStore({
      [SECURE_KEY_BASE_URL]: gateway.baseUrl,
      [SECURE_KEY_TOKEN]: TOKEN,
    });
    const { tree } = await mountGate({ store, fetchImpl: nodeFetchAdapter() });
    tree.unmount();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
  });
});