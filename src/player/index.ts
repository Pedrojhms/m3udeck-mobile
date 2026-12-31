/**
 * Adapter do player (M7-08): diagnóstico de erros, construção da fonte
 * com headers do contrato e controle de tela cheia. A tela
 * (src/ui/screens/PlayerScreen) consome só daqui — nenhuma API de
 * plataforma vive fora deste módulo.
 */
export {
  classifyPlayerFailure,
  streamLinkFailure,
  type PlayerFailure,
  type PlayerFailureKind,
} from './errors';
export { buildVideoSource, streamHeadersToVideo } from './source';
export { enterFullscreen, exitFullscreen } from './fullscreen';