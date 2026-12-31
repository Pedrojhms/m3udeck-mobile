/**
 * Pareamento do M3UDeck Mobile (M7-03): entrada (manual/QR), handshake em
 * duas etapas, persistência em expo-secure-store e sessão com reconexão
 * automática + backoff. Superfície pública do módulo.
 */
export {
  TOKEN_PATTERN,
  PairingInputError,
  parseHostPort,
  parseQrPayload,
  parsePairingInput,
  buildBaseUrl,
  isValidToken,
  maskToken,
} from './input';
export type { HostPort, PairingInput, PairingInputReason, QrPayload } from './input';

export { handshake } from './handshake';
export type { HandshakeFailureReason, HandshakeResult } from './handshake';

export {
  SECURE_KEY_BASE_URL,
  SECURE_KEY_TOKEN,
  saveCredentials,
  loadCredentials,
  clearCredentials,
  withStoreLock,
} from './storage';
export type { GatewayCredentials, SecureStoreLike, StoreIO } from './storage';

export {
  DEFAULT_BACKOFF,
  PairingSession,
  connectPairing,
  restorePairing,
  forgetPairing,
} from './session';
export type {
  BackoffConfig,
  ConnectPairingOptions,
  PairingState,
  PairingSessionOptions,
  RestorePairingOptions,
} from './session';