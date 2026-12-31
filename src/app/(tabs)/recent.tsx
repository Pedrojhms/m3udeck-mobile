/**
 * Rota Recentes (M7-07/M7-08): a tela consome DomainState.history e o
 * toque no item abre o player com a posição de retomada.
 */
import { useRouter } from 'expo-router';
import { playerParamsFor } from '../../ui/player-route';
import { RecentScreen } from '../../ui/screens/RecentScreen';

export default function RecentRoute() {
  const router = useRouter();
  return (
    <RecentScreen
      onOpenItem={(item) =>
        router.push({ pathname: '/player', params: playerParamsFor(item) })
      }
    />
  );
}