/**
 * Cache local leve da camada de estado de domínio (M7-06).
 *
 * Chave → valor com TTL e invalidação por prefixo. O clock é injetável
 * para que os testes controlem a expiração sem timers reais. As chaves
 * de catálogo são determinísticas (ver cacheKey), então a mesma consulta
 * sempre bate na mesma entrada.
 */

/** Relógio injetável (default Date.now). */
export interface CacheClock {
  now(): number;
}

interface CacheEntry {
  value: unknown;
  expiresAt: number;
}

export interface StateCacheOptions {
  /** TTL padrão dos registros em ms (default 60000). */
  defaultTtlMs?: number;
  clock?: CacheClock;
}

/** TTL padrão dos registros do cache. */
export const DEFAULT_CACHE_TTL_MS = 60_000;

/**
 * Prefixo de invalidação das páginas de catálogo. Favoritos e recentes
 * são páginas de catálogo (favoritesOnly/recentOnly), então uma única
 * prefixo as cobre — e toda mudança de favorito/histórico as obsoleta.
 */
export const CATALOG_CACHE_PREFIX = 'catalog:';

export class StateCache {
  private readonly entries = new Map<string, CacheEntry>();
  private readonly defaultTtlMs: number;
  private readonly clock: CacheClock;

  constructor(options: StateCacheOptions = {}) {
    this.defaultTtlMs = options.defaultTtlMs ?? DEFAULT_CACHE_TTL_MS;
    this.clock = options.clock ?? { now: () => Date.now() };
  }

  get<T>(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (entry === undefined) return undefined;
    if (entry.expiresAt <= this.clock.now()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value as T;
  }

  set<T>(key: string, value: T, ttlMs?: number): void {
    const ttl = ttlMs ?? this.defaultTtlMs;
    this.entries.set(key, { value, expiresAt: this.clock.now() + ttl });
  }

  has(key: string): boolean {
    return this.get(key) !== undefined;
  }

  /**
   * Remove as chaves que começam com `prefix` (ou todas, sem prefixo)
   * e devolve quantas removeu.
   */
  invalidate(prefix?: string): number {
    let removed = 0;
    for (const key of this.entries.keys()) {
      if (prefix === undefined || key.startsWith(prefix)) {
        this.entries.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

/**
 * Chave determinística: prefixo + pares chave=valor ordenados e
 * serializados (undefined omitido), para que a mesma consulta bata na
 * mesma entrada independentemente da ordem das propriedades.
 */
export function cacheKey(prefix: string, params: Record<string, unknown>): string {
  const pairs = Object.entries(params)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`);
  return pairs.length > 0 ? `${prefix}:${pairs.join('&')}` : prefix;
}