/**
 * Histórico / continuar assistindo (M7-06).
 *
 * Escrita via PUT /history/:id (lastWatchedAt + lastPositionSec).
 * Leitura de "recentes" via GET /catalog?recentOnly=true — o snapshot
 * v1 não tem GET /history; o catálogo projeta lastWatchedAt e
 * lastPositionSec por item. A camada guarda a última posição por item
 * (para o player retomar) e invalida as páginas de catálogo após cada
 * escrita.
 */
import type { CatalogQuery, CatalogResponse, PutHistoryResponse } from '../api';
import type { StateCache } from './cache';
import { CATALOG_CACHE_PREFIX, cacheKey } from './cache';
import type { DomainApiClient } from './port';

export interface HistoryEntry {
  lastWatchedAt: string;
  lastPositionSec?: number;
}

export interface HistoryServiceOptions {
  /** Relógio para o lastWatchedAt (default: atual). */
  now?: () => Date;
}

export class HistoryService {
  private readonly client: DomainApiClient;
  private readonly cache: StateCache;
  private readonly now: () => Date;
  private readonly entries = new Map<string, HistoryEntry>();

  constructor(client: DomainApiClient, cache: StateCache, options: HistoryServiceOptions = {}) {
    this.client = client;
    this.cache = cache;
    this.now = options.now ?? (() => new Date());
  }

  /**
   * Registra a última reprodução do item. `lastPositionSec` é opcional
   * (streams ao vivo não têm posição); o corpo segue PutHistoryBody do
   * contrato v1.
   */
  async record(id: string, lastPositionSec?: number): Promise<PutHistoryResponse> {
    const lastWatchedAt = this.now().toISOString();
    const response = await this.client.putHistory(id, {
      lastWatchedAt,
      ...(lastPositionSec !== undefined ? { lastPositionSec } : {}),
    });
    this.entries.set(id, {
      lastWatchedAt: response.lastWatchedAt ?? lastWatchedAt,
      lastPositionSec: response.lastPositionSec ?? lastPositionSec,
    });
    this.cache.invalidate(CATALOG_CACHE_PREFIX);
    return response;
  }

  /** Página de recentes (GET /catalog?recentOnly=true), em cache. */
  async listRecent(query: CatalogQuery = {}): Promise<CatalogResponse> {
    const key = cacheKey('catalog', { ...query, recentOnly: true });
    const cached = this.cache.get<CatalogResponse>(key);
    if (cached !== undefined) return cached;
    const response = await this.client.listCatalog({ ...query, recentOnly: true });
    this.cache.set(key, response);
    return response;
  }

  /** Última posição conhecida do item (para retomar no player). */
  lastPosition(id: string): number | undefined {
    return this.entries.get(id)?.lastPositionSec;
  }

  /** Entrada de histórico conhecida do item. */
  entry(id: string): HistoryEntry | undefined {
    return this.entries.get(id);
  }
}