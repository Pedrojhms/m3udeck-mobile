/**
 * Favoritos (M7-06): camada de estado sobre o SDK v1.
 *
 * POST /catalog/:id/favorite é idempotente no contrato — definir o
 * mesmo valor duas vezes produz o mesmo estado. A camada mantém um
 * conjunto local de ids favoritos (para toggle e consulta síncrona) e
 * invalida as páginas de catálogo em cache depois de cada mudança,
 * pois o campo isFavorite delas fica obsoleto.
 */
import type { CatalogQuery, CatalogResponse, MediaItem } from '../api';
import type { StateCache } from './cache';
import { CATALOG_CACHE_PREFIX, cacheKey } from './cache';
import type { DomainApiClient } from './port';

export class FavoritesService {
  private readonly client: DomainApiClient;
  private readonly cache: StateCache;
  /** id → favorito, atualizado por set() e pelas páginas lidas. */
  private readonly known = new Map<string, boolean>();

  constructor(client: DomainApiClient, cache: StateCache) {
    this.client = client;
    this.cache = cache;
  }

  /**
   * Define o favorito do item (idempotente no contrato v1). Atualiza o
   * conjunto local e invalida as páginas de catálogo — o campo
   * isFavorite delas fica obsoleto após a mudança.
   */
  async set(id: string, favorite: boolean): Promise<MediaItem> {
    const item = await this.client.setFavorite(id, { favorite });
    this.known.set(item.id, item.isFavorite);
    this.cache.invalidate(CATALOG_CACHE_PREFIX);
    return item;
  }

  /** Inverte o favorito conhecido do item (default false quando desconhecido). */
  async toggle(id: string): Promise<MediaItem> {
    return this.set(id, !(this.known.get(id) ?? false));
  }

  /** Página de só-favoritos (GET /catalog?favoritesOnly=true), em cache. */
  async list(query: CatalogQuery = {}): Promise<CatalogResponse> {
    const key = cacheKey('catalog', { ...query, favoritesOnly: true });
    const cached = this.cache.get<CatalogResponse>(key);
    if (cached !== undefined) return cached;
    const response = await this.client.listCatalog({ ...query, favoritesOnly: true });
    for (const item of response.items) this.known.set(item.id, item.isFavorite);
    this.cache.set(key, response);
    return response;
  }

  /** Favorito conhecido do item (undefined quando ainda não observado). */
  isFavorite(id: string): boolean | undefined {
    return this.known.get(id);
  }
}