/**
 * Handshake de pareamento em duas etapas (M7-03).
 *
 * Ordem: GET /health (público, sem auth) ANTES de GET /info (Bearer).
 * O /health existe para diferenciar os dois fracassos que o /info sozinho
 * não distingue:
 *
 * - host/rede inacessível (status 0 — timeout ou erro de rede): o gateway
 *   nem respondeu; não há como julgar o token.
 * - token inválido (401 do /info com o /health OK): a rede está livre e o
 *   servidor é o gateway M3UDeck; só o Bearer está errado.
 *
 * Qualquer outra resposta (5xx no /health, 4xx/5xx no /info) é
 * `server_error` — o servidor respondeu, mas não é o pareamento esperado.
 */
import { ApiError, toApiError, type M3uDeckApiClient, type Health, type Info } from '../api';

/** Motivos de falha do handshake, distintos entre si de propósito. */
export type HandshakeFailureReason = 'unreachable' | 'invalid_token' | 'server_error';

export type HandshakeResult =
  | { ok: true; health: Health; info: Info }
  | { ok: false; reason: HandshakeFailureReason; error: ApiError };

function failure(reason: HandshakeFailureReason, error: ApiError): HandshakeResult {
  return { ok: false, reason, error };
}

/**
 * Executa o handshake contra o gateway do cliente informado. Não lança:
 * toda falha volta como `HandshakeResult` com o motivo e o `ApiError`
 * original (para a UI distinguir rede de token sem parsear mensagem).
 */
export async function handshake(client: M3uDeckApiClient): Promise<HandshakeResult> {
  // Etapa 1 — liveness público: separa bloqueio de rede de problema de auth.
  let health: Health;
  try {
    health = await client.getHealth();
  } catch (error) {
    const apiError = toApiError(error);
    if (apiError.status === 0) return failure('unreachable', apiError);
    return failure('server_error', apiError);
  }

  // Etapa 2 — auth: com o /health OK, o 401 só pode ser token errado.
  let info: Info;
  try {
    info = await client.getInfo();
  } catch (error) {
    const apiError = toApiError(error);
    if (apiError.code === 'unauthorized') return failure('invalid_token', apiError);
    if (apiError.status === 0) return failure('unreachable', apiError);
    return failure('server_error', apiError);
  }

  return { ok: true, health, info };
}