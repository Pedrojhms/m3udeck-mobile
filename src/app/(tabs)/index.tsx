/**
 * Rota Catálogo (M7-05/M7-08): a tela lista/pagina/filtra e o toque no
 * item abre o player (com a posição de retomada conhecida, se houver).
 */
import { useRouter } from 'expo-router';
import { playerParamsFor } from '../../ui/player-route';
import { CatalogScreen } from '../../ui/screens/CatalogScreen';

export default function CatalogRoute() {
  const router = useRouter();
  return (
    <CatalogScreen
      onOpenItem={(item) =>
        router.push({ pathname: '/player', params: playerParamsFor(item) })
      }
    />
  );
}