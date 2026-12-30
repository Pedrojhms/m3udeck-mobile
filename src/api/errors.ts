/**
 * Erros padronizados do cliente HTTP v1.
 *
 * O contrato (docs/openapi/v1.yaml, schema Error) define o shape
 * `{ error: { code, message } }` com code ∈
 * unauthorized | not_found | bad_request | rate_limited | internal —
 * exatamente os códigos emitidos por @m3udeck/gateway (packages/gateway
 * src/errors.ts). Toda falha do cliente — resposta HTTP de erro, corpo
 * ilegível, timeout ou erro de rede — é normalizada para `ApiError`.
 */
import type { ApiErrorCode, ApiErrorEnvelope } from './types';

/** HTTP status de cada código de erro do contrato (espelho do gateway). */
export const ERROR_STATUS: Record<ApiErrorCode, number> = {
  unauthorized: 401,
  not_found: 404,
  bad_request: 400,
  rate_limited: 429,
  internal: 500,
};

/** Status HTTP → código de erro do contrato (para respostas fora do shape). */
export const STATUS_TO_ERROR_CODE: Readonly<Partial<Record<number, ApiErrorCode>>> = {
  400: 'bad_request',
  401: 'unauthorized',
  404: 'not_found',
  429: 'rate_limited',
  500: 'internal',
};

const ERROR_CODES: readonly ApiErrorCode[] = Object.keys(ERROR_STATUS) as ApiErrorCode[];

function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return typeof value === 'string' && ERROR_CODES.includes(value as ApiErrorCode);
}

/**
 * Erro padronizado do cliente.
 *
 * `status` é o HTTP status da resposta; `0` indica falha do lado do
 * cliente (timeout ou erro de rede — não houve resposta HTTP).
 */
export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;

  constructor(
    code: ApiErrorCode,
    message: string,
    status: number,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

export function isApiError(value: unknown): value is ApiError {
  return value instanceof ApiError;
}

/**
 * Normaliza qualquer falha em `ApiError`: já-ApiError passa intacto;
 * AbortError e erros de rede viram `internal` com status 0.
 */
export function toApiError(error: unknown): ApiError {
  if (isApiError(error)) return error;
  const message = error instanceof Error ? error.message : String(error);
  return new ApiError('internal', message, 0, { cause: error });
}

/**
 * Constrói o `ApiError` a partir de uma resposta de erro HTTP.
 *
 * Tenta o shape do contrato `{ error: { code, message } }`; se o corpo
 * não for JSON ou o code não estiver no enum do contrato, cai no
 * mapeamento status → código (desconhecido → `internal`).
 */
export function apiErrorFromResponse(status: number, body: unknown): ApiError {
  const envelope = body as ApiErrorEnvelope | undefined;
  if (
    envelope &&
    typeof envelope === 'object' &&
    envelope.error &&
    isApiErrorCode(envelope.error.code) &&
    typeof envelope.error.message === 'string'
  ) {
    return new ApiError(envelope.error.code, envelope.error.message, status);
  }
  const code = STATUS_TO_ERROR_CODE[status] ?? 'internal';
  return new ApiError(code, `HTTP ${status}`, status);
}