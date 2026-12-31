/**
 * Testes da tela Recentes (M7-07): lista via DomainState.history
 * (recentOnly) com "assistido em" e posição retomável, estados de
 * carregando/erro/vazio e abertura do item para o player (M7-08).
 */
import { act, createElement } from 'react';
import { RefreshControl, Text } from 'react-native';
import TestRenderer from 'react-test-renderer';
import { ApiError } from '../src/api';
import type { CatalogQuery, CatalogResponse, Info, MediaItem } from '../src/api';
import { DomainState } from '../src/state';
import { PairedContext } from '../src/ui/paired-context';
import type { PairedValue } from '../src/ui/pairing-gate';
import { RecentScreen } from '../src/ui/screens/RecentScreen';
import { FakeClient, mediaItem } from './state-fake-client';

const TOKEN = 'a'.repeat(64);
const INFO: Info = {
  version: '9.9.9-test',
  gateway: { port: 8787, profile: 'mobile' },
  capabilities: { profiles: ['mobile'], sync: true, favorite: true, history: true, stream: true },
};

function paired(fake: FakeClient): PairedValue {
  return {
    client: fake as unknown as PairedValue['client'],
    info: INFO,
    credentials: { baseUrl: 'http://127.0.0.1:8787/api/v1', token: TOKEN },
    domain: new DomainState(fake),
    unpair: () => {},
  };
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

function renderScreen(value: PairedValue, onOpenItem?: (item: MediaItem) => void) {
  let tree!: TestRenderer.ReactTestRenderer;
  act(() => {
    tree = TestRenderer.create(
      createElement(
        PairedContext.Provider,
        { value },
        createElement(RecentScreen, { onOpenItem }),
      ),
    );
  });
  return tree;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('RecentScreen — lista', () => {
  it('lista recentes com data de assistir e posição retomável (query recentOnly)', async () => {
    const fake = new FakeClient({
      catalog: (query: CatalogQuery): CatalogResponse => {
        expect(query.recentOnly).toBe(true);
        return {
          items: [
            mediaItem({
              id: 'r1',
              title: 'Documentário',
              lastWatchedAt: '2026-12-30T20:15:00.000Z',
              lastPositionSec: 754,
            }),
            mediaItem({ id: 'r2', title: 'Sem posição', lastWatchedAt: '2026-12-29T10:00:00.000Z' }),
          ],
          total: 2,
          offset: 0,
          limit: 50,
        };
      },
    });
    const tree = renderScreen(paired(fake));
    await flush();
    const text = allText(tree);
    expect(text).toContain('Recentes');
    expect(text).toContain('Documentário');
    expect(text).toContain('Assistido em');
    expect(text).toContain('dez');
    expect(text).toContain('Retomar em 12:34');
    expect(text).toContain('Sem posição');
    expect(tree.root.findByProps({ testID: 'recent-row-r1' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'recent-row-r2' })).toBeTruthy();
    expect(fake.listCatalogCalls).toHaveLength(1);
  });

  it('mostra o estado vazio quando nada foi assistido', async () => {
    const fake = new FakeClient();
    const tree = renderScreen(paired(fake));
    await flush();
    expect(allText(tree)).toContain('Nada assistido ainda.');
    expect(tree.root.findByProps({ testID: 'recent-empty' })).toBeTruthy();
  });

  it('mostra erro legível e o botão Tentar novamente recupera a lista', async () => {
    let calls = 0;
    const fake = new FakeClient({
      catalog: (): CatalogResponse => {
        calls += 1;
        if (calls === 1) throw new ApiError('internal', 'gateway fora do ar', 0);
        return {
          items: [mediaItem({ id: 'r1', title: 'Recuperado', lastPositionSec: 60 })],
          total: 1,
          offset: 0,
          limit: 50,
        };
      },
    });
    const tree = renderScreen(paired(fake));
    await flush();
    expect(allText(tree)).toContain('gateway fora do ar');
    expect(tree.root.findByProps({ testID: 'recent-error' })).toBeTruthy();
    await press(tree, 'recent-retry');
    expect(allText(tree)).toContain('Recuperado');
    expect(calls).toBe(2);
  });

  it('puxar-para-atualizar recarrega a página', async () => {
    const fake = new FakeClient({
      catalog: (): CatalogResponse => ({
        items: [mediaItem({ id: 'r1', title: 'Sempre', lastPositionSec: 30 })],
        total: 1,
        offset: 0,
        limit: 50,
      }),
    });
    const tree = renderScreen(paired(fake));
    await flush();
    expect(fake.listCatalogCalls).toHaveLength(1);
    const refreshControl = tree.root.findByType(RefreshControl);
    await act(async () => {
      await refreshControl.props.onRefresh();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(fake.listCatalogCalls).toHaveLength(2);
  });

  it('toque no item chama onOpenItem com o item (player retoma posição no M7-08)', async () => {
    const item = mediaItem({ id: 'r1', title: 'Retomar depois', lastPositionSec: 120 });
    const fake = new FakeClient({
      catalog: (): CatalogResponse => ({ items: [item], total: 1, offset: 0, limit: 50 }),
    });
    const value = paired(fake);
    const opened: MediaItem[] = [];
    const tree = renderScreen(value, (openedItem) => opened.push(openedItem));
    await flush();
    await press(tree, 'recent-row-r1');
    expect(opened).toHaveLength(1);
    expect(opened[0]?.id).toBe('r1');
    // Caminho de retomada: gravou a posição, o player consulta via lastPosition.
    await act(async () => {
      await value.domain.history.record('r1', 120);
    });
    expect(value.domain.history.lastPosition('r1')).toBe(120);
  });
});