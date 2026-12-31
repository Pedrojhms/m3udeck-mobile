/**
 * Abertura de itens no player (M7-08): params da rota /player a partir
 * de um MediaItem do catálogo. A posição retomável (lastPositionSec)
 * viaja como query; o player a prioriza sobre a memória do DomainState.
 */
import type { MediaItem } from '../api';

/** Params da rota /player para um item do catálogo. */
export function playerParamsFor(item: MediaItem): Record<string, string> {
  const params: Record<string, string> = {
    id: item.id,
    title: item.title,
    category: item.category,
  };
  if (item.lastPositionSec !== undefined && item.lastPositionSec > 0) {
    params.resumeSec = String(item.lastPositionSec);
  }
  return params;
}