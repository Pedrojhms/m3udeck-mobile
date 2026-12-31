/**
 * Formatação pt-BR compartilhada das telas de domínio (M7-07):
 * duração de reprodução, data/hora de "assistido em" e rótulo de categoria.
 */
import type { MediaCategory } from '../api';

/** Duração `h:mm:ss` (ou `m:ss` abaixo de uma hora) a partir de segundos. */
export function formatDuration(totalSec: number): string {
  const total = Math.max(0, Math.floor(totalSec));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const mm = String(minutes).padStart(hours > 0 ? 2 : 1, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Data/hora pt-BR curta de um timestamp ISO; '' quando inválido. */
export function formatWatchedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('pt-BR', {
      day: '2-digit',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return '';
  }
}

/** Rótulo pt-BR da categoria de mídia. */
export function categoryLabel(category: MediaCategory): string {
  switch (category) {
    case 'live':
      return 'Ao vivo';
    case 'movie':
      return 'Filme';
    case 'series':
      return 'Série';
  }
}