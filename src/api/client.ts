/**
 * Cliente HTTP v1 do M3UDeck Gateway/BFF.
 *
 * Superfície 1:1 com o snapshot congelado docs/openapi/v1.yaml (10
 * operações, ver src/contract/endpoints.json). Regras do contrato:
 *
 * - Auth: header `Authorization: Bearer <token>` em todas as rotas,
 *   exceto GET /health (pública). O token NUNCA aparece em query
 *   string nem em logs — só no header.
 * - Perfis BFF: rotas que aceitam `profile` mandam o perfil configurado
 *   no cliente (default `mobile`, a projeção enxuta do BFF).
 * - Erros: toda falha vira `ApiError` padronizado (ver ./errors).
 * - Timeouts: cada requisição tem prazo próprio (default 15s) via
 *   AbortController; estouro vira ApiError com status 0.
 */
import { apiErrorFromResponse, toApiError, ApiError } from './errors';
import type {
  BffProfile,
  CatalogQuery,
  CatalogResponse,
  GroupsQuery,
  GroupsResponse,
  Health,
  Info,
  Job,
  MediaItem,
  ProfileQuery,
  PutHistoryBody,
  PutHistoryResponse,
  SetFavoriteBody,
  SourcesResponse,
  StreamLink,
  StreamQuery,
} from './types';

/** Timeout padrão de cada requisição (ms). */
export const DEFAULT_TIMEOUT_MS = 15_000;

/** Perfil BFF padrão do cliente mobile. */
export const DEFAULT_PROFILE: BffProfile = 'mobile';

/** Resposta mínima que o cliente consome (compatível com fetch/Response). */
export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export interface FetchInitLike {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  signal?: AbortSignal;
}

/**
 * Transporte injetável. O default é `globalThis.fetch` (presente no
 * React Native); testes e harnesses podem injetar um adaptador próprio.
 */
export type FetchLike = (url: string, init: FetchInitLike) => Promise<FetchResponseLike>;

export interface ApiClientOptions {
  /** Base do servidor, ex. `http://192.168.0.10:8787/api/v1`. */
  baseUrl: string;
  /** Token Bearer (64 hex gerados no primeiro enable do gateway). */
  token: string;
  /** Timeout por requisição em ms (default 15000). */
  timeoutMs?: number;
  /** Perfil BFF para as rotas que o aceitam (default 'mobile'). */
  profile?: BffProfile;
  /** Transporte injetável (default: fetch global). */
  fetchImpl?: FetchLike;
}

type QueryValue = string | number | boolean | undefined;

function serializeQuery(params: Record<string, QueryValue>): string {
  const parts: string[] = [];
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    const serialized = typeof value === 'boolean' ? String(value) : String(value);
    parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(serialized)}`);
  }
  return parts.length > 0 ? `?${parts.join('&')}` : '';
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

export class M3uDeckApiClient {
  private readonly baseUrl: string;
  private token: string;
  private readonly timeoutMs: number;
  private readonly profile: BffProfile;
  private readonly fetchImpl: FetchLike;

  constructor(options: ApiClientOptions) {
    const { baseUrl, token } = options;
    if (typeof baseUrl !== 'string' || !/^https?:\/\//i.test(baseUrl)) {
      throw new ApiError('bad_request', 'baseUrl deve ser uma URL http(s) absoluta', 0);
    }
    if (typeof token !== 'string' || token.trim() === '') {
      throw new ApiError('bad_request', 'token obrigatório (Bearer do gateway)', 0);
    }
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new ApiError('bad_request', 'timeoutMs deve ser um número positivo', 0);
    }
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.token = token.trim();
    this.timeoutMs = timeoutMs;
    this.profile = options.profile ?? DEFAULT_PROFILE;
    this.fetchImpl = options.fetchImpl ?? ((globalThis as { fetch?: FetchLike }).fetch as FetchLike);
    if (typeof this.fetchImpl !== 'function') {
      throw new ApiError('internal', 'fetch indisponível no ambiente — injete fetchImpl', 0);
    }
  }

  get profileRequested(): BffProfile {
    return this.profile;
  }

  get timeout(): number {
    return this.timeoutMs;
  }

  /** Troca o token Bearer (rotação nas Configurações do gateway). */
  setToken(token: string): void {
    if (typeof token !== 'string' || token.trim() === '') {
      throw new ApiError('bad_request', 'token obrigatório (Bearer do gateway)', 0);
    }
    this.token = token.trim();
  }

  // --- system ---------------------------------------------------------------

  /** GET /health — liveness público (sem auth, sem profile). */
  getHealth(): Promise<Health> {
    return this.request<Health>('GET', '/health', { auth: false });
  }

  /** GET /info — versão, capacidades e estado do gateway. */
  getInfo(query?: ProfileQuery): Promise<Info> {
    return this.request<Info>('GET', '/info', { query, profile: true });
  }

  // --- sources ---------------------------------------------------------------

  /** GET /sources — fontes de playlist cadastradas. */
  listSources(query?: ProfileQuery): Promise<SourcesResponse> {
    return this.request<SourcesResponse>('GET', '/sources', { query, profile: true });
  }

  /** POST /sources/:id/sync — dispara sync (202, job aceito). */
  syncSource(id: string): Promise<Job> {
    return this.request<Job>('POST', `/sources/${encodeURIComponent(id)}/sync`);
  }

  /** GET /jobs/:id — estado/progresso de um job de sync. */
  getJob(id: string): Promise<Job> {
    return this.request<Job>('GET', `/jobs/${encodeURIComponent(id)}`);
  }

  // --- catalog ----------------------------------------------------------------

  /** GET /catalog — página do catálogo com filtros e busca FTS5. */
  listCatalog(query?: CatalogQuery): Promise<CatalogResponse> {
    return this.request<CatalogResponse>('GET', '/catalog', { query, profile: true });
  }

  /** GET /catalog/groups — grupos agregados com contagem. */
  listGroups(query?: GroupsQuery): Promise<GroupsResponse> {
    return this.request<GroupsResponse>('GET', '/catalog/groups', { query, profile: true });
  }

  /** POST /catalog/:id/favorite — define o favorito do item. */
  setFavorite(id: string, body: SetFavoriteBody): Promise<MediaItem> {
    return this.request<MediaItem>('POST', `/catalog/${encodeURIComponent(id)}/favorite`, {
      body,
    });
  }

  // --- history --------------------------------------------------------------------

  /** PUT /history/:id — última reprodução (timestamp + posição). */
  putHistory(id: string, body: PutHistoryBody): Promise<PutHistoryResponse> {
    return this.request<PutHistoryResponse>('PUT', `/history/${encodeURIComponent(id)}`, {
      body,
    });
  }

  // --- stream -----------------------------------------------------------------------

  /** GET /stream/:id — URL + headers para Direct Play. */
  getStream(id: string, query?: StreamQuery): Promise<StreamLink> {
    return this.request<StreamLink>('GET', `/stream/${encodeURIComponent(id)}`, { query, profile: true });
  }

  // --- núcleo -------------------------------------------------------------------------

  private async request<T>(
    method: 'GET' | 'POST' | 'PUT',
    path: string,
    options: {
      query?: object;
      body?: unknown;
      auth?: boolean;
      profile?: boolean;
    } = {},
  ): Promise<T> {
    const params: Record<string, QueryValue> = {
      ...(options.query as Record<string, QueryValue> | undefined),
    };
    if (options.profile && params.profile === undefined) {
      params.profile = this.profile;
    }
    const url = `${this.baseUrl}${path}${serializeQuery(params)}`;

    const headers: Record<string, string> = { Accept: 'application/json' };
    if (options.auth !== false) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    let body: string | undefined;
    if (options.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(options.body);
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);

    let response;
    try {
      response = await this.fetchImpl(url, { method, headers, body, signal: controller.signal });
    } catch (error) {
      clearTimeout(timer);
      if (timedOut || isAbortError(error)) {
        throw new ApiError(
          'internal',
          `timeout após ${this.timeoutMs}ms em ${method} ${path}`,
          0,
          { cause: error },
        );
      }
      throw toApiError(error);
    }
    clearTimeout(timer);

    if (!response.ok) {
      let parsedBody: unknown;
      try {
        parsedBody = await response.json();
      } catch {
        parsedBody = undefined;
      }
      throw apiErrorFromResponse(response.status, parsedBody);
    }

    try {
      return (await response.json()) as T;
    } catch (error) {
      throw new ApiError('internal', `resposta ${method} ${path} não é JSON válido`, 0, {
        cause: error,
      });
    }
  }
}

/** Fábrica conveniente do cliente v1. */
export function createApiClient(options: ApiClientOptions): M3uDeckApiClient {
  return new M3uDeckApiClient(options);
}