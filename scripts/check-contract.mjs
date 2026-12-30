#!/usr/bin/env node
/**
 * check:contract — valida o snapshot congelado de docs/openapi/v1.yaml
 * contra a superfície de contrato usada pelo cliente mobile
 * (src/contract/endpoints.json).
 *
 * 1. Valida a estrutura do snapshot (OpenAPI 3.x, info, servers, paths,
 *    operationIds, components.schemas).
 * 2. Cruza cada endpoint declarado pelo cliente com o spec: caminho,
 *    método e operationId precisam existir no snapshot.
 *
 * Sai com código 0 quando tudo bate, 1 na primeira divergência.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SPEC_PATH = resolve(root, 'docs', 'openapi', 'v1.yaml');
const CLIENT_PATH = resolve(root, 'src', 'contract', 'endpoints.json');

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options'];

const errors = [];
const fail = (msg) => errors.push(msg);

// --- 1. Snapshot estrutural ---------------------------------------------
let spec;
try {
  spec = parse(readFileSync(SPEC_PATH, 'utf8'));
} catch (err) {
  console.error(`[check:contract] não foi possível ler/parsar ${SPEC_PATH}: ${err.message}`);
  process.exit(1);
}

if (typeof spec.openapi !== 'string' || !spec.openapi.startsWith('3.')) {
  fail(`openapi esperado 3.x, encontrado: ${JSON.stringify(spec.openapi)}`);
}
if (!spec.info?.title) fail('info.title ausente');
if (!spec.info?.version) fail('info.version ausente');
if (!Array.isArray(spec.servers) || spec.servers.length === 0) {
  fail('servers ausente ou vazio');
}
if (!spec.paths || typeof spec.paths !== 'object' || Object.keys(spec.paths).length === 0) {
  fail('paths ausente ou vazio');
}
if (!spec.components?.schemas || Object.keys(spec.components.schemas).length === 0) {
  fail('components.schemas ausente ou vazio');
}

/** operationIds declarados no spec, por caminho. */
const specOperations = new Map();
if (spec.paths && typeof spec.paths === 'object') {
  for (const [pathKey, item] of Object.entries(spec.paths)) {
    if (!item || typeof item !== 'object') {
      fail(`paths.${pathKey} não é um objeto`);
      continue;
    }
    const ops = [];
    for (const [key, op] of Object.entries(item)) {
      if (!HTTP_METHODS.includes(key)) continue; // $ref, parameters, etc.
      if (!op || typeof op !== 'object') {
        fail(`paths.${pathKey}.${key} não é um objeto`);
        continue;
      }
      if (!op.operationId) fail(`paths.${pathKey}.${key} sem operationId`);
      ops.push({ method: key, operationId: op.operationId });
    }
    if (ops.length === 0) fail(`paths.${pathKey} sem nenhuma operação HTTP`);
    specOperations.set(pathKey, ops);
  }
}

// --- 2. Cruzamento com o cliente ----------------------------------------
let client;
try {
  client = JSON.parse(readFileSync(CLIENT_PATH, 'utf8'));
} catch (err) {
  console.error(`[check:contract] não foi possível ler ${CLIENT_PATH}: ${err.message}`);
  process.exit(1);
}

const clientEndpoints = Array.isArray(client.endpoints) ? client.endpoints : [];
if (clientEndpoints.length === 0) fail('src/contract/endpoints.json sem endpoints');

const usedOperationIds = new Set();
for (const ep of clientEndpoints) {
  const { path: epPath, method, operationId } = ep;
  if (!epPath || !method || !operationId) {
    fail(`endpoint inválido no cliente: ${JSON.stringify(ep)}`);
    continue;
  }
  const ops = specOperations.get(epPath);
  if (!ops) {
    fail(`cliente usa ${method.toUpperCase()} ${epPath}, mas o snapshot não tem esse caminho`);
    continue;
  }
  const match = ops.find((o) => o.method === method);
  if (!match) {
    fail(`cliente usa ${method.toUpperCase()} ${epPath}, mas o spec só tem: ${ops.map((o) => o.method).join(', ')}`);
    continue;
  }
  if (match.operationId !== operationId) {
    fail(
      `operationId divergente em ${method.toUpperCase()} ${epPath}: cliente=${operationId}, spec=${match.operationId}`
    );
    continue;
  }
  usedOperationIds.add(operationId);
}

// Informativo: operações do spec que o cliente ainda não usa.
const unused = [];
for (const [pathKey, ops] of specOperations) {
  for (const op of ops) {
    if (!usedOperationIds.has(op.operationId)) unused.push(`${op.method.toUpperCase()} ${pathKey} (${op.operationId})`);
  }
}

// --- 3. Relatório ---------------------------------------------------------
if (errors.length > 0) {
  console.error('[check:contract] FALHOU:');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}

console.log(`[check:contract] OK — snapshot ${SPEC_PATH.replace(root + '\\', '')} válido (OpenAPI ${spec.openapi}, ${specOperations.size} caminhos).`);
console.log(`[check:contract] Cliente usa ${usedOperationIds.size}/${clientEndpoints.length} endpoints, todos batendo com o spec.`);
if (unused.length > 0) {
  console.log(`[check:contract] Operações do spec ainda não usadas pelo cliente: ${unused.join('; ')}`);
}
process.exit(0);