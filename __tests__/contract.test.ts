import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const specPath = resolve(root, 'docs', 'openapi', 'v1.yaml');
const clientPath = resolve(root, 'src', 'contract', 'endpoints.json');

interface SpecOperation {
  operationId?: string;
}
interface Spec {
  openapi: string;
  info: { title: string; version: string };
  servers: { url: string }[];
  paths: Record<string, Record<string, SpecOperation>>;
  components: {
    securitySchemes: Record<string, { type: string }>;
    parameters: Record<string, { schema: { enum?: string[] } }>;
    schemas: Record<string, unknown>;
  };
}

const spec = parse(readFileSync(specPath, 'utf8')) as Spec;

const HTTP_METHODS = ['get', 'post', 'put', 'patch', 'delete'];

describe('contract snapshot (docs/openapi/v1.yaml)', () => {
  it('is a valid OpenAPI 3.x document', () => {
    expect(spec.openapi).toMatch(/^3\./);
    expect(spec.info.title).toBe('M3UDeck Gateway/BFF API');
    expect(spec.info.version).toBe('1.0.0');
    expect(spec.servers[0].url).toContain('http://');
    expect(Object.keys(spec.paths).length).toBeGreaterThan(0);
    expect(Object.keys(spec.components.schemas).length).toBeGreaterThan(0);
  });

  it('declares an operationId on every operation', () => {
    for (const [, item] of Object.entries(spec.paths)) {
      for (const [key, op] of Object.entries(item)) {
        if (HTTP_METHODS.includes(key)) {
          expect(op.operationId).toBeTruthy();
        }
      }
    }
  });

  it('exposes the 10 /api/v1 routes of the contract', () => {
    expect(Object.keys(spec.paths).sort()).toEqual(
      [
        '/catalog',
        '/catalog/groups',
        '/catalog/{id}/favorite',
        '/health',
        '/history/{id}',
        '/info',
        '/jobs/{id}',
        '/sources',
        '/sources/{id}/sync',
        '/stream/{id}',
      ].sort()
    );
  });

  it('uses bearerAuth and the mobile BFF profile', () => {
    expect(spec.components.securitySchemes.bearerAuth.type).toBe('http');
    expect(spec.components.parameters.Profile.schema.enum).toContain('mobile');
  });
});

describe('client contract surface (src/contract/endpoints.json)', () => {
  const client = JSON.parse(readFileSync(clientPath, 'utf8')) as {
    endpoints: { path: string; method: string; operationId: string }[];
  };

  it('covers every operation in the snapshot', () => {
    const specOps = new Set<string>();
    for (const [pathKey, item] of Object.entries(spec.paths)) {
      for (const key of Object.keys(item)) {
        if (HTTP_METHODS.includes(key)) {
          specOps.add(`${key} ${pathKey}`);
        }
      }
    }
    const clientOps = new Set(client.endpoints.map((e) => `${e.method} ${e.path}`));
    expect([...specOps].sort()).toEqual([...clientOps].sort());
  });
});

describe('npm run check:contract', () => {
  it('exits 0 against the frozen snapshot', () => {
    const out = execFileSync(process.execPath, [resolve(root, 'scripts', 'check-contract.mjs')], {
      encoding: 'utf8',
    });
    expect(out).toContain('[check:contract] OK');
  });
});