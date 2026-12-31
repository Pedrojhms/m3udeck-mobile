/**
 * Controle de tela cheia (M7-08).
 *
 * Único ponto do app que toca orientação de tela: entrar trava em
 * paisagem, sair destrava. Falhas (web, aparelho sem suporte) são
 * engolidas — o estado de tela cheia da UI não depende do lock.
 */
import { OrientationLock, lockAsync, unlockAsync } from 'expo-screen-orientation';

/** Trava a orientação em paisagem (melhor esforço). */
export async function enterFullscreen(): Promise<void> {
  try {
    await lockAsync(OrientationLock.LANDSCAPE);
  } catch {
    // Plataforma sem suporte de lock: a UI já esconde o chrome.
  }
}

/** Destrava a orientação (melhor esforço). */
export async function exitFullscreen(): Promise<void> {
  try {
    await unlockAsync();
  } catch {
    // Idem: destravo é best-effort.
  }
}