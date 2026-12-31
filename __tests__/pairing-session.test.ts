/**
 * Testes da sessão de pareamento (M7-03): máquina de estados, backoff
 * exponencial com jitter e teto, retry até parear, token inválido como
 * falha terminal, stop() interrompendo o loop, persistência no
 * SecureStore e os caminhos altos connectPairing/restorePairing.
 */
import {
  SECURE_KEY_BASE_URL,
  SECURE_KEY_TOKEN,
  connectPairing,
  forgetPairing,
  loadCredentials,
  restorePairing,
  type PairingSession,
  type PairingState,
  type SecureStoreLike,
} from '../src/pairing';
import { INFO_BODY, nodeFetchAdapter, startMockGateway, type MockGateway, type MockRoute } from './support/gateway-mock';

const TOKEN = 'a'.repeat(64);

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

const OK_HEALTH: MockRoute = { body: { status: 'ok' } };
const OK_INFO: MockRoute = { body: INFO_BODY };

/** /health falha `failures` vezes com 500 e depois passa. */
function flakyHealth(failures: number): MockRoute {
  let calls = 0;
  return () => {
    calls += 1;
    return calls <= failures
      ? { status: 500, body: { error: { code: 'internal', message: 'down' } } }
      : { body: { status: 'ok' } };
  };
}

async function waitUntil(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('waitUntil: tempo esgotado');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe('PairingSession — start()', () => {
  let mock: MockGateway;

  afterEach(async () => {
    await mock?.close();
  });

  it('handshake ok → estado paired e credenciais persistidas', async () => {
    mock = await startMockGateway({ 'GET /health': OK_HEALTH, 'GET /info': OK_INFO });
    const store = memoryStore();
    const states: PairingState['kind'][] = [];
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      store,
      onState: (state) => states.push(state.kind),
    });
    const result = await session.start();
    expect(result.ok).toBe(true);
    expect(states).toEqual(['pairing', 'paired']);
    expect(session.currentState).toEqual({ kind: 'paired', info: INFO_BODY });
    expect(store.dump()[SECURE_KEY_BASE_URL]).toBe(`http://127.0.0.1:${mock.port}/api/v1`);
    expect(store.dump()[SECURE_KEY_TOKEN]).toBe(TOKEN);
  });

  it('QR como entrada: connectPairing pareia com a URI m3udeck://', async () => {
    mock = await startMockGateway({ 'GET /health': OK_HEALTH, 'GET /info': OK_INFO });
    const session = connectPairing({
      input: `m3udeck://127.0.0.1:${mock.port}?token=${TOKEN}`,
      fetchImpl: nodeFetchAdapter(),
      persist: false,
    });
    const result = await session.start();
    expect(result.ok).toBe(true);
  });

  it('rede cai 2x e depois volta: retry com backoff 1s/2s até parear', async () => {
    mock = await startMockGateway({ 'GET /health': flakyHealth(2), 'GET /info': OK_INFO });
    const delays: number[] = [];
    const states: PairingState[] = [];
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      persist: false,
      random: () => 1, // jitter no teto: atraso cheio
      sleep: async (ms) => {
        delays.push(ms);
      },
      onState: (state) => states.push(state),
    });
    const result = await session.start();
    expect(result.ok).toBe(true);
    expect(delays).toEqual([1000, 2000]);
    expect(states.map((state) => state.kind)).toEqual([
      'pairing',
      'retrying',
      'pairing',
      'retrying',
      'pairing',
      'paired',
    ]);
    expect(states[1]).toMatchObject({ kind: 'retrying', attempt: 1, delayMs: 1000, reason: 'server_error' });
    expect(states[3]).toMatchObject({ kind: 'retrying', attempt: 2, delayMs: 2000, reason: 'server_error' });
    expect(session.attemptCount).toBe(2);
  });

  it('jitter em 0 → atraso pela metade do exponencial', async () => {
    mock = await startMockGateway({ 'GET /health': flakyHealth(2), 'GET /info': OK_INFO });
    const delays: number[] = [];
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      persist: false,
      random: () => 0,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    await session.start();
    expect(delays).toEqual([500, 1000]);
  });

  it('backoff respeita o teto maxDelayMs', async () => {
    mock = await startMockGateway({ 'GET /health': flakyHealth(6), 'GET /info': OK_INFO });
    const delays: number[] = [];
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      persist: false,
      random: () => 1,
      sleep: async (ms) => {
        delays.push(ms);
      },
    });
    await session.start();
    expect(delays).toEqual([1000, 2000, 4000, 8000, 16000, 30000]);
  });

  it('token inválido → falha terminal, sem retry', async () => {
    mock = await startMockGateway({
      'GET /health': OK_HEALTH,
      'GET /info': {
        status: 401,
        body: { error: { code: 'unauthorized', message: 'invalid or missing bearer token' } },
      },
    });
    const sleep = jest.fn(async () => {});
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      persist: false,
      sleep,
    });
    const result = await session.start();
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('invalid_token');
    expect(session.currentState).toMatchObject({ kind: 'failed', reason: 'invalid_token' });
    expect(sleep).not.toHaveBeenCalled();
    expect(session.attemptCount).toBe(0);
  });

  it('stop() no meio do retry interrompe o loop e trava em stopped', async () => {
    mock = await startMockGateway({ 'GET /health': { status: 500, body: {} }, 'GET /info': OK_INFO });
    const sleepControl: { release: (() => void) | null } = { release: null };
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      persist: false,
      sleep: () =>
        new Promise<void>((resolve) => {
          sleepControl.release = () => resolve();
        }),
    });
    const starting = session.start();
    await waitUntil(() => session.currentState.kind === 'retrying');
    session.stop();
    sleepControl.release?.();
    const result = await starting;
    expect(result.ok).toBe(false);
    expect(session.currentState.kind).toBe('stopped');
    // Nenhuma requisição depois do stop: só o primeiro handshake rodou.
    const healthCalls = mock.requests.filter((req) => req.url === '/api/v1/health');
    expect(healthCalls).toHaveLength(1);
  });

  it('persist: false não grava nada no store', async () => {
    mock = await startMockGateway({ 'GET /health': OK_HEALTH, 'GET /info': OK_INFO });
    const store = memoryStore();
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      store,
      persist: false,
    });
    await session.start();
    expect(store.dump()).toEqual({});
  });

  it('restart da mesma sessão recomeça o backoff do zero (attempt=0)', async () => {
    let failHealth = true;
    const route: MockRoute = () =>
      failHealth ? { status: 500, body: { error: { code: 'internal', message: 'down' } } } : { body: { status: 'ok' } };
    mock = await startMockGateway({ 'GET /health': route, 'GET /info': OK_INFO });
    const delays: number[] = [];
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      persist: false,
      random: () => 1,
      sleep: async (ms) => {
        delays.push(ms);
        failHealth = false; // depois do retry, o gateway volta
      },
    });
    failHealth = true;
    await session.start();
    expect(delays).toEqual([1000]);
    expect(session.attemptCount).toBe(1);
    // Restart com mais uma queda: o retry volta a ser o primeiro (1s),
    // não a continuação do backoff antigo (2s).
    failHealth = true;
    await session.start();
    expect(delays).toEqual([1000, 1000]);
    expect(session.attemptCount).toBe(1);
  });

  it('stop() antes de start() cancela a sessão — nenhum handshake roda', async () => {
    mock = await startMockGateway({ 'GET /health': OK_HEALTH, 'GET /info': OK_INFO });
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      persist: false,
    });
    session.stop();
    const result = await session.start();
    expect(result.ok).toBe(false);
    expect(session.currentState.kind).toBe('stopped');
    expect(mock.requests).toHaveLength(0);
  });

  it('stop() durante retry emite stopped uma única vez', async () => {
    mock = await startMockGateway({ 'GET /health': { status: 500, body: {} }, 'GET /info': OK_INFO });
    const states: PairingState['kind'][] = [];
    const sleepControl: { release: (() => void) | null } = { release: null };
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      persist: false,
      sleep: () =>
        new Promise<void>((resolve) => {
          sleepControl.release = () => resolve();
        }),
      onState: (state) => states.push(state.kind),
    });
    const starting = session.start();
    await waitUntil(() => session.currentState.kind === 'retrying');
    session.stop();
    sleepControl.release?.();
    await starting;
    expect(states.filter((kind) => kind === 'stopped')).toHaveLength(1);
  });

  it('falha ao persistir não emite paired (save acontece antes do estado)', async () => {
    mock = await startMockGateway({ 'GET /health': OK_HEALTH, 'GET /info': OK_INFO });
    const states: PairingState['kind'][] = [];
    const explodingStore: SecureStoreLike = {
      getItemAsync: async () => null,
      setItemAsync: async () => {
        throw new Error('secure store down');
      },
      deleteItemAsync: async () => {},
    };
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      store: explodingStore,
      onState: (state) => states.push(state.kind),
    });
    await expect(session.start()).rejects.toThrow('secure store down');
    expect(states).not.toContain('paired');
  });

  it('stop() durante o saveCredentials trava em stopped e reverte a gravação', async () => {
    mock = await startMockGateway({ 'GET /health': OK_HEALTH, 'GET /info': OK_INFO });
    const base = memoryStore();
    const states: PairingState['kind'][] = [];
    // No aparelho o save é assíncrono (Keystore): stop() pode chegar no
    // meio — o store controlável chama stop() durante o primeiro setItem.
    const holder: { session: PairingSession | null } = { session: null };
    const store: SecureStoreLike = {
      getItemAsync: (key) => base.getItemAsync(key),
      setItemAsync: async (key, value) => {
        await base.setItemAsync(key, value);
        holder.session?.stop();
      },
      deleteItemAsync: (key) => base.deleteItemAsync(key),
    };
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      store,
      onState: (state) => states.push(state.kind),
    });
    holder.session = session;
    await session.start();
    // Estado final travado em stopped: nenhum `paired` após o cancelamento.
    expect(session.currentState.kind).toBe('stopped');
    expect(states).toEqual(['pairing', 'stopped']);
    // Save revertido: credencial de sessão cancelada não fica órfã no store.
    expect(base.dump()).toEqual({});
  });

  it('stop() durante o handshake + start() imediato: o loop antigo sai obsoleto e só o novo roda', async () => {
    // /health atrasa 250ms: o loop antigo volta do await obsoleto depois do
    // stop()+start() e sai sem tocar o estado — dois loops nunca rodam
    // juntos (probe da rodada 3: retrying#1+retrying#2 em 700ms).
    mock = await startMockGateway({
      'GET /health': { delayMs: 250, body: { status: 'ok' } },
      'GET /info': OK_INFO,
    });
    const states: PairingState['kind'][] = [];
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      persist: false,
      onState: (state) => states.push(state.kind),
    });
    const first = session.start();
    await waitUntil(() => session.currentState.kind === 'pairing');
    session.stop();
    const second = session.start();
    const [firstResult, secondResult] = await Promise.all([first, second]);
    // O loop cancelado não reporta handshake; o novo pareia.
    expect(firstResult.ok).toBe(false);
    expect(secondResult.ok).toBe(true);
    expect(session.currentState.kind).toBe('paired');
    // O loop antigo não emite nada após o stop: pairing(antigo) → stopped
    // → pairing(novo) → paired. Sem pairing duplicado nem retrying fantasma.
    expect(states).toEqual(['pairing', 'stopped', 'pairing', 'paired']);
    // Um hit por loop no servidor — nenhum loop extra martelando /health.
    const healthCalls = mock.requests.filter((req) => req.url === '/api/v1/health');
    expect(healthCalls).toHaveLength(2);
  });

  it('stop() durante o save + start() imediato: o loop novo pareia e o store mantém as credenciais', async () => {
    // B1-R4 (rodada 4): com store vazio, o rollback do loop obsoleto
    // (previous null → clearCredentials) corria DEPOIS do save do loop novo
    // e apagava um pareamento válido — UI em `paired`, store vazio, perda
    // silenciosa no próximo restart. Cenário "loop obsoleto pós-paired":
    // com o lock por store (rodada 7) a seção do loop novo enfileira atrás
    // da do loop antigo — nenhum rollback atrasado toca o store depois do
    // paired do dono novo.
    mock = await startMockGateway({ 'GET /health': OK_HEALTH, 'GET /info': OK_INFO });
    const base = memoryStore();
    const states: PairingState['kind'][] = [];
    const ops: string[] = [];
    // Save controlável: o primeiro setItemAsync (loop antigo) segura até o
    // teste disparar stop()+start() e liberar — simula Keystore lenta
    // + gateway LAN rápido (StrictMode / foreground-background).
    let signalStarted: () => void = () => undefined;
    let releaseFirstSave: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    const released = new Promise<void>((resolve) => {
      releaseFirstSave = resolve;
    });
    let firstSave = false;
    const store: SecureStoreLike = {
      getItemAsync: async (key) => {
        ops.push(`get:${key}`);
        return base.getItemAsync(key);
      },
      setItemAsync: async (key, value) => {
        ops.push(`set:${key}`);
        if (!firstSave) {
          firstSave = true;
          signalStarted();
          await released;
        }
        await base.setItemAsync(key, value);
      },
      deleteItemAsync: async (key) => {
        ops.push(`del:${key}`);
        await base.deleteItemAsync(key);
      },
    };
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      store,
      onState: (state) => states.push(state.kind),
    });
    const first = session.start();
    await started; // loop antigo está dentro do save
    session.stop();
    const second = session.start();
    // Com o lock por store o loop novo enfileira atrás da seção do loop
    // antigo: libera o save antigo — o antigo rollbacka (stopped) e o novo
    // emenda snapshot+save+paired sem intercalamento.
    releaseFirstSave();
    await waitUntil(() => session.currentState.kind === 'paired');
    const [firstResult, secondResult] = await Promise.all([first, second]);
    // O loop obsoleto não reporta handshake; o novo pareia.
    expect(firstResult.ok).toBe(false);
    expect(secondResult.ok).toBe(true);
    expect(session.currentState.kind).toBe('paired');
    expect(states).toEqual(['pairing', 'stopped', 'pairing', 'paired']);
    // O store mantém as credenciais do loop novo — nada as apagou.
    expect(await loadCredentials(base)).toEqual({
      baseUrl: `http://127.0.0.1:${mock.port}/api/v1`,
      token: TOKEN,
    });
    // Loop obsoleto pós-paired: nenhum operação de store depois do último
    // save do dono novo — o rollback atrasado não caiu por cima.
    const lastSet = ops.lastIndexOf(`set:${SECURE_KEY_TOKEN}`);
    expect(ops.slice(lastSet + 1)).toEqual([]);
    // Um hit por loop no servidor — nenhum loop extra martelando /health.
    const healthCalls = mock.requests.filter((req) => req.url === '/api/v1/health');
    expect(healthCalls).toHaveLength(2);
  });

  it('start() durante o rollback: o rollback pendente não sobrescreve o store do loop novo', async () => {
    // B1-R5 (rodada 5): stop() durante o save → rollback (clearCredentials)
    // em voo com Keystore lenta → start() imediato. Sem serialização, o
    // rollback atrasado apagava o store DEPOIS do loop novo parear — UI em
    // `paired`, store vazio, perda silenciosa no próximo restart. O rollback
    // agora roda dentro do lock por store (rodada 7): o loop novo enfileira
    // atrás da seção do loop antigo e só pareia depois que ele termina.
    mock = await startMockGateway({ 'GET /health': OK_HEALTH, 'GET /info': OK_INFO });
    const base = memoryStore();
    const states: PairingState['kind'][] = [];
    // Delete controlável: o primeiro deleteItemAsync (rollback do loop
    // antigo) segura até o teste liberar — simula Keystore lenta no rollback.
    let signalDelete: () => void = () => undefined;
    let releaseDelete: () => void = () => undefined;
    const deleteStarted = new Promise<void>((resolve) => {
      signalDelete = resolve;
    });
    const deleteReleased = new Promise<void>((resolve) => {
      releaseDelete = resolve;
    });
    let firstDelete = false;
    let firstSet = false;
    const holder: { session: PairingSession | null } = { session: null };
    const store: SecureStoreLike = {
      getItemAsync: (key) => base.getItemAsync(key),
      setItemAsync: async (key, value) => {
        await base.setItemAsync(key, value);
        // stop() chega durante o save do loop antigo (Keystore assíncrona).
        if (!firstSet) {
          firstSet = true;
          holder.session?.stop();
        }
      },
      deleteItemAsync: async (key) => {
        if (!firstDelete) {
          firstDelete = true;
          signalDelete();
          await deleteReleased;
        }
        await base.deleteItemAsync(key);
      },
    };
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      store,
      onState: (state) => states.push(state.kind),
    });
    holder.session = session;
    const first = session.start();
    await deleteStarted; // rollback do loop antigo está em voo (delete segurado)
    const second = session.start(); // loop novo: com o fix aguarda o rollback pendente
    // Sem serialização o loop novo corre livre e emite `paired` com o delete
    // ainda segurado; com o fix ele fica bloqueado no rollback e não pareia
    // até o delete ser liberado. Espera curta: paired agora = sem fix.
    await waitUntil(() => session.currentState.kind === 'paired', 300).catch(() => undefined);
    releaseDelete(); // libera o delete; o loop novo continua snapshot+save+paired
    await waitUntil(() => session.currentState.kind === 'paired');
    const [firstResult, secondResult] = await Promise.all([first, second]);
    // O loop cancelado não reporta handshake; o novo pareia.
    expect(firstResult.ok).toBe(false);
    expect(secondResult.ok).toBe(true);
    expect(session.currentState.kind).toBe('paired');
    expect(states).toEqual(['pairing', 'stopped', 'pairing', 'paired']);
    // O store mantém as credenciais do loop novo — o rollback atrasado não
    // as apagou (antes o delete caía depois do save de g2, esvaziando o store).
    expect(await loadCredentials(base)).toEqual({
      baseUrl: `http://127.0.0.1:${mock.port}/api/v1`,
      token: TOKEN,
    });
    // Um hit por loop no servidor — nenhum loop extra martelando /health.
    const healthCalls = mock.requests.filter((req) => req.url === '/api/v1/health');
    expect(healthCalls).toHaveLength(2);
  });

  it('stop()+start() duplo com rollback atrasado: o store do dono final sobrevive', async () => {
    // B1-R6b (rodada 6): L1 dentro do save → stop() → start() (L2) →
    // stop() durante a seção pendente de L2. Sem fila por store, o rollback
    // de L1 sobrescrevia o slot de L2 e o loop novo (L3) pareava por cima —
    // e o rollback antigo caía depois, apagando o store de L3. Com o lock,
    // as seções rodam em fila e o store final é o do dono último.
    mock = await startMockGateway({ 'GET /health': OK_HEALTH, 'GET /info': OK_INFO });
    const base = memoryStore();
    const ops: string[] = [];
    let signalSave: () => void = () => undefined;
    let releaseSave: () => void = () => undefined;
    const saveStarted = new Promise<void>((resolve) => {
      signalSave = resolve;
    });
    const saveReleased = new Promise<void>((resolve) => {
      releaseSave = resolve;
    });
    let firstSet = false;
    const store: SecureStoreLike = {
      getItemAsync: async (key) => {
        ops.push(`get:${key}`);
        return base.getItemAsync(key);
      },
      setItemAsync: async (key, value) => {
        ops.push(`set:${key}`);
        if (!firstSet) {
          firstSet = true;
          signalSave();
          await saveReleased;
        }
        await base.setItemAsync(key, value);
      },
      deleteItemAsync: async (key) => {
        ops.push(`del:${key}`);
        await base.deleteItemAsync(key);
      },
    };
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      store,
    });
    const first = session.start();
    await saveStarted; // L1 dentro do save (Keystore lenta)
    session.stop(); // stop #1
    const second = session.start(); // L2: seção enfileira atrás da de L1
    await waitUntil(
      () => mock.requests.filter((req) => req.url === '/api/v1/health').length >= 2,
    ); // handshake de L2 rodou
    session.stop(); // stop #2 durante a seção pendente de L2
    releaseSave(); // L1 termina o save, vê stopped e rollbacka (clear)
    const third = session.start(); // L3: dono final
    const [, , thirdResult] = await Promise.all([first, second, third]);
    expect(thirdResult.ok).toBe(true);
    expect(session.currentState.kind).toBe('paired');
    // Store final = credencial do dono último; nada apagou depois.
    expect(await loadCredentials(base)).toEqual({
      baseUrl: `http://127.0.0.1:${mock.port}/api/v1`,
      token: TOKEN,
    });
    // Nenhuma operação de store depois do último save — nenhum rollback
    // atrasado caiu por cima do paired do dono final.
    const lastSet = ops.lastIndexOf(`set:${SECURE_KEY_TOKEN}`);
    expect(ops.slice(lastSet + 1)).toEqual([]);
    // Um hit por loop no servidor.
    const healthCalls = mock.requests.filter((req) => req.url === '/api/v1/health');
    expect(healthCalls).toHaveLength(3);
  });

  it('sessão nova no mesmo store espera o rollback atrasado da antiga', async () => {
    // B1-R6a (rodada 6): pendingRollback era por instância — S2 (novo
    // pareamento manual/QR no MESMO store) pareava sem esperar o rollback
    // atrasado de S1 e o store ficava misto/vazio com a UI em paired. Com o
    // lock por store, a seção de S2 enfileira atrás da de S1.
    mock = await startMockGateway({ 'GET /health': OK_HEALTH, 'GET /info': OK_INFO });
    const base = memoryStore();
    const token2 = 'b'.repeat(64);
    let signalDelete: () => void = () => undefined;
    let releaseDelete: () => void = () => undefined;
    const deleteStarted = new Promise<void>((resolve) => {
      signalDelete = resolve;
    });
    const deleteReleased = new Promise<void>((resolve) => {
      releaseDelete = resolve;
    });
    let firstDelete = false;
    let firstSet = false;
    const holder: { session: PairingSession | null } = { session: null };
    const store: SecureStoreLike = {
      getItemAsync: (key) => base.getItemAsync(key),
      setItemAsync: async (key, value) => {
        await base.setItemAsync(key, value);
        // stop() chega durante o save de S1 (Keystore assíncrona).
        if (!firstSet) {
          firstSet = true;
          holder.session?.stop();
        }
      },
      deleteItemAsync: async (key) => {
        if (!firstDelete) {
          firstDelete = true;
          signalDelete();
          await deleteReleased;
        }
        await base.deleteItemAsync(key);
      },
    };
    const s1 = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      store,
    });
    holder.session = s1;
    const first = s1.start();
    await deleteStarted; // S1 em rollback atrasado (delete segurado)
    const s2 = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: token2,
      fetchImpl: nodeFetchAdapter(),
      store,
    });
    const second = s2.start();
    // Sem lock por store, S2 pareava livre com o delete ainda segurado e o
    // rollback de S1 caía depois, misturando o store. Com o lock, S2 fica
    // bloqueado na seção até o delete ser liberado.
    await waitUntil(() => s2.currentState.kind === 'paired', 300).catch(() => undefined);
    expect(s2.currentState.kind).not.toBe('paired');
    releaseDelete();
    await waitUntil(() => s2.currentState.kind === 'paired');
    const [firstResult, secondResult] = await Promise.all([first, second]);
    expect(firstResult.ok).toBe(false);
    expect(secondResult.ok).toBe(true);
    // Store final = credencial de S2 (token novo), não o misto da antiga.
    expect(await loadCredentials(base)).toEqual({
      baseUrl: `http://127.0.0.1:${mock.port}/api/v1`,
      token: token2,
    });
    // Um hit por loop no servidor.
    const healthCalls = mock.requests.filter((req) => req.url === '/api/v1/health');
    expect(healthCalls).toHaveLength(2);
  });

  it('stop durante o save + start imediato + loop novo que não salva: a credencial anterior volta ao store', async () => {
    // B1-R7 (rodada 7): com credencial anterior P no store, o loop obsoleto
    // gravava N sem rollback (a checagem pós-save era só `this.stopped`, que
    // o start() imediato já havia zerado) e o loop novo — que não salva
    // porque o handshake atrasa — deixava N órfão: P se perdia e o restore
    // futuro reconectava à sessão cancelada. Com `stopped || isStale()` na
    // seção crítica, o loop obsoleto rollbacka para P.
    mock = await startMockGateway({
      'GET /health': { delayMs: 250, body: { status: 'ok' } },
      'GET /info': OK_INFO,
    });
    const previousUrl = 'http://10.9.9.9:9009/api/v1';
    const previousToken = 'd'.repeat(64);
    const base = memoryStore({
      [SECURE_KEY_BASE_URL]: previousUrl,
      [SECURE_KEY_TOKEN]: previousToken,
    });
    const states: PairingState['kind'][] = [];
    // Save controlável: o primeiro setItemAsync (loop antigo) segura até o
    // teste disparar stop()+start() e liberar — simula Keystore lenta.
    let signalStarted: () => void = () => undefined;
    let releaseFirstSave: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      signalStarted = resolve;
    });
    const released = new Promise<void>((resolve) => {
      releaseFirstSave = resolve;
    });
    let firstSave = false;
    const store: SecureStoreLike = {
      getItemAsync: (key) => base.getItemAsync(key),
      setItemAsync: async (key, value) => {
        if (!firstSave) {
          firstSave = true;
          signalStarted();
          await released;
        }
        await base.setItemAsync(key, value);
      },
      deleteItemAsync: (key) => base.deleteItemAsync(key),
    };
    const session = connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      store,
      onState: (state) => states.push(state.kind),
    });
    const first = session.start();
    await started; // loop antigo dentro do save (Keystore lenta)
    session.stop();
    const second = session.start(); // loop novo: /health atrasa 250ms
    releaseFirstSave(); // loop antigo volta obsoleto → rollback para P
    // O loop novo ainda está no handshake atrasado: stop final antes do save.
    await waitUntil(() =>
      mock.requests.filter((req) => req.url === '/api/v1/health').length >= 2,
    );
    session.stop();
    const [firstResult, secondResult] = await Promise.all([first, second]);
    // Nenhum dos dois loops pareia: o cancelamento vale para ambos.
    expect(firstResult.ok).toBe(false);
    expect(secondResult.ok).toBe(false);
    expect(session.currentState.kind).toBe('stopped');
    expect(states).toEqual(['pairing', 'stopped', 'pairing', 'stopped']);
    // A credencial cancelada (N) não ficou órfã: o store voltou para P.
    expect(await loadCredentials(base)).toEqual({
      baseUrl: previousUrl,
      token: previousToken,
    });
  });
});

describe('restorePairing / forgetPairing', () => {
  let mock: MockGateway;

  afterEach(async () => {
    await mock?.close();
  });

  it('restaura do SecureStore e pareia de novo', async () => {
    mock = await startMockGateway({ 'GET /health': OK_HEALTH, 'GET /info': OK_INFO });
    const store = memoryStore();
    await connectPairing({
      input: `127.0.0.1:${mock.port}`,
      token: TOKEN,
      fetchImpl: nodeFetchAdapter(),
      store,
    }).start();
    const session = await restorePairing({ store, fetchImpl: nodeFetchAdapter(), persist: false });
    expect(session).not.toBeNull();
    const result = await session?.start();
    expect(result?.ok).toBe(true);
  });

  it('stop() durante o save pós-restart não apaga a credencial válida já salva', async () => {
    // B1-R3 (rodada 3): o rollback antigo chamava clearCredentials e apagava
    // a credencial que veio do próprio store — o usuário redigitava o token
    // de 64 hex no próximo restart. Com snapshot/restore, o valor anterior
    // volta ao store.
    mock = await startMockGateway({ 'GET /health': OK_HEALTH, 'GET /info': OK_INFO });
    const baseUrl = `http://127.0.0.1:${mock.port}/api/v1`;
    const base = memoryStore({ [SECURE_KEY_BASE_URL]: baseUrl, [SECURE_KEY_TOKEN]: TOKEN });
    const states: PairingState['kind'][] = [];
    // Save controlável: stop() chega no meio do setItemAsync (no aparelho o
    // Keystore é assíncrono — desmontar tela / app em background).
    const holder: { session: PairingSession | null } = { session: null };
    const store: SecureStoreLike = {
      getItemAsync: (key) => base.getItemAsync(key),
      setItemAsync: async (key, value) => {
        await base.setItemAsync(key, value);
        holder.session?.stop();
      },
      deleteItemAsync: (key) => base.deleteItemAsync(key),
    };
    const session = await restorePairing({
      store,
      fetchImpl: nodeFetchAdapter(),
      onState: (state) => states.push(state.kind),
    });
    expect(session).not.toBeNull();
    holder.session = session;
    await session?.start();
    expect(session?.currentState.kind).toBe('stopped');
    expect(states).toEqual(['pairing', 'stopped']);
    // A credencial pré-existente sobrevive ao rollback (antes era apagada).
    expect(await loadCredentials(base)).toEqual({ baseUrl, token: TOKEN });
  });

  it('sem credenciais salvas → null', async () => {
    const session = await restorePairing({ store: memoryStore() });
    expect(session).toBeNull();
  });

  it('forgetPairing apaga as credenciais', async () => {
    const store = memoryStore({ [SECURE_KEY_BASE_URL]: 'http://h:1/api/v1', [SECURE_KEY_TOKEN]: TOKEN });
    await forgetPairing(store);
    expect(store.dump()).toEqual({});
  });
});