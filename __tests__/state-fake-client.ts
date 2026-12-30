/**
 * Fake de DomainApiClient para os testes da camada de estado: registra
 * cada chamada e devolve respostas configuráveis. Não é suite de
 * teste (o testMatch do jest só coleta *.test.ts).
 */
import type {
  CatalogQuery,
  CatalogResponse,
  Job,
  MediaItem,
  PutHistoryBody,
  PutHistoryResponse,
  SetFavoriteBody,
} from '../src/api';
import type { DomainApiClient } from '../src/state';

/** MediaItem de conveniência para fixtures. */
export function mediaItem(overrides: Partial<MediaItem> & { id: string }): MediaItem {
  return {
    sourceId: 'src-1',
    title: `Item ${overrides.id}`,
    streamUrl: `http://media.local/${encodeURIComponent(overrides.id)}`,
    category: 'movie',
    groupTitle: 'Grupo',
    isFavorite: false,
    ...overrides,
  };
}

export interface FakeClientConfig {
  catalog?: (query: CatalogQuery) => CatalogResponse;
  favorite?: (id: string, body: SetFavoriteBody) => MediaItem;
  history?: (id: string, body: PutHistoryBody) => PutHistoryResponse;
  sync?: (sourceId: string) => Job;
  /** Respostas de getJob em ordem; depois da última, repete a última. */
  jobs?: Job[];
}

export class FakeClient implements DomainApiClient {
  readonly listCatalogCalls: CatalogQuery[] = [];
  readonly setFavoriteCalls: { id: string; body: SetFavoriteBody }[] = [];
  readonly putHistoryCalls: { id: string; body: PutHistoryBody }[] = [];
  readonly syncSourceCalls: string[] = [];
  readonly getJobCalls: string[] = [];
  private readonly config: FakeClientConfig;

  constructor(config: FakeClientConfig = {}) {
    this.config = config;
  }

  async listCatalog(query: CatalogQuery = {}): Promise<CatalogResponse> {
    this.listCatalogCalls.push(query);
    if (this.config.catalog) return this.config.catalog(query);
    return { items: [], total: 0, offset: 0, limit: 50 };
  }

  async setFavorite(id: string, body: SetFavoriteBody): Promise<MediaItem> {
    this.setFavoriteCalls.push({ id, body });
    if (this.config.favorite) return this.config.favorite(id, body);
    return mediaItem({ id, isFavorite: body.favorite });
  }

  async putHistory(id: string, body: PutHistoryBody): Promise<PutHistoryResponse> {
    this.putHistoryCalls.push({ id, body });
    if (this.config.history) return this.config.history(id, body);
    return { id, lastWatchedAt: body.lastWatchedAt, lastPositionSec: body.lastPositionSec };
  }

  async syncSource(sourceId: string): Promise<Job> {
    this.syncSourceCalls.push(sourceId);
    if (this.config.sync) return this.config.sync(sourceId);
    return { id: `job-${sourceId}`, sourceId, state: 'queued' };
  }

  async getJob(id: string): Promise<Job> {
    this.getJobCalls.push(id);
    const jobs = this.config.jobs;
    if (jobs && jobs.length > 0) {
      const index = Math.min(this.getJobCalls.length - 1, jobs.length - 1);
      return jobs[index];
    }
    return { id, state: 'done' };
  }
}