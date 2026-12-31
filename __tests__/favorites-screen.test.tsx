/**
 * Testes da tela Favoritos (M7-07): lista via DomainState.favorites
 * (favoritesOnly), estados de carregando/erro/vazio, desmarcar por item
 * (toggle → linha removida), puxar-para-atualizar e abertura do item.
 */
import { act, createElement } from 'react';
import { RefreshControl, Text } from 'react-native';
import TestRenderer from 'react-test-renderer';
import { ApiError } from '../src/api';
import type { CatalogQuery, CatalogResponse, Info, MediaItem } from '../src/api';
import { DomainState } from '../src/state';
import { PairedContext } from '../src/ui/paired-context';
import type { PairedValue } from '../src/ui/pairing-gate';
import { FavoritesScreen } from '../src/ui/screens/FavoritesScreen';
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
        createElement(FavoritesScreen, { onOpenItem }),
      ),
    );
  });
  return tree;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('FavoritesScreen — lista', () => {
  it('lista favoritos com categoria e grupo (query favoritesOnly)', async () => {
    const fake = new FakeClient({
      catalog: (query: CatalogQuery): CatalogResponse => {
        expect(query.favoritesOnly).toBe(true);
        return {
          items: [
            mediaItem({ id: 'f1', title: 'Canal Esporte', category: 'live', groupTitle: 'Esportes', isFavorite: true }),
            mediaItem({ id: 'f2', title: 'Filme Noite', category: 'movie', groupTitle: 'Drama', isFavorite: true }),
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
    expect(text).toContain('Favoritos');
    expect(text).toContain('Canal Esporte');
    expect(text).toContain('Ao vivo · Esportes');
    expect(text).toContain('Filme Noite');
    expect(text).toContain('Filme · Drama');
    expect(tree.root.findByProps({ testID: 'favorite-row-f1' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'favorite-row-f2' })).toBeTruthy();
    expect(fake.listCatalogCalls).toHaveLength(1);
  });

  it('mostra o estado vazio quando não há favoritos', async () => {
    const fake = new FakeClient();
    const tree = renderScreen(paired(fake));
    await flush();
    expect(allText(tree)).toContain('Nenhum favorito ainda.');
    expect(tree.root.findByProps({ testID: 'favorites-empty' })).toBeTruthy();
  });

  it('mostra erro legível e o botão Tentar novamente recupera a lista', async () => {
    let calls = 0;
    const fake = new FakeClient({
      catalog: (): CatalogResponse => {
        calls += 1;
        if (calls === 1) throw new ApiError('internal', 'gateway fora do ar', 0);
        return {
          items: [mediaItem({ id: 'f1', title: 'Recuperado', isFavorite: true })],
          total: 1,
          offset: 0,
          limit: 50,
        };
      },
    });
    const tree = renderScreen(paired(fake));
    await flush();
    const errorText = allText(tree);
    expect(errorText).toContain('gateway fora do ar');
    expect(tree.root.findByProps({ testID: 'favorites-error' })).toBeTruthy();
    await press(tree, 'favorites-retry');
    expect(allText(tree)).toContain('Recuperado');
    expect(calls).toBe(2);
  });

  it('puxar-para-atualizar recarrega a página', async () => {
    const fake = new FakeClient({
      catalog: (): CatalogResponse => ({
        items: [mediaItem({ id: 'f1', title: 'Sempre', isFavorite: true })],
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
    expect(allText(tree)).toContain('Sempre');
  });

  it('toque no item chama onOpenItem com o item', async () => {
    const item = mediaItem({ id: 'f1', title: 'Abrir depois', isFavorite: true });
    const fake = new FakeClient({
      catalog: (): CatalogResponse => ({ items: [item], total: 1, offset: 0, limit: 50 }),
    });
    const opened: MediaItem[] = [];
    const tree = renderScreen(paired(fake), (openedItem) => opened.push(openedItem));
    await flush();
    await press(tree, 'open-favorite-f1');
    expect(opened).toHaveLength(1);
    expect(opened[0]?.id).toBe('f1');
  });
});

describe('FavoritesScreen — desmarcar', () => {
  it('remove a linha e chama toggle com favorite:false', async () => {
    const fake = new FakeClient({
      catalog: (): CatalogResponse => ({
        items: [
          mediaItem({ id: 'f1', title: 'Um', isFavorite: true }),
          mediaItem({ id: 'f2', title: 'Dois', isFavorite: true }),
        ],
        total: 2,
        offset: 0,
        limit: 50,
      }),
    });
    const tree = renderScreen(paired(fake));
    await flush();
    await press(tree, 'unfavorite-f1');
    expect(fake.setFavoriteCalls).toEqual([{ id: 'f1', body: { favorite: false } }]);
    const text = allText(tree);
    expect(text).not.toContain('Um');
    expect(text).toContain('Dois');
    expect(tree.root.findAllByProps({ testID: 'favorite-row-f1' })).toHaveLength(0);
  });

  it('falha no toggle mantém a linha e mostra o motivo', async () => {
    const fake = new FakeClient({
      catalog: (): CatalogResponse => ({
        items: [mediaItem({ id: 'f1', title: 'Resistente', isFavorite: true })],
        total: 1,
        offset: 0,
        limit: 50,
      }),
      favorite: () => {
        throw new ApiError('internal', 'gateway ocupado', 0);
      },
    });
    const tree = renderScreen(paired(fake));
    await flush();
    await press(tree, 'unfavorite-f1');
    expect(allText(tree)).toContain('gateway ocupado');
    expect(tree.root.findByProps({ testID: 'favorites-action-error' })).toBeTruthy();
    expect(allText(tree)).toContain('Resistente');
  });
});