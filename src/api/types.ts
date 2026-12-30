/**
 * Tipos da API v1 do M3UDeck Gateway/BFF — derivado 1:1 do snapshot
 * congelado em docs/openapi/v1.yaml (origem: iptv-windows-player,
 * packages/gateway). Não editar por conta própria: ao mudar o contrato,
 * atualizar a origem e recongelar o snapshot (ver README).
 *
 * A equivalência 1:1 é verificada por __tests__/api-types.test.ts, que
 * compara cada schema do snapshot com a tabela de shapes abaixo.
 */

// --- enums (components.schemas + parameters) -----------------------------

export type MediaCategory = 'live' | 'movie' | 'series';
export type PlaylistSourceKind = 'url' | 'file';
export type PlaylistCategoryHint = 'auto' | 'live' | 'movie' | 'series';
export type BffProfile = 'desktop' | 'mobile' | 'tv';
export type JobState = 'queued' | 'running' | 'done' | 'error';
export type StreamMode = 'direct';
export type ApiErrorCode =
  | 'unauthorized'
  | 'not_found'
  | 'bad_request'
  | 'rate_limited'
  | 'internal';

// --- schemas (components.schemas) ----------------------------------------

/** GET /health — liveness público (sem auth). */
export interface Health {
  status: 'ok';
}

/** Bloco `gateway` de GET /info. */
export interface InfoGateway {
  port: number;
  profile: BffProfile;
}

/** Bloco `capabilities` de GET /info. */
export interface InfoCapabilities {
  profiles: BffProfile[];
  sync: boolean;
  favorite: boolean;
  history: boolean;
  stream: boolean;
}

/** GET /info — versão do app, capacidades e estado do gateway. */
export interface Info {
  version: string;
  gateway: InfoGateway;
  capabilities: InfoCapabilities;
  status?: string;
}

/** GET /sources — fonte de playlist cadastrada. */
export interface PlaylistSource {
  id: string;
  name: string;
  kind: PlaylistSourceKind;
  /**
   * URL HTTP/HTTPS ou caminho de arquivo local no Desktop (metadado;
   * nunca servido como conteúdo). Na fronteira da LAN: caminhos locais
   * viram string vazia e credenciais `user:pass@` são removidas de URLs.
   */
  location: string;
  categoryHint: PlaylistCategoryHint;
  enabled: boolean;
  autoRefresh: boolean;
  lastSyncedAt: string | null;
  itemCount: number;
  /** Mensagem do último erro de sync; sanitizada na fronteira da LAN. */
  lastError: string | null;
}

/** Headers HTTP para o stream (userAgent/referrer). */
export interface StreamHeaders {
  userAgent?: string;
  referrer?: string;
}

/** Metadados de série (apenas perfil desktop). */
export interface SeriesMeta {
  seriesName?: string;
  season?: number;
  episode?: number;
}

/** GET /catalog — item do catálogo. */
export interface MediaItem {
  id: string;
  sourceId: string;
  title: string;
  streamUrl: string;
  category: MediaCategory;
  groupTitle: string;
  tvgId?: string;
  tvgName?: string;
  tvgLogo?: string;
  /** Presente apenas no perfil desktop. */
  headers?: StreamHeaders;
  /** Presente apenas no perfil desktop. */
  seriesMeta?: SeriesMeta;
  isFavorite: boolean;
  lastWatchedAt?: string;
  lastPositionSec?: number;
}

/** GET /catalog/groups — grupo agregado com contagem. */
export interface GroupSummary {
  name: string;
  category: MediaCategory;
  count: number;
}

/** POST /sources/:id/sync (202) e GET /jobs/:id — job de sync. */
export interface Job {
  id: string;
  sourceId?: string;
  state: JobState;
  /** Progresso 0..1 durante `running`. */
  progress?: number | null;
  itemCount?: number;
  /** Mensagem de falha do job; sanitizada na fronteira da LAN. */
  error?: string | null;
}

/** GET /stream/:id — link de reprodução para Direct Play. */
export interface StreamLink {
  id: string;
  url: string;
  /** Ausente no v1 se o item não tiver headers. */
  headers?: StreamHeaders;
  mode: StreamMode;
}

/** Shape único de erro do contrato: `{ error: { code, message } }`. */
export interface ApiErrorEnvelope {
  error: {
    code: ApiErrorCode;
    message: string;
  };
}

// --- envelopes de resposta (responses inline do spec) ---------------------

/** GET /sources. */
export interface SourcesResponse {
  items: PlaylistSource[];
}

/** GET /catalog. */
export interface CatalogResponse {
  items: MediaItem[];
  total: number;
  offset: number;
  limit: number;
}

/** GET /catalog/groups. */
export interface GroupsResponse {
  items: GroupSummary[];
}

/** PUT /history/:id. */
export interface PutHistoryResponse {
  id: string;
  lastWatchedAt?: string;
  lastPositionSec?: number;
}

// --- query strings ---------------------------------------------------------

/** Rotas que aceitam o parâmetro `profile` (perfil BFF). */
export interface ProfileQuery {
  profile?: BffProfile;
}

/** GET /catalog. */
export interface CatalogQuery extends ProfileQuery {
  category?: MediaCategory;
  sourceId?: string;
  groupTitle?: string;
  /** Busca textual via FTS5. */
  search?: string;
  favoritesOnly?: boolean;
  recentOnly?: boolean;
  offset?: number;
  limit?: number;
}

/** GET /catalog/groups. */
export interface GroupsQuery extends ProfileQuery {
  category?: MediaCategory;
  sourceId?: string;
}

/** GET /stream/:id. */
export interface StreamQuery extends ProfileQuery {
  /** Reservado para futuro proxy/remux; `direct` é o único valor no v1. */
  mode?: StreamMode;
}

// --- request bodies --------------------------------------------------------

/** POST /catalog/:id/favorite. */
export interface SetFavoriteBody {
  favorite: boolean;
}

/** PUT /history/:id. */
export interface PutHistoryBody {
  lastWatchedAt: string;
  lastPositionSec?: number;
}