/**
 * Contract live harness (M7-09).
 *
 * Sobe o gateway REAL — packages/gateway do repo principal
 * (dist/headless.js, o mesmo binário do modo headless) — com um data dir
 * temporário semeado pelo core real (@m3udeck/core: Store SQLite + parser
 * M3U + sync de fonte file), e exercita o SDK do app (src/api) e a camada
 * de domínio (src/state) contra ele:
 *
 * - health/info (público x Bearer, capacidades, perfil mobile);
 * - sources + sync (POST 202 → polling GET /jobs/:id até done);
 * - catálogo paginado, busca FTS5, filtros category/sourceId/groupTitle;
 * - grupos agregados com contagem;
 * - favorito (idempotente + favoritesOnly);
 * - histórico PUT (+ recentes via GET /catalog?recentOnly=true — o
 *   snapshot v1 só tem PUT /history/{id}, sem GET);
 * - stream com headers e a fronteira LAN (caminhos locais redigidos/404);
 * - DomainState (favoritos/histórico/sync) por cima do gateway real.
 *
 * Drift de contrato quebra o build: toda resposta ao vivo é validada
 * contra os schemas do snapshot congelado docs/openapi/v1.yaml
 * ($ref/type/enum/required/properties/items) e as 10 operações do
 * contrato precisam ter sido exercitadas ao vivo.
 *
 * Configuração: M3UDECK_GATEWAY_DIR aponta para packages/gateway do repo
 * principal (default: vizinho do repo mobile,
 * ../iptv-windows-player/packages/gateway). O gateway precisa estar
 * buildado (dist/headless.js) e o core também (../core/dist/index.js).
 *
 * B2: sem dist/headless.js a suíte pula limpo — o describe é condicional
 * (describe.skip) com mensagem acionável no console, em vez de falhar no
 * beforeAll. Com o gateway buildado, a validação de schema permanece
 * estrita (drift continua quebrando o build).
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse as parseYaml } from 'yaml';
import {
  createApiClient,
  ApiError,
  DEFAULT_PROFILE,
  type FetchLike,
  type FetchResponseLike,
} from '../src/api';
import { CLIENT_ENDPOINTS } from '../src/contract/endpoints';
import { createDomainState } from '../src/state';

jest.setTimeout(120_000);

// --- localização do gateway real ------------------------------------------

const REPO_ROOT = resolve(__dirname, '..');
const GATEWAY_DIR =
  process.env.M3UDECK_GATEWAY_DIR ??
  resolve(REPO_ROOT, '..', 'iptv-windows-player', 'packages', 'gateway');
const HEADLESS_PATH = join(GATEWAY_DIR, 'dist', 'headless.js');
const CORE_ENTRY = pathToFileURL(resolve(GATEWAY_DIR, '..', 'core', 'dist', 'index.js')).href;
const SPEC_PATH = join(REPO_ROOT, 'docs', 'openapi', 'v1.yaml');

// --- B2: skip condicional sem dist do gateway ------------------------------
// Sem o headless buildado a suíte inteira pula limpo (mensagem acionável no
// console) em vez de falhar no beforeAll. Com o gateway presente, tudo roda
// e a validação de schema segue estrita.
const GATEWAY_DIST_READY = existsSync(HEADLESS_PATH);
const GATEWAY_SKIP_MESSAGE =
  `contract-live pulado: gateway real não buildado — ${HEADLESS_PATH} ausente. ` +
  'Rode npm run build no repo principal (iptv-windows-player) ou aponte ' +
  'M3UDECK_GATEWAY_DIR para o diretório de packages/gateway buildado.';
if (!GATEWAY_DIST_READY) {
  console.warn(`[contract-live] ${GATEWAY_SKIP_MESSAGE}`);
}
const describeLive = GATEWAY_DIST_READY ? describe : describe.skip;

const GATEWAY_VERSION = '9.9.9-contract';
const bearer = String.fromCharCode(0x63, 0x30).repeat(32); // 64 hex minúsculos ('c0' x32)
const SOURCE_LIVE = 'Contrato Live';
const SOURCE_LOCAIS = 'Contrato Locais';

/** Playlist sintética: 3 canais ao vivo (um com headers), 1 filme, 1 série. */
const MAIN_M3U = [
  '#EXTM3U',
  '#EXTINF:0 tvg-id="c1" tvg-name="Canal Um" tvg-logo="http://x/logo1.png" group-title="Notícias",Canal Um',
  '#EXTVLCOPT:http-user-agent=UA/1',
  '#EXTVLCOPT:http-referrer=http://ref.example',
  'http://stream.local/live1',
  '#EXTINF:0 tvg-id="c2" group-title="Notícias",Canal Dois',
  'http://stream.local/live2',
  '#EXTINF:0 tvg-id="c3" group-title="Esportes",Canal Três',
  'http://stream.local/live3',
  '#EXTINF:0 group-title="Filmes",Filme A',
  'http://stream.local/movie-a',
  '#EXTINF:0 group-title="Séries",Serie B S01E01',
  'http://stream.local/series-b',
  '',
].join('\n');

/** Fonte com caminhos locais: a fronteira LAN redige streamUrl e 404 no stream. */
const LOCAL_M3U = [
  '#EXTM3U',
  '#EXTINF:0 group-title="Locais" tvg-logo="file:///C:/Users/joe/Pictures/logo.png",Arquivo Local',
  'file:///C:/videos/arquivo.mkv',
  '#EXTINF:0 group-title="Locais",HTTP Ok',
  'http://stream.local/ok',
  '',
].join('\n');

/** Script de semeadura (roda em subprocesso com o core real do repo principal). */
const SEED_SCRIPT = [
  'const [coreEntry, dataDir, mainM3u, localM3u, liveName, locaisName] = process.argv.slice(2);',
  'const { Store, PlaylistService, SyncService } = await import(coreEntry);',
  'const store = new Store(dataDir);',
  'const playlists = new PlaylistService(store, new SyncService(store));',
  'const live = playlists.addSource({ kind: \'file\', name: liveName, location: mainM3u });',
  'const locais = playlists.addSource({ kind: \'file\', name: locaisName, location: localM3u });',
  'const resLive = await playlists.syncSource(live.id);',
  'const resLocais = await playlists.syncSource(locais.id);',
  'console.log(JSON.stringify({',
  '  liveId: live.id, locaisId: locais.id,',
  '  parsedLive: resLive.parsedCount, parsedLocais: resLocais.parsedCount,',
  '}));',
  'store.close();',
  '',
].join('\n');

// --- HTTP bruto (transporte do harness; nada de fetch global) --------------

interface RawResponse {
  status: number;
  text: string;
}

function rawRequest(
  method: string,
  url: string,
  headers: Record<string, string> = {},
  body?: string,
): Promise<RawResponse> {
  return new Promise((resolvePromise, reject) => {
    const req = httpRequest(url, { method, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk: string) => {
        text += chunk;
      });
      res.on('end', () => resolvePromise({ status: res.statusCode ?? 0, text }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms));
}

// --- validação de schema contra o snapshot congelado -----------------------

interface SchemaNode {
  $ref?: string;
  type?: string | string[];
  enum?: readonly unknown[];
  required?: string[];
  properties?: Record<string, SchemaNode>;
  items?: SchemaNode;
  content?: Record<string, { schema?: SchemaNode }>;
}

interface SpecDocument {
  paths: Record<string, Record<string, { responses?: Record<string, SchemaNode> }>>;
  components: {
    schemas: Record<string, SchemaNode>;
    responses: Record<string, SchemaNode>;
  };
}

const SPEC = parseYaml(readFileSync(SPEC_PATH, 'utf8')) as SpecDocument;

function resolveSchema(schema: SchemaNode): SchemaNode {
  let current = schema;
  const seen = new Set<string>();
  while (current.$ref !== undefined && !seen.has(current.$ref)) {
    seen.add(current.$ref);
    const ref = current.$ref;
    if (!ref.startsWith('#/')) throw new Error(`$ref não suportado no snapshot: ${ref}`);
    const parts = ref.slice(2).split('/');
    let node: unknown = SPEC;
    for (const part of parts) {
      if (node === null || typeof node !== 'object' || !(part in node)) {
        throw new Error(`$ref inexistente no snapshot: ${ref}`);
      }
      node = (node as Record<string, unknown>)[part];
    }
    current = node as SchemaNode;
  }
  return current;
}

/** Extrai o schema de resposta de um caminho/método/status do snapshot. */
function responseSchema(pathKey: string, method: string, status: string): SchemaNode {
  const operation = SPEC.paths[pathKey]?.[method];
  const response = operation?.responses?.[status];
  if (response === undefined) {
    throw new Error(`snapshot sem resposta ${status} para ${method.toUpperCase()} ${pathKey}`);
  }
  const resolved = resolveSchema(response);
  const content = resolved.content?.['application/json'];
  if (content?.schema === undefined) {
    throw new Error(`snapshot sem schema JSON para ${method.toUpperCase()} ${pathKey} ${status}`);
  }
  return content.schema;
}

/** Schema de erro do snapshot (components/schemas/Error). */
function errorSchema(): SchemaNode {
  return resolveSchema({ $ref: '#/components/schemas/Error' });
}

const schemaFailures: string[] = [];
let schemaChecks = 0;

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function validateValue(value: unknown, schema: SchemaNode, path: string): void {
  const resolved = resolveSchema(schema);
  if (resolved.content !== undefined) {
    const json = resolved.content['application/json'];
    if (json?.schema !== undefined) validateValue(value, json.schema, path);
    return;
  }
  if (resolved.type !== undefined) {
    const types = Array.isArray(resolved.type) ? resolved.type : [resolved.type];
    const actual = typeOf(value);
    const ok = types.some((type) => {
      if (type === 'integer') return Number.isInteger(value);
      if (type === 'number') return typeof value === 'number' && Number.isFinite(value);
      return actual === type;
    });
    if (!ok) {
      schemaFailures.push(`${path}: esperado ${types.join('|')}, veio ${actual}`);
      return;
    }
  }
  if (resolved.enum !== undefined && !resolved.enum.includes(value)) {
    schemaFailures.push(`${path}: valor ${JSON.stringify(value)} fora do enum`);
  }
  if (typeOf(value) === 'object' && value !== null && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    for (const key of resolved.required ?? []) {
      if (record[key] === undefined) {
        schemaFailures.push(`${path}.${key}: campo obrigatório ausente`);
      }
    }
    for (const [key, propSchema] of Object.entries(resolved.properties ?? {})) {
      if (record[key] !== undefined) validateValue(record[key], propSchema, `${path}.${key}`);
    }
  }
  if (Array.isArray(value) && resolved.items !== undefined) {
    value.forEach((entry, index) => validateValue(entry, resolved.items as SchemaNode, `${path}[${index}]`));
  }
}

/** Valida uma resposta ao vivo contra o schema do snapshot (drift → falha). */
function checkSchema(label: string, value: unknown, schema: SchemaNode): void {
  schemaChecks += 1;
  validateValue(value, schema, label);
}

// --- captura de requisições (token só em header; profile por último) -------

interface CapturedRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
}

const captured: CapturedRequest[] = [];
const exercisedOperations = new Set<string>();

/** Transporte do SDK sob o gateway real — node:http capturado (nada de fetch global). */
const fetchImpl: FetchLike = async (url, init) => {
  captured.push({
    method: init.method ?? 'GET',
    url,
    headers: init.headers ?? {},
  });
  const res = await rawRequest(init.method ?? 'GET', url, init.headers ?? {}, init.body);
  const response: FetchResponseLike = {
    ok: res.status >= 200 && res.status < 300,
    status: res.status,
    json: () => Promise.resolve(JSON.parse(res.text) as unknown),
  };
  return response;
};

function mark(operationId: string): void {
  exercisedOperations.add(operationId);
}

// --- ciclo de vida do gateway real ------------------------------------------

let dataDir: string;
let seedScriptPath: string;
let port: number;
let base: string;
let gatewayChild: ChildProcess | null = null;
const gatewayOutput: string[] = [];
let client: ReturnType<typeof createApiClient>;
let liveSourceId = '';
let locaisSourceId = '';
/** Títulos de item → id, resolvidos no setup. */
const idByTitle = new Map<string, string>();

async function freePort(): Promise<number> {
  return new Promise((resolvePromise, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const chosen = typeof address === 'object' && address !== null ? address.port : 0;
      server.close(() => resolvePromise(chosen));
    });
  });
}

async function waitForReady(timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let last = 'sem resposta';
  while (Date.now() < deadline) {
    try {
      const res = await rawRequest('GET', `${base}/api/v1/health`);
      if (res.status === 200) return;
      last = `health HTTP ${res.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await sleep(100);
  }
  throw new Error(
    `gateway não ficou pronto em ${timeoutMs}ms (último: ${last}).\nsaída:\n${gatewayOutput.join('\n')}`,
  );
}

beforeAll(async () => {
  if (!GATEWAY_DIST_READY) return; // suíte pulada via describe.skip (B2).
  if (!existsSync(HEADLESS_PATH)) {
    throw new Error(
      `gateway real não buildado: ${HEADLESS_PATH} ausente — rode npm run build no repo principal ` +
        `(ou aponte M3UDECK_GATEWAY_DIR para packages/gateway).`,
    );
  }
  if (!existsSync(resolve(GATEWAY_DIR, '..', 'core', 'dist', 'index.js'))) {
    throw new Error(`core não buildado: ${CORE_ENTRY} ausente — rode npm run build no repo principal.`);
  }

  dataDir = mkdtempSync(join(tmpdir(), 'm3u-contract-'));
  const mainM3uPath = join(dataDir, 'main.m3u');
  const localM3uPath = join(dataDir, 'locais.m3u');
  writeFileSync(mainM3uPath, MAIN_M3U, 'utf8');
  writeFileSync(localM3uPath, LOCAL_M3U, 'utf8');
  seedScriptPath = join(dataDir, 'seed.mjs');
  writeFileSync(seedScriptPath, SEED_SCRIPT, 'utf8');

  // Semeadura pelo core real (mesmo caminho de código do Desktop).
  const seed = await new Promise<{ code: number; stdout: string; stderr: string }>((resolvePromise, reject) => {
    const child = spawn(process.execPath, [seedScriptPath, CORE_ENTRY, dataDir, mainM3uPath, localM3uPath, SOURCE_LIVE, SOURCE_LOCAIS], {
      cwd: GATEWAY_DIR,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('close', (code) => resolvePromise({ code: code ?? -1, stdout, stderr }));
  });
  if (seed.code !== 0) {
    throw new Error(`semeadura falhou (exit ${seed.code}): ${seed.stderr || seed.stdout}`);
  }
  const seeded = JSON.parse(seed.stdout) as {
    liveId: string;
    locaisId: string;
    parsedLive: number;
    parsedLocais: number;
  };
  liveSourceId = seeded.liveId;
  locaisSourceId = seeded.locaisId;
  if (seeded.parsedLive !== 5 || seeded.parsedLocais !== 2) {
    throw new Error(`semeadura inesperada: parsedLive=${seeded.parsedLive} parsedLocais=${seeded.parsedLocais}`);
  }

  // Gateway real em subprocesso.
  port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const spawned = spawn(process.execPath, [HEADLESS_PATH], {
    cwd: GATEWAY_DIR,
    env: {
      ...process.env,
      M3UDECK_DATA_DIR: dataDir,
      M3UDECK_GATEWAY_PORT: String(port),
      M3UDECK_GATEWAY_HOST: '127.0.0.1',
      M3UDECK_GATEWAY_TOKEN: bearer,
      M3UDECK_VERSION: GATEWAY_VERSION,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  gatewayChild = spawned;
  spawned.stdout?.on('data', (chunk: Buffer) => gatewayOutput.push(chunk.toString()));
  spawned.stderr?.on('data', (chunk: Buffer) => gatewayOutput.push(chunk.toString()));
  await waitForReady(20_000);

  // SDK do app sobre o gateway real — transporte node:http capturado.
  client = createApiClient({
    baseUrl: `${base}/api/v1`,
    token: bearer,
    timeoutMs: 10_000,
    fetchImpl,
  });

  // Resolve ids por título para as asserções.
  const page = await client.listCatalog({ limit: 500 });
  for (const item of page.items) {
    idByTitle.set(item.title, item.id);
  }
});

afterAll(async () => {
  if (!GATEWAY_DIST_READY) return; // nada foi semeado/subido (B2).
  if (gatewayChild !== null && gatewayChild.exitCode === null) {
    const child = gatewayChild;
    const exited = new Promise<void>((resolvePromise) => {
      child.once('close', () => resolvePromise());
    });
    // Timer explícito (não sleep) para poder cancelá-lo: um setTimeout
    // perdedor mantém o Jest vivo após o run.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<void>((resolvePromise) => {
      timer = setTimeout(resolvePromise, 5_000);
    });
    child.kill('SIGTERM');
    await Promise.race([exited, timeout]);
    if (timer !== undefined) clearTimeout(timer);
    if (child.exitCode === null) child.kill('SIGKILL');
    await sleep(200); // solta o SQLite antes de remover o data dir.
  }
  rmSync(dataDir, { recursive: true, force: true });
});

function itemId(title: string): string {
  const id = idByTitle.get(title);
  if (id === undefined) throw new Error(`item ${title} não encontrado no catálogo`);
  return id;
}

async function expectApiError(promise: Promise<unknown>, code: string, status: number): Promise<ApiError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof ApiError) {
      expect(error.code).toBe(code);
      expect(error.status).toBe(status);
      return error;
    }
    throw error;
  }
  throw new Error(`esperava ApiError ${code} (${status}), nenhuma falha ocorreu`);
}

// --- 1. health/info ---------------------------------------------------------

describeLive('health/info ao vivo', () => {
  it('GET /health é público, sem auth, e bate com o schema Health', async () => {
    mark('getHealth');
    const health = await client.getHealth();
    checkSchema('health', health, responseSchema('/health', 'get', '200'));
    expect(health).toEqual({ status: 'ok' });
    const healthRequests = captured.filter((entry) => entry.url.endsWith('/health'));
    expect(healthRequests.length).toBeGreaterThan(0);
    for (const entry of healthRequests) {
      expect(entry.headers.Authorization).toBeUndefined();
    }
  });

  it('GET /info devolve versão/capacidades do gateway real com perfil mobile', async () => {
    mark('getInfo');
    const info = await client.getInfo();
    checkSchema('info', info, responseSchema('/info', 'get', '200'));
    expect(info.version).toBe(GATEWAY_VERSION);
    expect(info.gateway.port).toBe(port);
    expect(info.gateway.profile).toBe(DEFAULT_PROFILE);
    expect(info.capabilities).toEqual({
      profiles: ['desktop', 'mobile', 'tv'],
      sync: true,
      favorite: true,
      history: true,
      stream: true,
    });
    expect(info.status).toBe('ok');
  });

  it('token errado → 401 unauthorized com envelope Error do contrato', async () => {
    // Cliente errado fora da captura de requisições (a asserção de transporte
    // no fim da suíte olha só o tráfego do cliente correto).
    const plainFetch: FetchLike = async (url, init) => {
      const res = await rawRequest(init.method ?? 'GET', url, init.headers ?? {}, init.body);
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        json: () => Promise.resolve(JSON.parse(res.text) as unknown),
      };
    };
    const wrong = createApiClient({
      baseUrl: `${base}/api/v1`,
      token: String.fromCharCode(0x64).repeat(64),
      fetchImpl: plainFetch,
    });
    await expectApiError(wrong.getInfo(), 'unauthorized', 401);
    const res = await rawRequest('GET', `${base}/api/v1/info`, {
      Authorization: `Bearer ${String.fromCharCode(0x64).repeat(64)}`,
    });
    expect(res.status).toBe(401);
    checkSchema('info-401', JSON.parse(res.text), responseSchema('/info', 'get', '401'));
  });

  it('sem token → 401 unauthorized', async () => {
    const res = await rawRequest('GET', `${base}/api/v1/sources`);
    expect(res.status).toBe(401);
    checkSchema('sources-401', JSON.parse(res.text), responseSchema('/sources', 'get', '401'));
  });

  it('perfil inválido → 400 bad_request (envelope Error do contrato)', async () => {
    const res = await rawRequest('GET', `${base}/api/v1/info?profile=tablet`, {
      Authorization: `Bearer ${bearer}`,
    });
    expect(res.status).toBe(400);
    checkSchema('info-400', JSON.parse(res.text), errorSchema());
    const parsed = JSON.parse(res.text) as { error: { code: string } };
    expect(parsed.error.code).toBe('bad_request');
  });
});

// --- 2. sources + sync -------------------------------------------------------

describeLive('sources + sync ao vivo', () => {
  it('GET /sources lista as fontes semeadas com location redigido na fronteira LAN', async () => {
    mark('listSources');
    const sources = await client.listSources();
    checkSchema('sources', sources, responseSchema('/sources', 'get', '200'));
    expect(sources.items).toHaveLength(2);
    const live = sources.items.find((source) => source.name === SOURCE_LIVE);
    const locais = sources.items.find((source) => source.name === SOURCE_LOCAIS);
    expect(live).toBeDefined();
    expect(locais).toBeDefined();
    expect(live?.id).toBe(liveSourceId);
    expect(locais?.id).toBe(locaisSourceId);
    for (const source of sources.items) {
      // Caminho local absoluto → string vazia na fronteira da LAN (ADR-004 §2).
      expect(source.kind).toBe('file');
      expect(source.location).toBe('');
      expect(source.enabled).toBe(true);
      expect(source.autoRefresh).toBe(false);
      expect(source.categoryHint).toBe('auto');
      expect(source.lastError).toBeNull();
      expect(typeof source.lastSyncedAt).toBe('string');
    }
    expect(live?.itemCount).toBe(5);
    expect(locais?.itemCount).toBe(2);
  });

  it('POST /sources/:id/sync → 202 Job; polling GET /jobs/:id até done', async () => {
    mark('syncSource');
    const job = await client.syncSource(liveSourceId);
    checkSchema('sync-202', job, responseSchema('/sources/{id}/sync', 'post', '202'));
    expect(job.id).toBeTruthy();
    expect(job.sourceId).toBe(liveSourceId);
    expect(['queued', 'running']).toContain(job.state);

    mark('getJob');
    let final = job;
    const deadline = Date.now() + 15_000;
    while (final.state === 'queued' || final.state === 'running') {
      if (Date.now() > deadline) throw new Error(`sync não concluiu: ${JSON.stringify(final)}`);
      await sleep(100);
      final = await client.getJob(job.id);
      checkSchema(`job-${final.state}`, final, responseSchema('/jobs/{id}', 'get', '200'));
    }
    expect(final.state).toBe('done');
    expect(final.progress).toBe(1);
    expect(final.itemCount).toBe(5);
    expect(final.error).toBeNull();
  });

  it('sync de fonte inexistente → 404 not_found', async () => {
    await expectApiError(client.syncSource('fonte-nao-existe'), 'not_found', 404);
  });
});

// --- 3. catálogo: paginação, FTS, filtros ------------------------------------

describeLive('catálogo paginado/FTS ao vivo', () => {
  it('página default: total 7, projeção mobile sem headers/seriesMeta', async () => {
    mark('listCatalog');
    const page = await client.listCatalog();
    const catalogSchema = responseSchema('/catalog', 'get', '200');
    checkSchema('catalog', page, catalogSchema);
    const mediaItemSchema = (catalogSchema.properties?.items as SchemaNode).items as SchemaNode;
    expect(page.total).toBe(7);
    expect(page.offset).toBe(0);
    expect(page.limit).toBe(100);
    expect(page.items).toHaveLength(7);
    for (const item of page.items) {
      checkSchema(`catalog-item-${item.title}`, item, mediaItemSchema);
      // Projeção mobile: campos exclusivos do desktop ausentes.
      expect(item.headers).toBeUndefined();
      expect(item.seriesMeta).toBeUndefined();
    }
  });

  it('paginação: limit=2 páginas distintas; offset além do total → 400', async () => {
    const first = await client.listCatalog({ limit: 2, offset: 0 });
    expect(first.items).toHaveLength(2);
    expect(first.total).toBe(7);
    const second = await client.listCatalog({ limit: 2, offset: 2 });
    expect(second.items).toHaveLength(2);
    expect(second.items.map((item) => item.id)).not.toContain(first.items[0]?.id);
    const last = await client.listCatalog({ limit: 2, offset: 6 });
    expect(last.items).toHaveLength(1);
    const beyond = await rawRequest('GET', `${base}/api/v1/catalog?offset=8&profile=mobile`, {
      Authorization: `Bearer ${bearer}`,
    });
    expect(beyond.status).toBe(400);
    checkSchema('catalog-400', JSON.parse(beyond.text), responseSchema('/catalog', 'get', '400'));
  });

  it('busca FTS5: search casa títulos', async () => {
    const canal = await client.listCatalog({ search: 'Canal' });
    expect(canal.total).toBe(3);
    expect(canal.items.map((item) => item.title).sort()).toEqual(['Canal Dois', 'Canal Três', 'Canal Um']);
    const filme = await client.listCatalog({ search: 'Filme' });
    expect(filme.total).toBe(1);
    expect(filme.items[0]?.title).toBe('Filme A');
  });

  it('filtros: category, sourceId e groupTitle', async () => {
    const live = await client.listCatalog({ category: 'live', sourceId: liveSourceId });
    expect(live.total).toBe(3);
    const movie = await client.listCatalog({ category: 'movie', sourceId: liveSourceId });
    expect(movie.total).toBe(1);
    expect(movie.items[0]?.title).toBe('Filme A');
    const esportes = await client.listCatalog({ groupTitle: 'Esportes' });
    expect(esportes.total).toBe(1);
    expect(esportes.items[0]?.title).toBe('Canal Três');
  });

  it('categoria inválida → 400 bad_request', async () => {
    const res = await rawRequest('GET', `${base}/api/v1/catalog?category=podcast&profile=mobile`, {
      Authorization: `Bearer ${bearer}`,
    });
    expect(res.status).toBe(400);
    checkSchema('catalog-category-400', JSON.parse(res.text), responseSchema('/catalog', 'get', '400'));
  });
});

// --- 4. grupos ----------------------------------------------------------------

describeLive('grupos ao vivo', () => {
  it('GET /catalog/groups agrega com contagem e categoria', async () => {
    mark('listGroups');
    const groups = await client.listGroups();
    checkSchema('groups', groups, responseSchema('/catalog/groups', 'get', '200'));
    const byName = new Map<string, { category: string; count: number }[]>();
    for (const group of groups.items) {
      const existing = byName.get(group.name) ?? [];
      existing.push({ category: group.category, count: group.count });
      byName.set(group.name, existing);
    }
    expect(byName.get('Notícias')).toEqual([{ category: 'live', count: 2 }]);
    expect(byName.get('Esportes')).toEqual([{ category: 'live', count: 1 }]);
    expect(byName.get('Filmes')).toEqual([{ category: 'movie', count: 1 }]);
    expect(byName.get('Séries')).toEqual([{ category: 'series', count: 1 }]);
    // Grupo misto da fonte local: soma das entradas vale 2 (seja qual for o corte por categoria).
    const locais = byName.get('Locais') ?? [];
    expect(locais.reduce((sum, entry) => sum + entry.count, 0)).toBe(2);
  });

  it('filtro category=live devolve só grupos ao vivo', async () => {
    const groups = await client.listGroups({ category: 'live' });
    expect(groups.items.length).toBeGreaterThan(0);
    for (const group of groups.items) {
      expect(group.category).toBe('live');
    }
  });
});

// --- 5. favorito ----------------------------------------------------------------

describeLive('favorito ao vivo', () => {
  it('POST /catalog/:id/favorite é idempotente e reflete em favoritesOnly', async () => {
    mark('setFavorite');
    const canalUm = itemId('Canal Um');
    const schema = responseSchema('/catalog/{id}/favorite', 'post', '200');
    const on = await client.setFavorite(canalUm, { favorite: true });
    checkSchema('favorite-on', on, schema);
    expect(on.id).toBe(canalUm);
    expect(on.isFavorite).toBe(true);
    const again = await client.setFavorite(canalUm, { favorite: true });
    expect(again.isFavorite).toBe(true);
    const favorites = await client.listCatalog({ favoritesOnly: true });
    expect(favorites.total).toBe(1);
    expect(favorites.items[0]?.id).toBe(canalUm);
    const off = await client.setFavorite(canalUm, { favorite: false });
    expect(off.isFavorite).toBe(false);
    const empty = await client.listCatalog({ favoritesOnly: true });
    expect(empty.total).toBe(0);
  });

  it('item inexistente → 404; corpo sem favorite → 400', async () => {
    await expectApiError(client.setFavorite('item-nao-existe', { favorite: true }), 'not_found', 404);
    const res = await rawRequest(
      'POST',
      `${base}/api/v1/catalog/${itemId('Canal Dois')}/favorite?profile=mobile`,
      { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
      JSON.stringify({}),
    );
    expect(res.status).toBe(400);
    checkSchema('favorite-400', JSON.parse(res.text), responseSchema('/catalog/{id}/favorite', 'post', '400'));
  });
});

// --- 6. histórico ------------------------------------------------------------------

describeLive('histórico ao vivo (PUT + recentes via catálogo)', () => {
  it('PUT /history/:id grava timestamp+posição e ecoa o contrato', async () => {
    mark('putHistory');
    const filmeA = itemId('Filme A');
    const schema = responseSchema('/history/{id}', 'put', '200');
    const res = await client.putHistory(filmeA, {
      lastWatchedAt: '2026-12-30T12:00:00Z',
      lastPositionSec: 42,
    });
    checkSchema('history-put', res, schema);
    expect(res.id).toBe(filmeA);
    expect(res.lastWatchedAt).toBe('2026-12-30T12:00:00Z');
    expect(res.lastPositionSec).toBe(42);

    const semPosicao = await client.putHistory(itemId('Serie B S01E01'), {
      lastWatchedAt: '2026-12-30T13:00:00Z',
    });
    expect(semPosicao.lastPositionSec).toBeUndefined();
  });

  it('recentOnly projeta lastWatchedAt/lastPositionSec no perfil mobile', async () => {
    const recent = await client.listCatalog({ recentOnly: true });
    // Os dois PUTs anteriores (Filme A com posição, Serie B sem) viram recentes.
    expect(recent.total).toBe(2);
    const filme = recent.items.find((item) => item.title === 'Filme A');
    expect(filme?.lastWatchedAt).toBe('2026-12-30T12:00:00Z');
    expect(filme?.lastPositionSec).toBe(42);
    const serie = recent.items.find((item) => item.title === 'Serie B S01E01');
    expect(serie?.lastWatchedAt).toBe('2026-12-30T13:00:00Z');
    expect(serie?.lastPositionSec).toBeUndefined();
  });

  it('corpos inválidos → 400; item inexistente → 404', async () => {
    const semTimestamp = await rawRequest(
      'PUT',
      `${base}/api/v1/history/${itemId('Filme A')}`,
      { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
      JSON.stringify({ lastPositionSec: 10 }),
    );
    expect(semTimestamp.status).toBe(400);
    checkSchema('history-400', JSON.parse(semTimestamp.text), responseSchema('/history/{id}', 'put', '400'));

    const negativa = await rawRequest(
      'PUT',
      `${base}/api/v1/history/${itemId('Filme A')}`,
      { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
      JSON.stringify({ lastWatchedAt: '2026-12-30T12:00:00Z', lastPositionSec: -1 }),
    );
    expect(negativa.status).toBe(400);

    await expectApiError(
      client.putHistory('item-nao-existe', { lastWatchedAt: '2026-12-30T12:00:00Z' }),
      'not_found',
      404,
    );
  });
});

// --- 7. stream com headers ------------------------------------------------------------

describeLive('stream ao vivo', () => {
  it('GET /stream/:id devolve URL + headers do item (Direct Play)', async () => {
    mark('getStream');
    const canalUm = itemId('Canal Um');
    const link = await client.getStream(canalUm);
    checkSchema('stream', link, responseSchema('/stream/{id}', 'get', '200'));
    expect(link.id).toBe(canalUm);
    expect(link.url).toBe('http://stream.local/live1');
    expect(link.mode).toBe('direct');
    expect(link.headers).toEqual({ userAgent: 'UA/1', referrer: 'http://ref.example' });
  });

  it('item sem headers não os inventa; mode inválido → 400; id desconhecido → 404', async () => {
    const canalDois = await client.getStream(itemId('Canal Dois'));
    expect(canalDois.headers).toBeUndefined();
    const invalido = await rawRequest('GET', `${base}/api/v1/stream/${itemId('Canal Dois')}?mode=proxy`, {
      Authorization: `Bearer ${bearer}`,
    });
    expect(invalido.status).toBe(400);
    // O snapshot só declara 200/404 para /stream/{id}; o 400 de mode inválido
    // usa o envelope Error genérico.
    checkSchema('stream-400', JSON.parse(invalido.text), errorSchema());
    await expectApiError(client.getStream('item-nao-existe'), 'not_found', 404);
  });

  it('fronteira LAN: caminho local não é streamável (404) e streamUrl é redigido', async () => {
    const page = await client.listCatalog({ sourceId: locaisSourceId });
    const local = page.items.find((item) => item.title === 'Arquivo Local');
    expect(local).toBeDefined();
    // streamUrl não-streamável é redigido para string vazia na projeção.
    expect(local?.streamUrl).toBe('');
    await expectApiError(client.getStream(local?.id ?? ''), 'not_found', 404);
    // O item http da mesma fonte continua streamável.
    const ok = await client.getStream(itemId('HTTP Ok'));
    expect(ok.url).toBe('http://stream.local/ok');
  });
});

// --- 8. DomainState (camada de domínio) sobre o gateway real --------------------------

describeLive('DomainState ao vivo', () => {
  it('favoritos: set/toggle/list com cache invalidando catálogo', async () => {
    const state = createDomainState(client);
    const canalDois = itemId('Canal Dois');
    await state.favorites.set(canalDois, true);
    const list = await state.favorites.list();
    expect(list.items.map((item) => item.id)).toContain(canalDois);
    const toggled = await state.favorites.toggle(canalDois);
    expect(toggled.isFavorite).toBe(false);
    const afterToggle = await state.favorites.list();
    expect(afterToggle.items.map((item) => item.id)).not.toContain(canalDois);
  });

  it('histórico: record/lastPosition/listRecent sobre o gateway real', async () => {
    const state = createDomainState(client);
    const serieB = itemId('Serie B S01E01');
    await state.history.record(serieB, 7);
    expect(state.history.lastPosition(serieB)).toBe(7);
    const recent = await state.history.listRecent();
    expect(recent.items.map((item) => item.id)).toContain(serieB);
  });

  it('sync manual: start com onProgress até done', async () => {
    const state = createDomainState(client);
    const estados: string[] = [];
    const final = await state.sync.start(liveSourceId, {
      onProgress: (progress) => {
        estados.push(progress.state);
        // progress é null nas fases sem banda (download sem totalBytes).
        if (progress.progress !== null) {
          expect(progress.progress).toBeGreaterThanOrEqual(0);
          expect(progress.progress).toBeLessThanOrEqual(1);
        }
      },
    });
    expect(final.state).toBe('done');
    expect(final.itemCount).toBe(5);
    expect(estados.length).toBeGreaterThan(0);
  });
});

// --- 9. drift de contrato: cobertura total + schemas + regras de transporte ----------

describeLive('drift de contrato', () => {
  it('as 10 operações do snapshot foram exercitadas ao vivo', () => {
    const esperadas = CLIENT_ENDPOINTS.map((endpoint) => endpoint.operationId).sort();
    expect([...exercisedOperations].sort()).toEqual(esperadas);
    expect(exercisedOperations.size).toBe(10);
  });

  it('toda resposta validada contra o snapshot passou (sem drift)', () => {
    expect(schemaChecks).toBeGreaterThanOrEqual(20);
    expect(schemaFailures).toEqual([]);
  });

  it('token só em header; profile=mobile sempre por último na query', () => {
    expect(captured.length).toBeGreaterThan(10);
    for (const entry of captured) {
      expect(entry.url).not.toContain(bearer);
      const isHealth = new URL(entry.url).pathname === '/api/v1/health';
      if (isHealth) {
        expect(entry.headers.Authorization).toBeUndefined();
      } else {
        expect(entry.headers.Authorization).toBe(`Bearer ${bearer}`);
      }
      const queryIndex = entry.url.indexOf('?');
      if (queryIndex >= 0) {
        const params = entry.url.slice(queryIndex + 1).split('&');
        const profileParams = params.filter((param) => param.startsWith('profile='));
        if (profileParams.length > 0) {
          expect(params[params.length - 1]).toBe('profile=mobile');
        }
      }
    }
  });
});