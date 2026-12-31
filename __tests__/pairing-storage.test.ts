/**
 * Testes da persistência em expo-secure-store (M7-03): round-trip, chaves
 * corretas, auto-cura de credenciais corrompidas e a regra do card — o
 * token só vive na chave de token (nada vai para AsyncStorage/log).
 */
import {
  SECURE_KEY_BASE_URL,
  SECURE_KEY_TOKEN,
  clearCredentials,
  loadCredentials,
  saveCredentials,
  withStoreLock,
  type SecureStoreLike,
} from '../src/pairing';

const TOKEN = 'a'.repeat(64);
const BASE_URL = 'http://192.168.0.10:8787/api/v1';

/** Mesma validação de chave do expo-secure-store (SecureStore.js ensureValidKey). */
const SECURE_KEY_PATTERN = /^[\w.-]+$/;

interface MemoryStore extends SecureStoreLike {
  dump(): Record<string, string>;
}

function memoryStore(initial?: Record<string, string>): MemoryStore {
  const map = new Map(Object.entries(initial ?? {}));
  return {
    getItemAsync: async (key) => (map.has(key) ? map.get(key) ?? null : null),
    setItemAsync: async (key, value) => {
      // No aparelho, chave fora do padrão faz o SecureStore lançar — o
      // store em memória precisa reproduzir isso para os testes não
      // mascarem chave inválida.
      if (!SECURE_KEY_PATTERN.test(key)) {
        throw new Error(`Invalid key provided to SecureStore: ${key}`);
      }
      map.set(key, value);
    },
    deleteItemAsync: async (key) => {
      map.delete(key);
    },
    dump: () => Object.fromEntries(map),
  };
}

describe('chaves do SecureStore', () => {
  it('passam na validação /^[\\w.-]+$/ do expo-secure-store e são ASCII puro', () => {
    for (const key of [SECURE_KEY_BASE_URL, SECURE_KEY_TOKEN]) {
      expect(key).toMatch(SECURE_KEY_PATTERN);
      expect(key).toMatch(/^[\x20-\x7e]+$/); // nenhum codepoint não-ASCII
    }
  });
});

describe('saveCredentials / loadCredentials', () => {
  it('round-trip: grava nas duas chaves e lê de volta', async () => {
    const store = memoryStore();
    await saveCredentials({ baseUrl: BASE_URL, token: TOKEN }, store);
    expect(store.dump()).toEqual({
      [SECURE_KEY_BASE_URL]: BASE_URL,
      [SECURE_KEY_TOKEN]: TOKEN,
    });
    await expect(loadCredentials(store)).resolves.toEqual({ baseUrl: BASE_URL, token: TOKEN });
  });

  it('o token só aparece na chave de token (nada vai para outro lugar)', async () => {
    const store = memoryStore();
    await saveCredentials({ baseUrl: BASE_URL, token: TOKEN }, store);
    const entries = Object.entries(store.dump());
    expect(entries).toHaveLength(2);
    for (const [key, value] of entries) {
      if (key === SECURE_KEY_TOKEN) continue;
      expect(value).not.toContain(TOKEN);
    }
  });

  it('store vazio → null', async () => {
    await expect(loadCredentials(memoryStore())).resolves.toBeNull();
  });

  it('só uma das chaves presente → null', async () => {
    await expect(loadCredentials(memoryStore({ [SECURE_KEY_TOKEN]: TOKEN }))).resolves.toBeNull();
    await expect(loadCredentials(memoryStore({ [SECURE_KEY_BASE_URL]: BASE_URL }))).resolves.toBeNull();
  });

  it('recusa persistir credenciais inválidas', async () => {
    const store = memoryStore();
    await expect(saveCredentials({ baseUrl: BASE_URL, token: 'curto' }, store)).rejects.toThrow();
    await expect(saveCredentials({ baseUrl: 'ftp://x/api/v1', token: TOKEN }, store)).rejects.toThrow();
    expect(store.dump()).toEqual({});
  });

  it('auto-cura: token corrompido é apagado e load devolve null', async () => {
    const store = memoryStore({ [SECURE_KEY_BASE_URL]: BASE_URL, [SECURE_KEY_TOKEN]: 'x'.repeat(63) });
    await expect(loadCredentials(store)).resolves.toBeNull();
    expect(store.dump()).toEqual({});
  });

  it('auto-cura: baseUrl corrompido é apagado e load devolve null', async () => {
    const store = memoryStore({ [SECURE_KEY_BASE_URL]: 'javascript:alert(1)', [SECURE_KEY_TOKEN]: TOKEN });
    await expect(loadCredentials(store)).resolves.toBeNull();
    expect(store.dump()).toEqual({});
  });

  it('clearCredentials apaga as duas chaves', async () => {
    const store = memoryStore();
    await saveCredentials({ baseUrl: BASE_URL, token: TOKEN }, store);
    await clearCredentials(store);
    expect(store.dump()).toEqual({});
  });
});

describe('lock por store (withStoreLock)', () => {
  it('operações concorrentes no mesmo store serializam — um save inteiro não intercala no outro', async () => {
    const ops: string[] = [];
    const store: SecureStoreLike = {
      getItemAsync: async (key) => {
        ops.push(`get:${key}`);
        return null;
      },
      setItemAsync: async (key, value) => {
        ops.push(`set:${key}=${value}`);
      },
      deleteItemAsync: async (key) => {
        ops.push(`del:${key}`);
      },
    };
    await Promise.all([
      saveCredentials({ baseUrl: 'http://a:1/api/v1', token: TOKEN }, store),
      saveCredentials({ baseUrl: 'http://b:2/api/v1', token: 'c'.repeat(64) }, store),
    ]);
    // Cada save roda inteiro dentro do seu turno na fila: os 4 sets saem
    // em blocos de 2, nunca intercalados.
    expect(ops).toHaveLength(4);
    expect(ops[0]).toBe(`set:${SECURE_KEY_BASE_URL}=http://a:1/api/v1`);
    expect(ops[1]).toBe(`set:${SECURE_KEY_TOKEN}=${TOKEN}`);
    expect(ops[2]).toBe(`set:${SECURE_KEY_BASE_URL}=http://b:2/api/v1`);
    expect(ops[3]).toBe(`set:${SECURE_KEY_TOKEN}=${'c'.repeat(64)}`);
  });

  it('a seção crítica é atômica: save externo espera a seção inteira terminar', async () => {
    let signalHeld: () => void = () => undefined;
    let releaseHeld: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      signalHeld = resolve;
    });
    const released = new Promise<void>((resolve) => {
      releaseHeld = resolve;
    });
    let firstSet = false;
    const ops: string[] = [];
    const store: SecureStoreLike = {
      getItemAsync: async (key) => {
        ops.push(`get:${key}`);
        return null;
      },
      setItemAsync: async (key, value) => {
        ops.push(`set:${key}`);
        if (!firstSet) {
          firstSet = true;
          signalHeld();
          await released; // Keystore lenta dentro da seção crítica
        }
      },
      deleteItemAsync: async (key) => {
        ops.push(`del:${key}`);
      },
    };
    const section = withStoreLock(store, async (io) => {
      await io.load();
      await io.save({ baseUrl: BASE_URL, token: TOKEN });
    });
    await held; // seção dentro do save, lock segurado
    const external = saveCredentials({ baseUrl: 'http://b:2/api/v1', token: 'c'.repeat(64) }, store);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // O save externo não começou: só as operações da seção existem.
    expect(ops).toEqual([
      `get:${SECURE_KEY_BASE_URL}`,
      `get:${SECURE_KEY_TOKEN}`,
      `set:${SECURE_KEY_BASE_URL}`,
    ]);
    releaseHeld();
    await Promise.all([section, external]);
    // A seção terminou inteira antes do primeiro set externo.
    expect(ops).toEqual([
      `get:${SECURE_KEY_BASE_URL}`,
      `get:${SECURE_KEY_TOKEN}`,
      `set:${SECURE_KEY_BASE_URL}`,
      `set:${SECURE_KEY_TOKEN}`,
      `set:${SECURE_KEY_BASE_URL}`,
      `set:${SECURE_KEY_TOKEN}`,
    ]);
  });

  it('falha dentro da seção não trava a fila do store', async () => {
    const store = memoryStore();
    await expect(
      withStoreLock(store, async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    // Operação seguinte no mesmo store roda normalmente.
    await saveCredentials({ baseUrl: BASE_URL, token: TOKEN }, store);
    expect(store.dump()).toEqual({
      [SECURE_KEY_BASE_URL]: BASE_URL,
      [SECURE_KEY_TOKEN]: TOKEN,
    });
  });
});