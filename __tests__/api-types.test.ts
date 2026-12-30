/**
 * Paridade 1:1 entre os tipos do SDK (src/api/types.ts) e o snapshot
 * congelado docs/openapi/v1.yaml: cada schema do spec tem o mesmo
 * conjunto de required/properties (e enums) da tabela abaixo, que
 * espelha os tipos TS. Os fixtures de compile-time no fim garantem,
 * via tsc, que os tipos atribuem exatamente esses shapes.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

import type {
  ApiErrorEnvelope,
  BffProfile,
  CatalogResponse,
  GroupSummary,
  Health,
  Info,
  Job,
  MediaCategory,
  MediaItem,
  PlaylistSource,
  PutHistoryResponse,
  StreamLink,
} from '../src/api';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const specPath = resolve(root, 'docs', 'openapi', 'v1.yaml');

interface SpecSchema {
  type?: string | string[];
  enum?: string[];
  required?: string[];
  properties?: Record<string, SpecSchema>;
}
interface Spec {
  components: {
    parameters: Record<string, { schema: { enum?: string[]; default?: string } }>;
    schemas: Record<string, SpecSchema>;
  };
}

const spec = parse(readFileSync(specPath, 'utf8')) as Spec;

/** Shapes esperados no lado TS — espelho de src/api/types.ts. */
const SCHEMA_SHAPES: Record<string, { required: string[]; properties: string[] }> = {
  PlaylistSource: {
    required: ['id', 'name', 'kind', 'location', 'categoryHint', 'enabled', 'autoRefresh', 'itemCount'],
    properties: ['id', 'name', 'kind', 'location', 'categoryHint', 'enabled', 'autoRefresh', 'lastSyncedAt', 'itemCount', 'lastError'],
  },
  MediaItem: {
    required: ['id', 'sourceId', 'title', 'streamUrl', 'category', 'groupTitle', 'isFavorite'],
    properties: ['id', 'sourceId', 'title', 'streamUrl', 'category', 'groupTitle', 'tvgId', 'tvgName', 'tvgLogo', 'headers', 'seriesMeta', 'isFavorite', 'lastWatchedAt', 'lastPositionSec'],
  },
  GroupSummary: { required: ['name', 'category', 'count'], properties: ['name', 'category', 'count'] },
  Job: { required: ['id', 'state'], properties: ['id', 'sourceId', 'state', 'progress', 'itemCount', 'error'] },
  Info: { required: ['version', 'gateway', 'capabilities'], properties: ['version', 'gateway', 'capabilities', 'status'] },
  Health: { required: ['status'], properties: ['status'] },
  StreamLink: { required: ['id', 'url', 'mode'], properties: ['id', 'url', 'headers', 'mode'] },
  Error: { required: ['error'], properties: ['error'] },
};

const SCHEMA_ENUMS: Record<string, string[]> = {
  MediaCategory: ['live', 'movie', 'series'],
  PlaylistSourceKind: ['url', 'file'],
  PlaylistCategoryHint: ['auto', 'live', 'movie', 'series'],
};

const sorted = (values: string[]) => [...values].sort();

describe('paridade 1:1 src/api/types.ts ↔ docs/openapi/v1.yaml', () => {
  it('todo schema nomeado do spec bate com a tabela de shapes do SDK', () => {
    const specNames = Object.keys(spec.components.schemas).filter(
      (name) => spec.components.schemas[name].properties !== undefined,
    );
    expect(sorted(specNames)).toEqual(sorted(Object.keys(SCHEMA_SHAPES)));
    for (const name of specNames) {
      const schema = spec.components.schemas[name];
      const expected = SCHEMA_SHAPES[name];
      expect({ name, required: sorted(schema.required ?? []) }).toEqual({
        name,
        required: sorted(expected.required),
      });
      expect({ name, properties: sorted(Object.keys(schema.properties ?? {})) }).toEqual({
        name,
        properties: sorted(expected.properties),
      });
    }
  });

  it('enums do spec batem com os unions TS', () => {
    for (const [name, values] of Object.entries(SCHEMA_ENUMS)) {
      expect({ name, enum: spec.components.schemas[name].enum }).toEqual({ name, enum: values });
    }
    const errorEnum = spec.components.schemas.Error.properties?.error;
    expect(errorEnum?.properties?.code.enum).toEqual([
      'unauthorized',
      'not_found',
      'bad_request',
      'rate_limited',
      'internal',
    ]);
    expect(errorEnum?.required).toEqual(['code', 'message']);
  });

  it('parâmetro Profile cobre desktop/mobile/tv com default desktop', () => {
    const profile = spec.components.parameters.Profile;
    expect(profile.schema.enum).toEqual(['desktop', 'mobile', 'tv']);
    expect(profile.schema.default).toBe('desktop');
  });

  it('Info embute gateway {port, profile} e capabilities completas', () => {
    const info = spec.components.schemas.Info;
    expect(info.properties?.gateway.required).toEqual(['port', 'profile']);
    expect(info.properties?.capabilities.required).toEqual(['profiles', 'sync', 'favorite', 'history', 'stream']);
  });
});

describe('fixtures de compile-time (tsc valida a atribuição)', () => {
  it('cada tipo atribui o shape do spec sem drift', () => {
    const health: Health = { status: 'ok' };
    const info: Info = {
      version: '0.2.0',
      gateway: { port: 8787, profile: 'mobile' },
      capabilities: { profiles: ['desktop', 'mobile', 'tv'], sync: true, favorite: true, history: true, stream: true },
      status: 'ok',
    };
    const source: PlaylistSource = {
      id: 's1',
      name: 'Lista',
      kind: 'url',
      location: 'http://h/l.m3u',
      categoryHint: 'auto',
      enabled: true,
      autoRefresh: false,
      lastSyncedAt: null,
      itemCount: 10,
      lastError: null,
    };
    const item: MediaItem = {
      id: 'i1',
      sourceId: 's1',
      title: 'Filme',
      streamUrl: 'http://s/x.mp4',
      category: 'movie',
      groupTitle: 'Ação',
      tvgId: 'tvg',
      tvgName: 'Canal',
      tvgLogo: 'http://l.png',
      headers: { userAgent: 'UA', referrer: 'REF' },
      seriesMeta: { seriesName: 'S', season: 1, episode: 2 },
      isFavorite: true,
      lastWatchedAt: '2026-12-30T00:00:00.000Z',
      lastPositionSec: 10,
    };
    const group: GroupSummary = { name: 'Ação', category: 'movie', count: 3 };
    const job: Job = { id: 'j1', sourceId: 's1', state: 'running', progress: 0.5, itemCount: 10, error: null };
    const stream: StreamLink = { id: 'i1', url: 'http://s/x.mp4', headers: { userAgent: 'UA' }, mode: 'direct' };
    const catalog: CatalogResponse = { items: [item], total: 1, offset: 0, limit: 100 };
    const history: PutHistoryResponse = { id: 'i1', lastWatchedAt: '2026-12-30T00:00:00.000Z', lastPositionSec: 1 };
    const error: ApiErrorEnvelope = { error: { code: 'unauthorized', message: 'invalid or missing bearer token' } };
    const profile: BffProfile = 'mobile';
    const category: MediaCategory = 'live';

    expect([health, info, source, item, group, job, stream, catalog, history, error, profile, category]).toHaveLength(12);
  });
});