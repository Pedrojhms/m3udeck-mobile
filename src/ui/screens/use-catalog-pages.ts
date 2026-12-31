/**
 * Paginação do catálogo (M7-05): estado de páginas de GET /catalog sobre
 * o cliente pareado, com debounce de busca, guard de resposta obsoleta
 * (troca rápida de filtro não sobrescreve a resposta nova) e patch
 * otimista de favorito sobre os itens já carregados.
 *
 * O perfil BFF (`?profile=mobile`) é injetado pelo próprio cliente SDK
 * (default `mobile`); a tela nunca sobrescreve o perfil.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CatalogResponse,
  MediaCategory,
  MediaItem,
  M3uDeckApiClient,
} from '../../api';

/** Tamanho de página do catálogo (o contrato aceita até 500). */
export const CATALOG_PAGE_SIZE = 50;

/** Debounce da busca textual (~300ms, corpo do card M7-05). */
export const SEARCH_DEBOUNCE_MS = 300;

/** Filtros ativos da consulta de catálogo. */
export interface CatalogFilters {
  category?: MediaCategory;
  groupTitle?: string;
  /** Busca textual via FTS5 do gateway. */
  search?: string;
}

/** Estado exposto pela hook para a tela. */
export interface CatalogPages {
  items: MediaItem[];
  total: number;
  /** Primeira página em voo (carga inicial ou troca de filtro). */
  loading: boolean;
  /** Próxima página em voo (rolagem até o fim). */
  loadingMore: boolean;
  error: string | null;
  /** Há mais páginas além das já carregadas. */
  hasMore: boolean;
  /** Recarrega a página 1 com os filtros atuais (botão Tentar novamente). */
  reload: () => void;
  /** Carrega a próxima página quando há mais itens e nada em voo. */
  loadMore: () => void;
  /** Atualiza otimisticamente o favorito de um item já carregado. */
  patchFavorite: (id: string, favorite: boolean) => void;
}

function errorMessage(error: unknown): string {
  return error instanceof Error && error.message !== '' ? error.message : 'erro desconhecido';
}

export function useCatalogPages(
  client: Pick<M3uDeckApiClient, 'listCatalog'>,
  filters: CatalogFilters,
): CatalogPages {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  // Filtros lidos via ref: a busca de página 1 roda em efeito e não pode
  // capturar um objeto novo a cada render. A ref é sincronizada em efeito
  // declarado antes do de busca, então já está atualizada quando ele roda.
  const filtersRef = useRef(filters);
  useEffect(() => {
    filtersRef.current = filters;
  });

  // Geração da consulta: toda nova busca incrementa; respostas de gerações
  // antigas são descartadas (filtro trocado durante uma requisição em voo).
  const genRef = useRef(0);
  const itemsLenRef = useRef(0);
  useEffect(() => {
    itemsLenRef.current = items.length;
  });

  const fetchPage = useCallback(
    async (offset: number, mode: 'first' | 'more') => {
      const gen = ++genRef.current;
      if (mode === 'more') {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setError(null);
      }
      let response: CatalogResponse;
      try {
        response = await client.listCatalog({
          ...filtersRef.current,
          offset,
          limit: CATALOG_PAGE_SIZE,
        });
      } catch (err) {
        if (gen !== genRef.current) return;
        setError(errorMessage(err));
        if (mode === 'more') setLoadingMore(false);
        else setLoading(false);
        return;
      }
      if (gen !== genRef.current) return;
      setItems((prev) => (mode === 'more' ? [...prev, ...response.items] : response.items));
      setTotal(response.total);
      setError(null);
      if (mode === 'more') setLoadingMore(false);
      else setLoading(false);
    },
    [client],
  );

  // Troca de filtro ou recarga manual: volta para a página 1. A busca
  // começa na continuação do .then — o corpo do efeito fica livre de
  // setState síncrono (react-hooks/set-state-in-effect), e a geração em
  // fetchPage descarta respostas de filtros já trocados.
  useEffect(() => {
    void Promise.resolve().then(() => fetchPage(0, 'first'));
  }, [fetchPage, filters.category, filters.groupTitle, filters.search, reloadTick]);

  const reload = useCallback(() => {
    setReloadTick((tick) => tick + 1);
  }, []);

  const loadMore = useCallback(() => {
    if (loading || loadingMore || itemsLenRef.current >= total) return;
    void fetchPage(itemsLenRef.current, 'more');
  }, [loading, loadingMore, total, fetchPage]);

  const patchFavorite = useCallback((id: string, favorite: boolean) => {
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, isFavorite: favorite } : item)),
    );
  }, []);

  return {
    items,
    total,
    loading,
    loadingMore,
    error,
    hasMore: total > items.length,
    reload,
    loadMore,
    patchFavorite,
  };
}