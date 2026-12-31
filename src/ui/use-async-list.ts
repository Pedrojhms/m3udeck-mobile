/**
 * Hook de carga assíncrona para as telas de lista (M7-07): mantém
 * estado de carregando/erro/dados e um `refresh` estável para
 * puxar-para-atualizar e botão de nova tentativa. Atualiza de estado
 * descartam resultados pós-unmount.
 *
 * O corpo do efeito inicial só chama setState depois do await
 * (regra react-hooks/set-state-in-effect do lint do repo); `refresh`
 * é chamado apenas por handlers, onde o setState síncrono é válido.
 */
import { useCallback, useEffect, useRef, useState } from 'react';

export type AsyncListStatus = 'loading' | 'ready' | 'error';

export interface AsyncList<T> {
  status: AsyncListStatus;
  data: T | null;
  error: string | null;
  refresh: () => Promise<void>;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useAsyncList<T>(loader: () => Promise<T>): AsyncList<T> {
  const [state, setState] = useState<{ status: AsyncListStatus; data: T | null; error: string | null }>({
    status: 'loading',
    data: null,
    error: null,
  });
  const loaderRef = useRef(loader);

  // Loader sempre atual sem recriar o efeito de carga.
  useEffect(() => {
    loaderRef.current = loader;
  }, [loader]);

  // Carga inicial no mount: setState só após o await.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const data = await loaderRef.current();
        if (!cancelled) setState({ status: 'ready', data, error: null });
      } catch (error) {
        if (!cancelled) setState({ status: 'error', data: null, error: messageOf(error) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const refresh = useCallback(async () => {
    setState((prev) => ({ ...prev, status: 'loading', error: null }));
    try {
      const data = await loaderRef.current();
      setState({ status: 'ready', data, error: null });
    } catch (error) {
      // Mantém os últimos dados visíveis; o erro aparece por cima.
      setState((prev) => ({ status: 'error', data: prev.data, error: messageOf(error) }));
    }
  }, []);

  return { ...state, refresh };
}