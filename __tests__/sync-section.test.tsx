/**
 * Testes da seção de sync manual (M7-07): carga de fontes (GET
 * /sources), pré-seleção da fonte habilitada, disparo do sync (POST
 * /sources/:id/sync + polling GET /jobs/:id) com progresso exibido em
 * cada estado do job, falha com nova tentativa, ausência de fontes e
 * falha na carga das fontes. O polling é controlado por sleep
 * injetável (sem timers reais).
 */
import { act, createElement } from 'react';
import { Text } from 'react-native';
import TestRenderer from 'react-test-renderer';
import { ApiError } from '../src/api';
import type { Info, Job, PlaylistSource, SourcesResponse } from '../src/api';
import { DomainState } from '../src/state';
import { PairedContext } from '../src/ui/paired-context';
import type { PairedValue } from '../src/ui/pairing-gate';
import { SyncSection, syncProgressText } from '../src/ui/screens/SyncSection';
import { FakeClient } from './state-fake-client';

const TOKEN = 'a'.repeat(64);
const INFO: Info = {
  version: '9.9.9-test',
  gateway: { port: 8787, profile: 'mobile' },
  capabilities: { profiles: ['mobile'], sync: true, favorite: true, history: true, stream: true },
};

function source(id: string, name: string, enabled = true): PlaylistSource {
  return {
    id,
    name,
    kind: 'url',
    location: 'http://lists.local/playlist.m3u',
    categoryHint: 'auto',
    enabled,
    autoRefresh: false,
    lastSyncedAt: '2026-12-30T18:00:00.000Z',
    itemCount: 120,
    lastError: null,
  };
}

interface SyncSetupOptions {
  sources?: PlaylistSource[];
  jobs?: Job[];
  failListSources?: boolean;
}

function syncSetup(options: SyncSetupOptions = {}) {
  const fake = new FakeClient({ jobs: options.jobs });
  const listSourcesCalls: number[] = [];
  const client = Object.assign(fake, {
    listSources: async (): Promise<SourcesResponse> => {
      listSourcesCalls.push(1);
      if (options.failListSources) throw new ApiError('internal', 'fontes indisponíveis', 0);
      return { items: options.sources ?? [source('src-1', 'Principal')] };
    },
  }) as unknown as PairedValue['client'];
  const value: PairedValue = {
    client,
    info: INFO,
    credentials: { baseUrl: 'http://127.0.0.1:8787/api/v1', token: TOKEN },
    domain: new DomainState(fake),
    unpair: () => {},
  };
  return { value, fake, listSourcesCalls };
}

function allText(tree: TestRenderer.ReactTestRenderer): string {
  return tree.root
    .findAllByType(Text)
    .map((el) => flatten(el.props.children))
    .join('\n');
}

function flatten(node: unknown): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(flatten).join('');
  return '';
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function press(tree: TestRenderer.ReactTestRenderer, testID: string): Promise<void> {
  await act(async () => {
    await tree.root.findByProps({ testID }).props.onPress();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function renderSection(value: PairedValue, sleep?: (ms: number) => Promise<void>) {
  let tree!: TestRenderer.ReactTestRenderer;
  act(() => {
    tree = TestRenderer.create(
      createElement(PairedContext.Provider, { value }, createElement(SyncSection, { sleep })),
    );
  });
  return tree;
}

/** Sleep controlável: cada release() libera um poll do loop. */
function deferredSleep() {
  let release: (() => void) | null = null;
  const sleep = (): Promise<void> =>
    new Promise((resolve) => {
      release = () => resolve();
    });
  return {
    sleep,
    release: (): void => {
      const pending = release;
      release = null;
      pending?.();
    },
  };
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('SyncSection — fontes', () => {
  it('carrega as fontes e pré-seleciona a habilitada', async () => {
    const { value } = syncSetup({
      sources: [source('src-0', 'Desabilitada', false), source('src-1', 'Principal')],
    });
    const tree = renderSection(value);
    await flush();
    expect(tree.root.findByProps({ testID: 'source-row-src-0' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'source-row-src-1' })).toBeTruthy();
    const selected = tree.root.findByProps({ testID: 'source-row-src-1' }).props.accessibilityState;
    expect(selected.selected).toBe(true);
    const unselected = tree.root.findByProps({ testID: 'source-row-src-0' }).props.accessibilityState;
    expect(unselected.selected).toBe(false);
    const button = tree.root.findByProps({ testID: 'sync-button' });
    expect(button.props.accessibilityState.disabled).toBe(false);
  });

  it('sem fontes cadastrada o sync fica indisponível', async () => {
    const { value } = syncSetup({ sources: [] });
    const tree = renderSection(value);
    await flush();
    expect(allText(tree)).toContain('Nenhuma fonte cadastrada no gateway.');
    expect(tree.root.findAllByProps({ testID: 'sync-button' })).toHaveLength(0);
  });

  it('falha na carga das fontes mostra o motivo', async () => {
    const { value } = syncSetup({ failListSources: true });
    const tree = renderSection(value);
    await flush();
    expect(allText(tree)).toContain('fontes indisponíveis');
    expect(tree.root.findByProps({ testID: 'sync-sources-error' })).toBeTruthy();
  });

  it('selecionar outra fonte dispara o sync dela', async () => {
    const { value, fake } = syncSetup({
      sources: [source('src-1', 'Principal'), source('src-2', 'Secundária')],
    });
    const tree = renderSection(value, async () => {});
    await flush();
    await press(tree, 'source-row-src-2');
    await press(tree, 'sync-button');
    await flush();
    expect(fake.syncSourceCalls).toEqual(['src-2']);
  });
});

describe('SyncSection — progresso do job', () => {
  it('exibe fila → porcentagem/itens → concluído, e recarrega as fontes ao fim', async () => {
    const control = deferredSleep();
    const { value, listSourcesCalls } = syncSetup({
      jobs: [
        { id: 'job-1', state: 'running', progress: 0.4, itemCount: 5 },
        { id: 'job-1', state: 'done', itemCount: 12 },
      ],
    });
    const tree = renderSection(value, control.sleep);
    await flush();
    await press(tree, 'sync-button');
    await flush();
    // Primeiro emit: job aceito na fila; botão bloqueia enquanto roda.
    expect(allText(tree)).toContain('Na fila…');
    expect(tree.root.findByProps({ testID: 'sync-button' }).props.accessibilityState.disabled).toBe(true);
    // Poll 1: running 40% com 5 itens.
    await act(async () => {
      control.release();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(allText(tree)).toContain('Sincronizando… 40% · 5 itens');
    const fill = tree.root.findByProps({ testID: 'sync-progress-fill' }).props.style;
    const flat = (Array.isArray(fill) ? fill : [fill]).flatMap((entry) =>
      Object.entries(entry as Record<string, unknown>),
    );
    expect(flat).toContainEqual(['width', '40%']);
    // Poll 2: concluído — resumo e recarga das fontes (lastSyncedAt obsoleto).
    await act(async () => {
      control.release();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(allText(tree)).toContain('Sincronizado — 12 itens.');
    expect(tree.root.findByProps({ testID: 'sync-done' })).toBeTruthy();
    expect(listSourcesCalls).toHaveLength(2);
    expect(tree.root.findByProps({ testID: 'sync-button' }).props.accessibilityState.disabled).toBe(false);
  });

  it('job com erro mostra a mensagem e permite nova tentativa', async () => {
    const control = deferredSleep();
    const { value, fake } = syncSetup({
      jobs: [{ id: 'job-1', state: 'error', error: 'playlist inacessível' }],
    });
    const tree = renderSection(value, control.sleep);
    await flush();
    await press(tree, 'sync-button');
    await flush();
    await act(async () => {
      control.release();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(allText(tree)).toContain('playlist inacessível');
    expect(tree.root.findByProps({ testID: 'sync-error' })).toBeTruthy();
    // Nova tentativa com o mesmo botão.
    await press(tree, 'sync-button');
    await flush();
    expect(fake.syncSourceCalls).toHaveLength(2);
    await act(async () => {
      control.release();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(allText(tree)).toContain('playlist inacessível');
  });

  it('syncProgressText formata cada estado do job', () => {
    expect(syncProgressText({ jobId: 'j', state: 'queued', progress: null })).toBe('Na fila…');
    expect(syncProgressText({ jobId: 'j', state: 'running', progress: 0.42, itemCount: 7 })).toBe(
      'Sincronizando… 42% · 7 itens',
    );
    expect(syncProgressText({ jobId: 'j', state: 'running', progress: null })).toBe('Sincronizando…');
    expect(syncProgressText({ jobId: 'j', state: 'done', progress: null })).toBe('Sincronizado');
    expect(syncProgressText({ jobId: 'j', state: 'error', progress: null, error: 'x' })).toBe(
      'Falha no sync: x',
    );
  });
});