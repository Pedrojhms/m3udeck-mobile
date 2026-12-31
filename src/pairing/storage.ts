/**
 * Persistência das credenciais de pareamento em expo-secure-store (M7-03).
 *
 * Regra do card: o token NUNCA vai para AsyncStorage nem para logs — só
 * para o SecureStore (Keychain no iOS, Keystore no Android) e para o
 * header `Authorization` em runtime. Este módulo é o único ponto que
 * toca o SecureStore; o resto do app recebe credenciais por injeção.
 *
 * A superfície é injetável (`SecureStoreLike`) para os testes rodarem com
 * um store em memória sem mockar o módulo nativo.
 *
 * Lock por store: toda operação (save/load/clear) e toda seção crítica
 * composta (snapshot+save+rollback da sessão) encadeia numa fila de
 * promises por instância de store (WeakMap). Uma operação atrasada —
 * rollback de loop/sessão antiga com Keystore lenta — termina antes de
 * qualquer outra tocar o store, mesmo entre instâncias diferentes
 * (B1-R6a) e entre loops da mesma sessão (B1-R6b).
 */
import * as SecureStore from 'expo-secure-store';
import { TOKEN_PATTERN } from './input';

// Chaves ASCII puras: o expo-secure-store valida com /^[\w.-]+$/
// (ensureValidKey) e lança em qualquer outro caractere — no aparelho,
// uma chave com U+2026 faria saveCredentials estourar e restorePairing
// nunca encontrar a credencial.
export const SECURE_KEY_BASE_URL = 'm3udeck.gateway.baseUrl';
export const SECURE_KEY_TOKEN = 'm3udeck.gateway.token';

export interface GatewayCredentials {
  /** baseUrl completa da API v1, ex. `http://192.168.0.10:8787/api/v1`. */
  baseUrl: string;
  /** Token Bearer de 64 hex — só em memória/SecureStore, nunca em log. */
  token: string;
}

/** Superfície mínima do SecureStore consumida por este módulo. */
export interface SecureStoreLike {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const defaultStore: SecureStoreLike = {
  getItemAsync: (key) => SecureStore.getItemAsync(key),
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value),
  deleteItemAsync: (key) => SecureStore.deleteItemAsync(key),
};

function isValidCredentials(value: { baseUrl: string; token: string }): boolean {
  return (
    /^https?:\/\/\S+$/i.test(value.baseUrl) &&
    typeof value.token === 'string' &&
    TOKEN_PATTERN.test(value.token)
  );
}

// ---------------------------------------------------------------------------
// Lock por store: fila de promises por instância de SecureStoreLike.
// ---------------------------------------------------------------------------

const storeLocks = new WeakMap<SecureStoreLike, Promise<void>>();

/**
 * Encadeia `op` na fila do store. A falha da operação anterior não trava a
 * fila (o próximo entra de qualquer forma — o store pode ficar
 * parcialmente escrito, é o comportamento já registrado de save
 * incompleto).
 */
function enqueue<T>(store: SecureStoreLike, op: () => Promise<T>): Promise<T> {
  const previous = storeLocks.get(store) ?? Promise.resolve();
  const result = previous.then(op, op);
  const tail = result.then(
    () => undefined,
    () => undefined,
  );
  storeLocks.set(store, tail);
  return result;
}

/** Operações cruas — só dentro do lock (nunca reencadeiam). */
async function rawLoad(store: SecureStoreLike): Promise<GatewayCredentials | null> {
  const [baseUrl, token] = await Promise.all([
    store.getItemAsync(SECURE_KEY_BASE_URL),
    store.getItemAsync(SECURE_KEY_TOKEN),
  ]);
  if (baseUrl === null || token === null) return null;
  if (!isValidCredentials({ baseUrl, token })) {
    await rawClear(store);
    return null;
  }
  return { baseUrl, token };
}

async function rawSave(credentials: GatewayCredentials, store: SecureStoreLike): Promise<void> {
  if (!isValidCredentials(credentials)) {
    throw new Error('credenciais inválidas para persistir (baseUrl http(s) + token 64 hex)');
  }
  await store.setItemAsync(SECURE_KEY_BASE_URL, credentials.baseUrl);
  await store.setItemAsync(SECURE_KEY_TOKEN, credentials.token);
}

async function rawClear(store: SecureStoreLike): Promise<void> {
  await Promise.all([
    store.deleteItemAsync(SECURE_KEY_BASE_URL),
    store.deleteItemAsync(SECURE_KEY_TOKEN),
  ]);
}

/**
 * Seção crítica atômica por store: `fn` roda inteira dentro do lock, com
 * operações cruas (`io`) que não reencadeiam. A sessão de pareamento usa
 * para snapshot+save+rollback num só bloco — nenhum outro save/load/clear
 * (da mesma sessão ou de outra instância no mesmo store) intercala.
 */
export interface StoreIO {
  load(): Promise<GatewayCredentials | null>;
  save(credentials: GatewayCredentials): Promise<void>;
  clear(): Promise<void>;
}

export function withStoreLock<T>(
  store: SecureStoreLike = defaultStore,
  fn: (io: StoreIO) => Promise<T>,
): Promise<T> {
  const io: StoreIO = {
    load: () => rawLoad(store),
    save: (credentials) => rawSave(credentials, store),
    clear: () => rawClear(store),
  };
  return enqueue(store, () => fn(io));
}

/** Grava as credenciais (valida antes: nada corrompido entra no store). */
export async function saveCredentials(
  credentials: GatewayCredentials,
  store: SecureStoreLike = defaultStore,
): Promise<void> {
  await enqueue(store, () => rawSave(credentials, store));
}

/**
 * Lê as credenciais persistidas. Ausentes → null. Corrompidas (token fora
 * do shape de 64 hex, baseUrl não-http) → auto-cura: apaga e devolve
 * null, no mesmo espírito do gateway que substitui token corrompido.
 */
export async function loadCredentials(
  store: SecureStoreLike = defaultStore,
): Promise<GatewayCredentials | null> {
  return enqueue(store, () => rawLoad(store));
}

/** Apaga ambas as chaves (despareamento). */
export async function clearCredentials(store: SecureStoreLike = defaultStore): Promise<void> {
  await enqueue(store, () => rawClear(store));
}