#!/usr/bin/env node
/**
 * Smoke de pareamento contra um gateway REAL (critério de aceite do M7-03:
 * "pareamento reproduzível com gateway real da LAN").
 *
 * Compila src/api + src/pairing (input/handshake) para CJS num diretório
 * temporário com o tsc do projeto e roda o handshake de verdade contra o
 * gateway informado — mesmo código que os testes de unidade exercise.
 *
 * Uso:
 *   node scripts/pair-smoke.mjs --host 192.168.0.10 --port 8787 --token <64hex>
 *   node scripts/pair-smoke.mjs --url http://192.168.0.10:8787 --token <64hex> --expect paired
 *   node scripts/pair-smoke.mjs --host 192.168.0.10 --port 8787 --token <64hex> --expect invalid_token
 *   node scripts/pair-smoke.mjs --host 192.168.0.10 --port 9999 --token <64hex> --expect unreachable
 *
 * Saída: JSON do resultado no stdout. Exit: 0 pareado, 2 token inválido,
 * 3 inacessível, 4 server_error, 1 uso/compilação/espera errada.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { request as httpRequest } from 'node:http';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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
  if (!args.token) throw new Error('--token obrigatório (64 hex) — ou --token-file');
  if (!args.url && (!args.host || !args.port)) {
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

function compilePairingSources() {
  const outDir = mkdtempSync(path.join(tmpdir(), 'm3udeck-pair-smoke-'));
  const tsc = path.join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  const result = spawnSync(
    process.execPath,
    [
      tsc,
      path.join(ROOT, 'src/api/index.ts'),
      path.join(ROOT, 'src/pairing/input.ts'),
      path.join(ROOT, 'src/pairing/handshake.ts'),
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

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const outDir = compilePairingSources();
  try {
    const require = createRequire(path.join(outDir, 'smoke.cjs'));
    const { createApiClient } = require(path.join(outDir, 'api', 'index.js'));
    const { parsePairingInput } = require(path.join(outDir, 'pairing', 'input.js'));
    const { handshake } = require(path.join(outDir, 'pairing', 'handshake.js'));

    const input = args.url ?? `http://${args.host}:${args.port}`;
    const { baseUrl, token } = parsePairingInput(input, args.token);
    const client = createApiClient({
      baseUrl,
      token,
      timeoutMs: args.timeoutMs,
      fetchImpl: nodeFetchAdapter(),
    });
    const result = await handshake(client);

    const summary = result.ok
      ? { ok: true, baseUrl, info: result.info }
      : {
          ok: false,
          baseUrl,
          reason: result.reason,
          error: { code: result.error.code, status: result.error.status, message: result.error.message },
        };
    console.log(JSON.stringify(summary, null, 2));

    if (args.expect) {
      const actual = result.ok ? 'paired' : result.reason;
      if (actual !== args.expect) {
        console.error(`esperava ${args.expect}, obtive ${actual}`);
        process.exitCode = 1;
        return;
      }
    }
    process.exitCode = result.ok ? 0 : result.reason === 'invalid_token' ? 2 : result.reason === 'unreachable' ? 3 : 4;
  } finally {
    rmSync(outDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});