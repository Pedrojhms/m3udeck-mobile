#!/usr/bin/env node
/**
 * Smoke de pareamento contra um gateway REAL (critério de aceite do M7-03:
 * "pareamento reproduzível com gateway real da LAN").
 *
 * Compila src/api + src/pairing (session puxa input/handshake/storage) para
 * CJS num diretório temporário com o tsc do projeto e roda o fluxo de
 * verdade contra o gateway informado — mesmo código que os testes de unidade
 * exercise.
 *
 * Modos:
 *   handshake simples:
 *     node scripts/pair-smoke.mjs --host 192.168.0.10 --port 8787 --token-file token.txt
 *     node scripts/pair-smoke.mjs --host 192.168.0.10 --port 9999 --token-file token.txt --expect unreachable
 *   caminho de aparelho (--cycle): parseia o QR m3udeck:// SEM o URL do Node
 *     (o URL do React Native só reconhece https?://), pareia contra o gateway
 *     real, persiste num store de arquivo que valida chaves como o
 *     expo-secure-store (/^[\w.-]+$/), e simula kill/reopen do app spawnando
 *     este mesmo script em --restore, que lê o store, restaura a sessão e
 *     pareia de novo. Exit 0 só com as duas fases ok.
 *     node scripts/pair-smoke.mjs --host 192.168.0.10 --port 8787 --token-file token.txt --cycle store.json
 *   fase de restore usada pelo --cycle (não chama manualmente):
 *     node scripts/pair-smoke.mjs --restore store.json
 *
 * Saída: JSON do resultado no stdout. Exit: 0 pareado (ou --expect satisfeito),
 * 2 token inválido, 3 inacessível, 4 server_error, 5 restore sem credencial,
 * 1 uso/compilação/espera errada.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { request as httpRequest } from 'node:http';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCRIPT = fileURLToPath(import.meta.url);

function parseArgs(argv) {
  const args = { timeoutMs: 5000 };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case '--host':
        args.host = argv[++i];
        break;
      case '--port':
        args.port = argv[++i];
        break;
      case '--token':
        args.token = argv[++i];
        args.tokenFromShell = true;
        break;
      case '--token-file':
        args.tokenFile = argv[++i];
        break;
      case '--url':
        args.url = argv[++i];
        break;
      case '--expect':
        args.expect = argv[++i];
        break;
      case '--cycle':
        args.cycle = argv[++i];
        break;
      case '--restore':
        args.restore = argv[++i];
        break;
      case '--timeout-ms':
        args.timeoutMs = Number(argv[++i]);
        break;
      default:
        throw new Error(`argumento desconhecido: ${arg}`);
    }
  }
  if (args.tokenFile) {
    args.token = readFileSync(args.tokenFile, 'utf8').trim();
  }
  if (args.tokenFromShell) {
    // Nitpick da rodada 3: token no argv do shell fica no histórico e na
    // listagem de processos — preferir --token-file.
    console.error('[pair:smoke] aviso: --token no shell fica no histórico/processos; prefira --token-file');
  }
  if (!args.restore && !args.token) {
    throw new Error('--token <64 hex> — ou --token-file');
  }
  if (!args.restore && !args.url && (!args.host || !args.port)) {
    throw new Error('informe --host e --port, ou --url');
  }
  if (args.expect && !['paired', 'invalid_token', 'unreachable', 'server_error'].includes(args.expect)) {
    throw new Error('--expect deve ser paired|invalid_token|unreachable|server_error');
  }
  return args;
}

/** Adaptador fetch→node:http (mesmo padrão dos testes de unidade). */
function nodeFetchAdapter() {
  return (url, init) =>
    new Promise((resolve, reject) => {
      const req = httpRequest(url, { method: init?.method ?? 'GET', headers: init?.headers }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          const status = res.statusCode ?? 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            json: () =>
              body === '' ? Promise.reject(new Error('corpo vazio')) : Promise.resolve(JSON.parse(body)),
          });
        });
      });
      req.on('error', reject);
      const signal = init?.signal;
      if (signal) {
        if (signal.aborted) {
          req.destroy();
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
        } else {
          signal.addEventListener(
            'abort',
            () => {
              req.destroy();
              reject(Object.assign(new Error('aborted'), { name: 'AbortError' }));
            },
            { once: true },
          );
        }
      }
      req.end();
    });
}

/**
 * Store de arquivo que reproduz as duas restrições do expo-secure-store no
 * caminho de aparelho: validação de chave /^[\w.-]+$/ (lança como o
 * ensureValidKey real) e persistência fora do processo (o "restart" do app
 * lê o mesmo arquivo).
 */
function fileBackedStore(file) {
  const KEY_PATTERN = /^[\w.-]+$/;
  const read = () => {
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      return {};
    }
  };
  const write = (map) => writeFileSync(file, JSON.stringify(map), 'utf8');
  const ensureKey = (key) => {
    if (!KEY_PATTERN.test(key)) {
      throw new Error(`Invalid key provided to SecureStore: ${key}`);
    }
  };
  return {
    getItemAsync: async (key) => {
      ensureKey(key);
      const map = read();
      return key in map ? map[key] : null;
    },
    setItemAsync: async (key, value) => {
      ensureKey(key);
      const map = read();
      map[key] = value;
      write(map);
    },
    deleteItemAsync: async (key) => {
      ensureKey(key);
      const map = read();
      delete map[key];
      write(map);
    },
  };
}

function compilePairingSources() {
  const outDir = mkdtempSync(path.join(tmpdir(), 'm3udeck-pair-smoke-'));
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  const result = spawnSync(
    process.execPath,
    [
      tsc,
      path.join(ROOT, 'src/pairing/session.ts'),
      path.join(ROOT, 'src/pairing/storage.ts'),
      '--outDir', outDir,
      '--rootDir', path.join(ROOT, 'src'),
      '--ignoreConfig',
      '--module', 'commonjs',
      '--target', 'es2022',
      '--strict',
      '--esModuleInterop',
      '--skipLibCheck',
    ],
    { cwd: ROOT, encoding: 'utf8' },
  );
  if (result.status !== 0) {
    rmSync(outDir, { recursive: true, force: true });
    throw new Error(`tsc falhou (${result.status}):\n${result.stdout}${result.stderr}`);
  }
  return outDir;
}

/**
 * Carrega os módulos compilados. O require de 'expo-secure-store' é
 * interceptado: fora do aparelho o módulo nativo não existe, e o smoke
 * sempre injeta um store — se o código caísse no store default, o stub
 * lança e o erro aparece.
 */
function loadCompiled(outDir) {
  const originalLoad = Module._load;
  Module._load = function (request, parent, isMain) {
    if (request === 'expo-secure-store') {
      const unavailable = () => {
        throw new Error('expo-secure-store nativo indisponível fora do aparelho — injete um store');
      };
      return { getItemAsync: unavailable, setItemAsync: unavailable, deleteItemAsync: unavailable };
    }
    return originalLoad.apply(this, arguments);
  };
  try {
    const require = createRequire(path.join(outDir, 'smoke.cjs'));
    return {
      api: require(path.join(outDir, 'api', 'index.js')),
      input: require(path.join(outDir, 'pairing', 'input.js')),
      handshake: require(path.join(outDir, 'pairing', 'handshake.js')),
      session: require(path.join(outDir, 'pairing', 'session.js')),
      storage: require(path.join(outDir, 'pairing', 'storage.js')),
    };
  } finally {
    Module._load = originalLoad;
  }
}

/** Roda `fn` sem o URL global — o URL do React Native não reconhece m3udeck://. */
function withoutGlobalUrl(fn) {
  const savedUrl = globalThis.URL;
  delete globalThis.URL;
  try {
    return fn();
  } finally {
    globalThis.URL = savedUrl;
  }
}

function reasonExitCode(result) {
  if (result.ok) return 0;
  if (result.reason === 'invalid_token') return 2;
  if (result.reason === 'unreachable') return 3;
  return 4;
}

function summarize(result, baseUrl) {
  return result.ok
    ? { ok: true, baseUrl, info: result.info }
    : {
        ok: false,
        baseUrl,
        reason: result.reason,
        error: { code: result.error.code, status: result.error.status, message: result.error.message },
      };
}

/** Fase --restore: kill/reopen do app — lê o store e pareia de novo. */
async function runRestore(args, outDir) {
  const mods = loadCompiled(outDir);
  const session = await mods.session.restorePairing({
    store: fileBackedStore(args.restore),
    timeoutMs: args.timeoutMs,
    fetchImpl: nodeFetchAdapter(),
    persist: false,
  });
  if (!session) {
    console.error(`restore: nenhuma credencial em ${args.restore}`);
    process.exitCode = 5;
    return;
  }
  const result = await session.start();
  const credentials = await mods.storage.loadCredentials(fileBackedStore(args.restore));
  console.log(
    JSON.stringify(
      {
        phase: 'restore',
        ...summarize(result, credentials?.baseUrl ?? '(desconhecida)'),
      },
      null,
      2,
    ),
  );
  process.exitCode = reasonExitCode(result);
}

/** Fase --cycle: QR sem URL do Node → pareamento → store validado → restart. */
async function runCycle(args, outDir) {
  const mods = loadCompiled(outDir);
  const qr = `m3udeck://${args.host}:${args.port}?token=${args.token}`;
  // O parse do QR roda sem o URL global: no aparelho quem parseia é o URL do
  // React Native, que só reconhece https?:// — se o parser dependesse dele,
  // aqui estouraria.
  const parsed = withoutGlobalUrl(() => mods.input.parsePairingInput(qr));
  const session = mods.session.connectPairing({
    input: qr,
    timeoutMs: args.timeoutMs,
    fetchImpl: nodeFetchAdapter(),
    store: fileBackedStore(args.cycle),
  });
  const paired = await session.start();
  console.log(JSON.stringify({ phase: 'pair', ...summarize(paired, parsed.baseUrl) }, null, 2));
  if (!paired.ok) {
    process.exitCode = reasonExitCode(paired);
    return;
  }
  // Kill/reopen: processo novo lê o mesmo arquivo de store e restaura.
  const childExit = await new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      [SCRIPT, '--restore', args.cycle, '--timeout-ms', String(args.timeoutMs)],
      { stdio: 'inherit' },
    );
    child.on('close', resolve);
  });
  if (childExit !== 0) {
    console.error(`restore (restart do app) falhou com exit ${childExit}`);
    process.exitCode = 1;
    return;
  }
  process.exitCode = 0;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outDir = compilePairingSources();
  try {
    if (args.restore) {
      await runRestore(args, outDir);
      return;
    }
    if (args.cycle) {
      await runCycle(args, outDir);
      return;
    }
    const mods = loadCompiled(outDir);
    const input = args.url ?? `http://${args.host}:${args.port}`;
    const { baseUrl, token } = withoutGlobalUrl(() => mods.input.parsePairingInput(input, args.token));
    const client = mods.api.createApiClient({
      baseUrl,
      token,
      timeoutMs: args.timeoutMs,
      fetchImpl: nodeFetchAdapter(),
    });
    const result = await mods.handshake.handshake(client);
    console.log(JSON.stringify({ phase: 'handshake', ...summarize(result, baseUrl) }, null, 2));
    if (args.expect) {
      const actual = result.ok ? 'paired' : result.reason;
      if (actual !== args.expect) {
        console.error(`esperava ${args.expect}, obtive ${actual}`);
        process.exitCode = 1;
        return;
      }
      // --expect satisfeito é sucesso: exit 0 (antes saía 2/3/4 e atrapalhava CI).
      process.exitCode = 0;
      return;
    }
    process.exitCode = reasonExitCode(result);
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});