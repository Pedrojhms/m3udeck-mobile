/**
 * Testes da tela Catálogo (M7-05): carga inicial de /catalog + grupos,
 * paginação por onEndReached, filtro por categoria/grupo, busca FTS5 com
 * debounce ~300ms, favorito otimista (confirmação + rollback), estados de
 * erro/vazio, descarte de resposta obsoleta e o aceite de 10k itens
 * (só as páginas carregadas vão para a lista).
 */
import { act, createElement } from 'react';
import { Text } from 'react-native';
import TestRenderer from 'react-test-renderer';
import type {
  CatalogQuery,
  CatalogResponse,
  GroupSummary,
  GroupsQuery,
  GroupsResponse,
  Info,
  Job,
  MediaItem,
  PutHistoryBody,
  PutHistoryResponse,
  SetFavoriteBody,
} from '../src/api';
import { DomainState } from '../src/state';
import { PairedContext } from '../src/ui/paired-context';
import type { PairedValue } from '../src/ui/pairing-gate';
import { CatalogScreen } from '../src/ui/screens/CatalogScreen';
import {
  CATALOG_PAGE_SIZE,
  SEARCH_DEBOUNCE_MS,
} from '../src/ui/screens/use-catalog-pages';

// expo-font não resolve expo-asset no jest (pacote aninhado em
// expo/node_modules); o ícone não é alvo de asserção aqui.
jest.mock('@expo/vector-icons', () => ({
  Ionicons: () => null,
}));

const TOKEN = 'a'.repeat(64);

const INFO: Info = {
  version: '9.9.9-test',
  gateway: { port: 8787, profile: 'mobile' },
  capabilities: {
    profiles: ['mobile'],
    sync: true,
    favorite: true,
    history: true,
    stream: true,
  },
};

function item(id: string, overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id,
    sourceId: 'src-1',
    title: `Canal ${id}`,
    streamUrl: `http://media.local/${encodeURIComponent(id)}`,
    category: 'live',
    groupTitle: 'Notícias',
    isFavorite: false,
    ...overrides,
  };
}

function page(items: MediaItem[], total: number, offset: number): CatalogResponse {
  return { items, total, offset, limit: CATALOG_PAGE_SIZE };
}

interface FakeOptions {
  /** Páginas servidas em ordem; depois da última, repete a última. */
  pages?: CatalogResponse[];
  /** Resposta por consulta (tem prioridade sobre `pages`). */
  pageFn?: (query: CatalogQuery) => Promise<CatalogResponse> | CatalogResponse;
  groups?: GroupSummary[];
  /** Grupos por consulta (tem prioridade sobre `groups`). */
  groupsFn?: (query: GroupsQuery) => GroupSummary[];
  favoriteImpl?: (id: string, body: SetFavoriteBody) => Promise<MediaItem>;
}

/** Fake de DomainApiClient + listGroups para a tela e o DomainState. */
class FakeGateway {
  readonly listCatalogCalls: CatalogQuery[] = [];
  readonly listGroupsCalls: GroupsQuery[] = [];
  readonly setFavoriteCalls: { id: string; body: SetFavoriteBody }[] = [];
  readonly putHistoryCalls: { id: string; body: PutHistoryBody }[] = [];
  readonly syncSourceCalls: string[] = [];
  readonly getJobCalls: string[] = [];
  private readonly options: FakeOptions;

  constructor(options: FakeOptions = {}) {
    this.options = options;
  }

  async listCatalog(query: CatalogQuery = {}): Promise<CatalogResponse> {
    this.listCatalogCalls.push(query);
    if (this.options.pageFn) return this.options.pageFn(query);
    const pages = this.options.pages;
    if (pages !== undefined && pages.length > 0) {
      const index = Math.min(this.listCatalogCalls.length - 1, pages.length - 1);
      return pages[index];
    }
    return page([], 0, 0);
  }

  async listGroups(query: GroupsQuery = {}): Promise<GroupsResponse> {
    this.listGroupsCalls.push(query);
    if (this.options.groupsFn) return { items: this.options.groupsFn(query) };
    return { items: this.options.groups ?? [] };
  }

  async setFavorite(id: string, body: SetFavoriteBody): Promise<MediaItem> {
    this.setFavoriteCalls.push({ id, body });
    if (this.options.favoriteImpl) return this.options.favoriteImpl(id, body);
    return item(id, { isFavorite: body.favorite });
  }

  async putHistory(id: string, body: PutHistoryBody): Promise<PutHistoryResponse> {
    this.putHistoryCalls.push({ id, body });
    return { id, lastWatchedAt: body.lastWatchedAt, lastPositionSec: body.lastPositionSec };
  }

  async syncSource(id: string): Promise<Job> {
    this.syncSourceCalls.push(id);
    return { id: `job-${id}`, sourceId: id, state: 'queued' };
  }

  async getJob(id: string): Promise<Job> {
    this.getJobCalls.push(id);
    return { id, state: 'done' };
  }
}

function renderScreen(fake: FakeGateway): TestRenderer.ReactTestRenderer {
  const value: PairedValue = {
    client: fake as unknown as PairedValue['client'],
    info: INFO,
    credentials: { baseUrl: 'http://127.0.0.1:8787/api/v1', token: TOKEN },
    domain: new DomainState(fake),
    unpair: () => {},
  };
  let tree!: TestRenderer.ReactTestRenderer;
  act(() => {
    tree = TestRenderer.create(
      createElement(PairedContext.Provider, { value }, createElement(CatalogScreen)),
    );
  });
  return tree;
}

/** Drena as microtasks pendentes (cadeias async das telas/fakes). */
async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

// O VirtualizedList render a janela duas vezes no react-test-renderer
// (sem layout real), então as contagens são feitas sobre o prop `data`
// da lista — que é o que a tela de fato segura — e não sobre nós
// renderizados.
function dataOf(tree: TestRenderer.ReactTestRenderer): MediaItem[] {
  const list = tree.root.findByProps({ testID: 'catalog-list' });
  return (list.props as { data: MediaItem[] }).data;
}

function titlesOf(tree: TestRenderer.ReactTestRenderer): string[] {
  return dataOf(tree).map((item) => item.title);
}

function press(tree: TestRenderer.ReactTestRenderer, testID: string): void {
  const el = tree.root.findByProps({ testID });
  act(() => {
    el.props.onPress();
  });
}

function typeSearch(tree: TestRenderer.ReactTestRenderer, text: string): void {
  const input = tree.root.findByProps({ testID: 'catalog-search' });
  act(() => {
    input.props.onChangeText(text);
  });
}

function endReached(tree: TestRenderer.ReactTestRenderer): void {
  const list = tree.root.findByProps({ testID: 'catalog-list' });
  act(() => {
    list.props.onEndReached();
  });
}

function favoriteChecked(tree: TestRenderer.ReactTestRenderer, id: string): boolean {
  const el = tree.root.findByProps({ testID: `favorite-button-${id}` });
  return (el.props.accessibilityState as { checked: boolean }).checked;
}

function hasTestId(tree: TestRenderer.ReactTestRenderer, testID: string): boolean {
  return tree.root.findAllByProps({ testID }).length > 0;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('CatalogScreen — carga inicial', () => {
  it('busca a página 1 e os grupos no mount, sem sobrescrever o perfil', async () => {
    const first = Array.from({ length: CATALOG_PAGE_SIZE }, (_, i) => item(`c${i}`));
    const fake = new FakeGateway({
      pages: [page(first, 120, 0)],
      groups: [
        { name: 'Notícias', category: 'live', count: 50 },
        { name: 'Esportes', category: 'live', count: 70 },
      ],
    });
    const tree = renderScreen(fake);
    await settle();

    expect(fake.listCatalogCalls).toHaveLength(1);
    expect(fake.listCatalogCalls[0]).toEqual(
      expect.objectContaining({ offset: 0, limit: CATALOG_PAGE_SIZE }),
    );
    // O perfil BFF (?profile=mobile) é injetado pelo cliente SDK por
    // padrão — a tela não deve mandar perfil próprio.
    expect(fake.listCatalogCalls[0]).not.toHaveProperty('profile');
    expect(dataOf(tree)).toHaveLength(CATALOG_PAGE_SIZE);
    expect(fake.listGroupsCalls).toEqual([{}]);
    expect(hasTestId(tree, 'group-chip-Notícias')).toBe(true);
    expect(hasTestId(tree, 'group-chip-Esportes')).toBe(true);
    expect(hasTestId(tree, 'group-chip-all')).toBe(true);
    const search = tree.root.findByProps({ testID: 'catalog-search' });
    expect((search.props as { placeholder: string }).placeholder).toBe('Buscar no catálogo');
  });

  it('mostra o estado vazio quando o gateway não tem itens', async () => {
    const fake = new FakeGateway({ pages: [page([], 0, 0)] });
    const tree = renderScreen(fake);
    await settle();
    expect(hasTestId(tree, 'catalog-empty')).toBe(true);
    const text = tree.root.findAllByType(Text).map((el) => String(el.props.children)).join('\n');
    expect(text).toContain('Nenhum item encontrado.');
  });

  it('erro de catálogo exibe banner com motivo e o retry recarrega', async () => {
    let failFirst = true;
    const fake = new FakeGateway({
      pageFn: () => {
        if (failFirst) {
          failFirst = false;
          throw new Error('gateway fora do ar');
        }
        return page([item('c1')], 1, 0);
      },
    });
    const tree = renderScreen(fake);
    await settle();

    expect(hasTestId(tree, 'catalog-error')).toBe(true);
    const text = tree.root.findAllByType(Text).map((el) => String(el.props.children)).join('\n');
    expect(text).toContain('gateway fora do ar');
    expect(dataOf(tree)).toHaveLength(0);

    press(tree, 'catalog-retry');
    await settle();
    expect(hasTestId(tree, 'catalog-error')).toBe(false);
    expect(dataOf(tree)).toHaveLength(1);
  });
});

describe('CatalogScreen — paginação', () => {
  it('onEndReached busca a próxima página e acumula até o fim', async () => {
    const fake = new FakeGateway({
      pageFn: (query) => {
        const offset = query.offset ?? 0;
        const total = 120;
        const end = Math.min(offset + CATALOG_PAGE_SIZE, total);
        const items = Array.from({ length: end - offset }, (_, i) => item(`c${offset + i}`));
        return page(items, total, offset);
      },
    });
    const tree = renderScreen(fake);
    await settle();
    expect(dataOf(tree)).toHaveLength(CATALOG_PAGE_SIZE);

    endReached(tree);
    await settle();
    expect(fake.listCatalogCalls[1]).toEqual(
      expect.objectContaining({ offset: CATALOG_PAGE_SIZE }),
    );
    expect(dataOf(tree)).toHaveLength(2 * CATALOG_PAGE_SIZE);

    endReached(tree);
    await settle();
    expect(fake.listCatalogCalls[2]).toEqual(expect.objectContaining({ offset: 100 }));
    expect(dataOf(tree)).toHaveLength(120);

    // Última página completa: não há mais nada para buscar.
    endReached(tree);
    await settle();
    expect(fake.listCatalogCalls).toHaveLength(3);
  });

  it('10k itens rolam sem travar: só as páginas carregadas viram linhas', async () => {
    const total = 10_000;
    const fake = new FakeGateway({
      pageFn: (query) => {
        const offset = query.offset ?? 0;
        const end = Math.min(offset + CATALOG_PAGE_SIZE, total);
        const items = Array.from({ length: end - offset }, (_, i) => item(`c${offset + i}`));
        return page(items, total, offset);
      },
    });
    const tree = renderScreen(fake);
    await settle();

    for (let page = 1; page < 4; page += 1) {
      endReached(tree);
      await settle();
    }

    expect(fake.listCatalogCalls).toHaveLength(4);
    expect(fake.listCatalogCalls.map((call) => call.offset)).toEqual([0, 50, 100, 150]);
    // A lista carrega só o que foi paginado — nunca os 10k de uma vez.
    expect(dataOf(tree)).toHaveLength(4 * CATALOG_PAGE_SIZE);
    expect(dataOf(tree).length).toBeLessThan(total);
  });
});

describe('CatalogScreen — filtros', () => {
  it('categoria refaz a consulta com category e refaz os grupos', async () => {
    const fake = new FakeGateway({
      pages: [page([item('c1')], 1, 0)],
      groups: [{ name: 'Filmes A', category: 'movie', count: 1 }],
    });
    const tree = renderScreen(fake);
    await settle();

    press(tree, 'category-chip-movie');
    await settle();

    const lastCatalog = fake.listCatalogCalls[fake.listCatalogCalls.length - 1];
    expect(lastCatalog).toEqual(
      expect.objectContaining({ category: 'movie', offset: 0 }),
    );
    expect(fake.listGroupsCalls[fake.listGroupsCalls.length - 1]).toEqual({ category: 'movie' });
    const chip = tree.root.findByProps({ testID: 'category-chip-movie' });
    expect((chip.props.accessibilityState as { selected: boolean }).selected).toBe(true);
  });

  it('grupo filtra por groupTitle e "Todos os grupos" limpa', async () => {
    const fake = new FakeGateway({
      pages: [page([item('c1')], 1, 0)],
      groups: [
        { name: 'Notícias', category: 'live', count: 50 },
        { name: 'Esportes', category: 'live', count: 70 },
      ],
    });
    const tree = renderScreen(fake);
    await settle();

    press(tree, 'group-chip-Esportes');
    await settle();
    expect(fake.listCatalogCalls[fake.listCatalogCalls.length - 1]).toEqual(
      expect.objectContaining({ groupTitle: 'Esportes', offset: 0 }),
    );

    press(tree, 'group-chip-all');
    await settle();
    const last = fake.listCatalogCalls[fake.listCatalogCalls.length - 1];
    expect(last.groupTitle).toBeUndefined();
    expect(last.offset).toBe(0);
  });

  it('troca de categoria limpa grupo que sumiu da nova lista', async () => {
    const groupsByCategory: Record<string, GroupSummary[]> = {
      live: [
        { name: 'Notícias', category: 'live', count: 50 },
        { name: 'Esportes', category: 'live', count: 70 },
      ],
      movie: [{ name: 'Ação', category: 'movie', count: 5 }],
    };
    const fake = new FakeGateway({
      pages: [page([item('c1')], 1, 0)],
      groupsFn: (query) => groupsByCategory[query.category ?? 'live'] ?? [],
    });
    const tree = renderScreen(fake);
    await settle();

    press(tree, 'group-chip-Esportes');
    await settle();
    expect(fake.listCatalogCalls[fake.listCatalogCalls.length - 1]).toEqual(
      expect.objectContaining({ groupTitle: 'Esportes' }),
    );

    press(tree, 'category-chip-movie');
    await settle();
    // 'Esportes' não existe em movie → filtro limpo na nova consulta.
    const last = fake.listCatalogCalls[fake.listCatalogCalls.length - 1];
    expect(last).toEqual(expect.objectContaining({ category: 'movie', offset: 0 }));
    expect(last.groupTitle).toBeUndefined();
  });
});

describe('CatalogScreen — busca FTS5 com debounce', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it('só consulta após ~300ms e reset para a página 1', async () => {
    const fake = new FakeGateway({
      pageFn: (query) =>
        page([item('c1', { title: `Resultado ${query.search ?? 'inicial'}` })], 1, 0),
    });
    const tree = renderScreen(fake);
    await settle();
    expect(fake.listCatalogCalls).toHaveLength(1);

    typeSearch(tree, 'breaking');
    await settle();
    expect(fake.listCatalogCalls).toHaveLength(1); // ainda no debounce

    act(() => {
      jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS - 1);
    });
    await settle();
    expect(fake.listCatalogCalls).toHaveLength(1); // 299ms: não disparou

    act(() => {
      jest.advanceTimersByTime(1);
    });
    await settle();
    expect(fake.listCatalogCalls).toHaveLength(2);
    expect(fake.listCatalogCalls[1]).toEqual(
      expect.objectContaining({ search: 'breaking', offset: 0 }),
    );
    expect(titlesOf(tree)).toEqual(['Resultado breaking']);
  });

  it('resposta obsoleta é descartada quando o filtro muda em voo', async () => {
    let resolveAlpha: ((response: CatalogResponse) => void) | undefined;
    const fake = new FakeGateway({
      pageFn: (query) => {
        if (query.search === 'alpha') {
          return new Promise<CatalogResponse>((resolve) => {
            resolveAlpha = resolve;
          });
        }
        return page([item('c1', { title: `Resultado ${query.search ?? 'inicial'}` })], 1, 0);
      },
    });
    const tree = renderScreen(fake);
    await settle();

    typeSearch(tree, 'alpha');
    act(() => {
      jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    });
    await settle(); // consulta 'alpha' em voo (promessa pendente)
    expect(fake.listCatalogCalls).toHaveLength(2);

    typeSearch(tree, 'alf');
    act(() => {
      jest.advanceTimersByTime(SEARCH_DEBOUNCE_MS);
    });
    await settle(); // consulta 'alf' resolve
    expect(titlesOf(tree)).toEqual(['Resultado alf']);

    // A resposta velha de 'alpha' chega depois — não pode sobrescrever.
    await act(async () => {
      resolveAlpha?.(page([item('c2', { title: 'Resultado alpha' })], 1, 0));
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });
    expect(titlesOf(tree)).toEqual(['Resultado alf']);
  });
});

describe('CatalogScreen — favorito otimista', () => {
  it('inverte na hora, confirma com a API e reverte em erro', async () => {
    let resolveSet: ((value: MediaItem) => void) | undefined;
    let rejectSet: ((error: Error) => void) | undefined;
    const fake = new FakeGateway({
      pages: [page([item('c1'), item('c2')], 2, 0)],
      favoriteImpl: () =>
        new Promise<MediaItem>((resolve, reject) => {
          resolveSet = resolve;
          rejectSet = reject;
        }),
    });
    const tree = renderScreen(fake);
    await settle();
    expect(favoriteChecked(tree, 'c1')).toBe(false);

    // Liga: otimista antes da API responder.
    press(tree, 'favorite-button-c1');
    expect(favoriteChecked(tree, 'c1')).toBe(true);
    expect(fake.setFavoriteCalls).toEqual([{ id: 'c1', body: { favorite: true } }]);

    await act(async () => {
      resolveSet?.(item('c1', { isFavorite: true }));
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });
    expect(favoriteChecked(tree, 'c1')).toBe(true);

    // Desliga: otimista inverte de volta.
    press(tree, 'favorite-button-c1');
    expect(favoriteChecked(tree, 'c1')).toBe(false);
    expect(fake.setFavoriteCalls[1]).toEqual({ id: 'c1', body: { favorite: false } });

    // Erro: rollback para o estado anterior (favorito) + aviso.
    await act(async () => {
      rejectSet?.(new Error('gateway ocupado'));
      for (let i = 0; i < 12; i += 1) await Promise.resolve();
    });
    expect(favoriteChecked(tree, 'c1')).toBe(true);
    expect(hasTestId(tree, 'favorite-error')).toBe(true);
    const text = tree.root.findAllByType(Text).map((el) => String(el.props.children)).join('\n');
    expect(text).toContain('Não foi possível atualizar o favorito.');
  });

  it('favorito persiste via DomainState: chamada idempotente com o valor desejado', async () => {
    const fake = new FakeGateway({
      pages: [page([item('c1', { isFavorite: true })], 1, 0)],
    });
    const tree = renderScreen(fake);
    await settle();
    expect(favoriteChecked(tree, 'c1')).toBe(true);

    press(tree, 'favorite-button-c1');
    await settle();
    expect(fake.setFavoriteCalls).toEqual([{ id: 'c1', body: { favorite: false } }]);
    expect(favoriteChecked(tree, 'c1')).toBe(false);
  });
});