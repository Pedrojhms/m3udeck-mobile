/**
 * Porta HTTP que a camada de estado consome do SDK — subconjunto
 * estrutural de M3uDeckApiClient (src/api), satisfeito por ele sem
 * import circular. Testes unitários podem implementar fakes.
 */
import type {
  CatalogQuery,
  CatalogResponse,
  Job,
  MediaItem,
  PutHistoryBody,
  PutHistoryResponse,
  SetFavoriteBody,
} from '../api';

export interface DomainApiClient {
  listCatalog(query?: CatalogQuery): Promise<CatalogResponse>;
  setFavorite(id: string, body: SetFavoriteBody): Promise<MediaItem>;
  putHistory(id: string, body: PutHistoryBody): Promise<PutHistoryResponse>;
  syncSource(id: string): Promise<Job>;
  getJob(id: string): Promise<Job>;
}