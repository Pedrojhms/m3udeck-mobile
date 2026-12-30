/**
 * Superfície de contrato usada pelo cliente mobile.
 * Fonte única: src/contract/endpoints.json (validada por
 * `npm run check:contract` contra o snapshot congelado de
 * docs/openapi/v1.yaml).
 */
import endpointsJson from './endpoints.json';

export type HttpMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

export interface ClientEndpoint {
  /** Caminho relativo ao server base (http://{host}:{port}/api/v1). */
  path: string;
  method: HttpMethod;
  /** operationId declarado no OpenAPI v1. */
  operationId: string;
}

export const CLIENT_ENDPOINTS: readonly ClientEndpoint[] =
  endpointsJson.endpoints as readonly ClientEndpoint[];