/**
 * Sessão de pareamento com reconexão automática e backoff (M7-03).
 *
 * Máquina de estados: idle → pairing → (paired | retrying… | failed |
 * stopped).
 *
 * - Handshake OK → `paired` e persistência das credenciais no SecureStore
 *   (a menos que `persist: false`).
 * - `unreachable`/`server_error` → retry com backoff exponencial
 *   (default 1s × 2, teto 30s) com jitter de 50–100% do intervalo —
 *   vários aparelhos na LAN não batem no gateway no mesmo instante.
 * - `invalid_token` → `failed` terminal: token errado não se conserta
 *   sozinho; a UI volta para o formulário de pareamento.
 * - `stop()` cancela o timer pendente e interrompe o loop.
 *
 * `sleep`, `random` e o cliente são injetáveis — os testes controlam o
 * relógio e o jitter sem fake timers.
 */
import { ApiError, createApiClient, type FetchLike, type Info, type M3uDeckApiClient } from '../api';
import { handshake } from './handshake';
import type { HandshakeFailureReason, HandshakeResult } from './handshake';
import { parsePairingInput } from './input';
import { clearCredentials, loadCredentials, saveCredentials } from './storage';
import type { GatewayCredentials, SecureStoreLike } from './storage';

export interface BackoffConfig {
  /** Atraso do primeiro retry (ms). Default 1000. */
  baseDelayMs: number;
  /** Multiplicador por tentativa. Default 2. */
  factor: number;
  /** Teto do atraso (ms). Default 30000. */
  maxDelayMs: number;
}

export const DEFAULT_BACKOFF: BackoffConfig = {
  baseDelayMs: 1_000,
  factor: 2,
  maxDelayMs: 30_000,
};

export type PairingState =
  | { kind: 'idle' }
  | { kind: 'pairing' }
  | { kind: 'paired'; info: Info }
  | { kind: 'retrying'; attempt: number; delayMs: number; reason: HandshakeFailureReason }
  | { kind: 'failed'; reason: 'invalid_token'; error: ApiError }
  | { kind: 'stopped' };

export interface PairingSessionOptions {
  client: M3uDeckApiClient;
  /** Credenciais a persistir após o primeiro handshake OK (default: sim). */
  credentials?: GatewayCredentials;
  persist?: boolean;
  store?: SecureStoreLike;
  onState?: (state: PairingState) => void;
  backoff?: Partial<BackoffConfig>;
  /** Fonte de jitter do retry; default Math.random (1 = atraso cheio). */
  random?: () => number;
  /** Aguarda o atraso do retry; default setTimeout. */
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export class PairingSession {
  private state: PairingState = { kind: 'idle' };
  private attempt = 0;
  private stopped = false;
  private preStopped = false;
  /**
   * Token de geração: cada start() incrementa e conferido depois de cada
   * await. Um loop antigo volta de um await obsoleto (stop()+start()
   * imediato, StrictMode, foreground/background) e sai sem tocar o estado —
   * dois loops nunca rodam juntos.
   */
  private generation = 0;
  private stopWaiters = new Set<() => void>();
  /**
   * Rollback em voo (stop() durante o save): o loop novo o aguarda antes do
   * próprio snapshot/save, para que um rollback atrasado não apague o
   * pareamento novo (B1-R5 — start() durante o rollback).
   */
  private pendingRollback: Promise<void> | null = null;
  private readonly options: PairingSessionOptions;
  private readonly backoff: BackoffConfig;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly random: () => number;

  constructor(options: PairingSessionOptions) {
    this.options = options;
    this.backoff = { ...DEFAULT_BACKOFF, ...options.backoff };
    this.sleep = options.sleep ?? defaultSleep;
    this.random = options.random ?? Math.random;
  }

  get currentState(): PairingState {
    return this.state;
  }

  get attemptCount(): number {
    return this.attempt;
  }

  private setState(state: PairingState): void {
    this.state = state;
    this.options.onState?.(state);
  }

  private nextDelayMs(): number {
    const exponential = Math.min(
      this.backoff.maxDelayMs,
      this.backoff.baseDelayMs * Math.pow(this.backoff.factor, this.attempt - 1),
    );
    // Jitter entre 50% e 100% do backoff exponencial.
    return Math.round(exponential * (0.5 + 0.5 * this.random()));
  }

  /**
   * Dorme `ms` usando o sleep injetado (testes controlam o relógio) ou é
   * interrompido por stop(); resolve true se dormiu tudo, false se parou.
   */
  private sleepOrStop(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (slept: boolean) => {
        if (settled) return;
        settled = true;
        this.stopWaiters.delete(wake);
        resolve(slept);
      };
      const wake = () => finish(false);
      this.stopWaiters.add(wake);
      void Promise.resolve(this.sleep(ms)).then(() => finish(true));
    });
  }

  /** Interrompe a sessão: cancela retry pendente e trava em `stopped`. */
  stop(): void {
    if (this.state.kind === 'stopped') return;
    // stop() antes do primeiro start() cancela a sessão: start() não roda.
    if (this.state.kind === 'idle') this.preStopped = true;
    this.stopped = true;
    // Invalida o loop em voo: o próximo checkpoint de geração sai limpo.
    this.generation += 1;
    for (const wake of this.stopWaiters) wake();
    this.stopWaiters.clear();
    this.setState({ kind: 'stopped' });
  }

  private stoppedResult(last: HandshakeResult | null): HandshakeResult {
    return last ?? {
      ok: false,
      reason: 'unreachable',
      error: new ApiError('internal', 'sessão parada antes do primeiro handshake', 0),
    };
  }

  /**
   * Roda o handshake e mantém a reconexão até parear, falhar de forma
   * terminal (token inválido) ou ser parada. Resolve com o último
   * resultado do handshake.
   */
  async start(): Promise<HandshakeResult> {
    if (this.preStopped) {
      this.setState({ kind: 'stopped' });
      return this.stoppedResult(null);
    }
    // Geração desta execução: todo await seguinte confere `isStale()` — um
    // loop antigo (stop()+start() imediato) sai sem tocar o estado novo.
    const generation = ++this.generation;
    const isStale = (): boolean => generation !== this.generation;
    this.stopped = false;
    // Restart da mesma sessão recomeça o backoff do zero.
    this.attempt = 0;
    let last: HandshakeResult | null = null;
    let stale = false;
    for (;;) {
      if (this.stopped) break;
      this.setState({ kind: 'pairing' });
      const result = await handshake(this.options.client);
      if (isStale()) {
        // Loop obsoleto: nem registra o resultado — quem cancelou não
        // reporta handshake.
        stale = true;
        break;
      }
      last = result;
      if (this.stopped) break;
      if (result.ok) {
        const { credentials, persist, store } = this.options;
        // Persiste ANTES de emitir `paired`: se o save falhar, a UI não
        // pode ter já mostrado "pareado".
        if (persist !== false && credentials && !this.stopped) {
          // Aguarda um rollback pendente de loop anterior antes de tocar o
          // store: senão o rollback atrasado (Keystore lenta) sobrescreve o
          // pareamento novo depois de `paired` (B1-R5).
          const pending = this.pendingRollback;
          if (pending) {
            await pending;
            if (isStale()) {
              stale = true;
              break;
            }
          }
          // Snapshot do que já estava no store: o rollback devolve o valor
          // anterior em vez de apagar um pareamento válido (caminho do
          // restorePairing, onde a credencial veio do próprio store).
          const previous = await loadCredentials(store).catch(() => null);
          if (isStale()) {
            stale = true;
            break;
          }
          await saveCredentials(credentials, store);
          // stop() pode chegar durante o save (no aparelho o Keystore é
          // assíncrono): reverter para honrar "stop() trava em stopped" —
          // credencial de sessão cancelada não fica órfã, e a anterior volta.
          // Só quando `this.stopped`: um loop obsoleto (stop()+start()) não
          // toca o store — o loop novo é o dono e já pode ter gravado e
          // emitido `paired`; rollback aqui apagaria o pareamento novo.
          if (this.stopped) {
            const rollback = previous
              ? saveCredentials(previous, store).catch(() => undefined)
              : clearCredentials(store).catch(() => undefined);
            // Serializa o rollback: o loop novo o aguarda antes do próprio
            // snapshot/save — um rollback atrasado não apaga o store do novo
            // dono (B1-R5).
            this.pendingRollback = rollback;
            await rollback;
          }
        }
        // Re-checa após o await: stop() durante o save não termina em paired.
        if (this.stopped || isStale()) {
          stale = isStale();
          break;
        }
        this.setState({ kind: 'paired', info: result.info });
        return result;
      }
      if (result.reason === 'invalid_token') {
        this.setState({ kind: 'failed', reason: 'invalid_token', error: result.error });
        return result;
      }
      this.attempt += 1;
      const delayMs = this.nextDelayMs();
      this.setState({ kind: 'retrying', attempt: this.attempt, delayMs, reason: result.reason });
      const slept = await this.sleepOrStop(delayMs);
      if (isStale()) {
        stale = true;
        break;
      }
      if (!slept || this.stopped) break;
    }
    // Loop obsoleto (nova geração assumiu): não emite `stopped` — o estado
    // pertence ao loop novo — e não reporta handshake (quem cancelou sai
    // com o resultado de parada). Stop normal já emitiu; não emite duas vezes.
    if (!stale && this.state.kind !== 'stopped') this.setState({ kind: 'stopped' });
    return stale ? this.stoppedResult(null) : this.stoppedResult(last);
  }
}

export interface ConnectPairingOptions
  extends Omit<PairingSessionOptions, 'client' | 'credentials'> {
  /** `host:porta` ou URI `m3udeck://host:porta` com token de 64 hex */
  input: string;
  /** Token em campo separado (entrada manual); ignorado quando o input é QR. */
  token?: string;
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}

/**
 * Caminho alto do pareamento manual/QR: valida a entrada, monta o cliente
 * v1 e devolve a sessão pronta para `start()`.
 */
export function connectPairing(options: ConnectPairingOptions): PairingSession {
  const { input, token, timeoutMs, fetchImpl, ...sessionOptions } = options;
  const { baseUrl, token: pairingToken } = parsePairingInput(input, token);
  const client = createApiClient({ baseUrl, token: pairingToken, timeoutMs, fetchImpl });
  return new PairingSession({
    ...sessionOptions,
    client,
    credentials: { baseUrl, token: pairingToken },
  });
}

export interface RestorePairingOptions
  extends Omit<PairingSessionOptions, 'client' | 'credentials'> {
  timeoutMs?: number;
  fetchImpl?: FetchLike;
}

/**
 * Reconexão após restart do app: lê as credenciais do SecureStore e devolve
 * a sessão pronta para `start()`, ou null quando não há pareamento salvo
 * (ou o salvo está corrompido — já auto-curado por loadCredentials).
 */
export async function restorePairing(
  options: RestorePairingOptions = {},
): Promise<PairingSession | null> {
  const credentials = await loadCredentials(options.store);
  if (!credentials) return null;
  const client = createApiClient({
    baseUrl: credentials.baseUrl,
    token: credentials.token,
    timeoutMs: options.timeoutMs,
    fetchImpl: options.fetchImpl,
  });
  return new PairingSession({ ...options, client, credentials });
}

/** Despareamento: apaga as credenciais persistidas. */
export async function forgetPairing(store?: SecureStoreLike): Promise<void> {
  await clearCredentials(store);
}