/**
 * Estado de domínio (M7-06): favoritos + histórico + sync manual sobre
 * um único cliente SDK e um cache leve compartilhado. A invalidação é
 * cruzada: mudança de favorito ou escrita de histórico obsoletam as
 * páginas de catálogo; sync concluído limpa tudo.
 */
import { StateCache, type CacheClock } from './cache';
import { FavoritesService } from './favorites';
import { HistoryService } from './history';
import type { DomainApiClient } from './port';
import { SyncService } from './sync';

export interface DomainStateOptions {
  /** Cache compartilhado (default: novo StateCache). */
  cache?: StateCache;
  /** Relógio do cache (default Date.now). */
  clock?: CacheClock;
  /** Relógio do lastWatchedAt do histórico (default: atual). */
  now?: () => Date;
}

export class DomainState {
  readonly cache: StateCache;
  readonly favorites: FavoritesService;
  readonly history: HistoryService;
  readonly sync: SyncService;

  constructor(client: DomainApiClient, options: DomainStateOptions = {}) {
    this.cache = options.cache ?? new StateCache({ clock: options.clock });
    this.favorites = new FavoritesService(client, this.cache);
    this.history = new HistoryService(client, this.cache, { now: options.now });
    this.sync = new SyncService(client, this.cache);
  }

  /** Descarta todo o cache local (ex.: troca de fonte/gateway pareado). */
  invalidateAll(): void {
    this.cache.clear();
  }
}

/** Fábrica conveniente da camada de estado. */
export function createDomainState(
  client: DomainApiClient,
  options?: DomainStateOptions,
): DomainState {
  return new DomainState(client, options);
}