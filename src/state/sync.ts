/**
 * Sync manual (M7-06): POST /sources/:id/sync (202, job aceito) +
 * polling de GET /jobs/:id até o job terminar. Cada poll emite um
 * SyncProgress (estado + progresso 0..1 + itemCount) via onProgress —
 * é o que a UI exibe enquanto o sync roda. Ao terminar com sucesso,
 * invalida o cache (catálogo/grupos/fontes ficam obsoletos).
 *
 * Intervalo, prazo e sleep são injetáveis para os testes controlarem
 * o loop sem timers reais.
 */
import { ApiError } from '../api';
import type { Job, JobState } from '../api';
import type { StateCache } from './cache';
import type { DomainApiClient } from './port';

/** Progresso de um job de sync, pronto para exibição. */
export interface SyncProgress {
  jobId: string;
  state: JobState;
  /** 0..1 durante `running`; null nos demais estados. */
  progress: number | null;
  itemCount?: number;
  error?: string | null;
}

export interface SyncCallOptions {
  /** Intervalo entre polls em ms (default 1000). */
  pollIntervalMs?: number;
  /** Prazo total do acompanhamento em ms (default 120000). */
  timeoutMs?: number;
  /** Callback de progresso — chamado a cada poll e no estado final. */
  onProgress?: (progress: SyncProgress) => void;
  /** Sleep injetável (default setTimeout). */
  sleep?: (ms: number) => Promise<void>;
  /** Relógio para o prazo (default Date.now). */
  now?: () => number;
}

/** Intervalo padrão entre polls do job. */
export const DEFAULT_POLL_INTERVAL_MS = 1_000;

/** Prazo padrão do acompanhamento de um job. */
export const DEFAULT_SYNC_TIMEOUT_MS = 120_000;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export class SyncService {
  private readonly client: DomainApiClient;
  private readonly cache: StateCache;
  /** Último progresso visto por job (a UI consulta sem assinar). */
  private readonly lastProgress = new Map<string, SyncProgress>();

  constructor(client: DomainApiClient, cache: StateCache) {
    this.client = client;
    this.cache = cache;
  }

  /** Dispara o sync da fonte e acompanha o job até terminar. */
  async start(sourceId: string, options: SyncCallOptions = {}): Promise<Job> {
    const job = await this.client.syncSource(sourceId);
    return this.track(job, options);
  }

  /** Acompanha um job já disparado até `done`/`error`. */
  async track(initial: Job, options: SyncCallOptions = {}): Promise<Job> {
    const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    const timeoutMs = options.timeoutMs ?? DEFAULT_SYNC_TIMEOUT_MS;
    const sleep = options.sleep ?? defaultSleep;
    const now = options.now ?? (() => Date.now());
    const startedAt = now();
    let job = initial;
    for (;;) {
      this.emit(job, options.onProgress);
      if (job.state === 'done') {
        this.cache.invalidate(); // catálogo/grupos/fontes obsoletos após sync
        return job;
      }
      if (job.state === 'error') {
        throw new ApiError('internal', job.error ?? `sync falhou (job ${job.id})`, 0);
      }
      if (now() - startedAt >= timeoutMs) {
        throw new ApiError('internal', `sync excedeu ${timeoutMs}ms (job ${job.id} ${job.state})`, 0);
      }
      await sleep(pollIntervalMs);
      job = await this.client.getJob(job.id);
    }
  }

  /** Último progresso conhecido do job (undefined se nunca observado). */
  progress(jobId: string): SyncProgress | undefined {
    return this.lastProgress.get(jobId);
  }

  private emit(job: Job, onProgress?: (progress: SyncProgress) => void): void {
    const progress: SyncProgress = {
      jobId: job.id,
      state: job.state,
      progress: job.state === 'running' ? (job.progress ?? null) : null,
      itemCount: job.itemCount,
      error: job.error,
    };
    this.lastProgress.set(job.id, progress);
    onProgress?.(progress);
  }
}