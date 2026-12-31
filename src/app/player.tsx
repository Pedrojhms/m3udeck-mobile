/**
 * Rota do player (M7-08): lê os params da navegação (id, título,
 * categoria, posição de retomada) e monta a PlayerScreen dentro do
 * shell pareado. Voltar usa router.back().
 */
import { useLocalSearchParams, useRouter } from 'expo-router';
import type { MediaCategory } from '../api';
import { PlayerScreen } from '../ui/screens/PlayerScreen';

function toCategory(value: string | undefined): MediaCategory {
  return value === 'movie' || value === 'series' ? value : 'live';
}

export default function PlayerRoute() {
  const params = useLocalSearchParams<{
    id?: string;
    title?: string;
    category?: string;
    resumeSec?: string;
  }>();
  const router = useRouter();
  const resumeSec = params.resumeSec !== undefined ? Number(params.resumeSec) : undefined;
  return (
    <PlayerScreen
      itemId={params.id ?? ''}
      title={params.title ?? ''}
      category={toCategory(params.category)}
      resumeSec={resumeSec !== undefined && Number.isFinite(resumeSec) ? resumeSec : undefined}
      onBack={() => router.back()}
    />
  );
}