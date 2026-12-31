/**
 * Testes da tela do player (M7-08): resolução do stream com headers do
 * contrato (User-Agent/Referer), retomada de posição em VOD (sem
 * retomada ao vivo), erros diagnosticáveis codec x rede com mensagem
 * PT-BR, tela cheia (chrome + lock de orientação) e gravação de
 * histórico (posição em pausa/fim/desmonte; ao vivo sem posição).
 *
 * O expo-video é mockado por um player fake controlável (emit de
 * eventos, play/pause espionados); o expo-screen-orientation também.
 */
import { act, createElement } from 'react';
import { Text } from 'react-native';
import TestRenderer from 'react-test-renderer';
import type {
  CatalogQuery,
  CatalogResponse,
  Info,
  Job,
  MediaCategory,
  MediaItem,
  PutHistoryBody,
  PutHistoryResponse,
  SetFavoriteBody,
  StreamLink,
} from '../src/api';
import { ApiError } from '../src/api';
import { DomainState } from '../src/state';
import { PairedContext } from '../src/ui/paired-context';
import type { PairedValue } from '../src/ui/pairing-gate';
import { PlayerScreen } from '../src/ui/screens/PlayerScreen';

interface FakePlayer {
  currentTime: number;
  duration: number;
  playing: boolean;
  timeUpdateEventInterval: number;
  play: jest.Mock;
  pause: jest.Mock;
  addListener: (event: string, handler: (payload: never) => void) => { remove: () => void };
  emit: (event: string, payload: unknown) => void;
}

jest.mock('expo-video', () => {
  const React = jest.requireActual('react') as typeof import('react');
  const sources: unknown[] = [];
  const players: FakePlayer[] = [];
  function makePlayer(source: unknown): FakePlayer {
    const handlers = new Map<string, Set<(payload: never) => void>>();
    const emit = (event: string, payload: unknown): void => {
      const set = handlers.get(event);
      if (set !== undefined) {
        for (const handler of set) {
          handler(payload as never);
        }
      }
    };
    const player: FakePlayer = {
      currentTime: 0,
      duration: 0,
      playing: false,
      timeUpdateEventInterval: 0,
      play: jest.fn(() => {
        player.playing = true;
        emit('playingChange', { isPlaying: true });
      }),
      pause: jest.fn(() => {
        player.playing = false;
        emit('playingChange', { isPlaying: false });
      }),
      addListener: (event: string, handler: (payload: never) => void) => {
        let set = handlers.get(event);
        if (set === undefined) {
          set = new Set();
          handlers.set(event, set);
        }
        set.add(handler);
        return {
          remove: () => {
            handlers.get(event)?.delete(handler);
          },
        };
      },
      emit,
    };
    players.push(player);
    return player;
  }
  return {
    __sources: sources,
    __players: players,
    useVideoPlayer: (source: unknown, setup?: (player: FakePlayer) => void) => {
      const ref = React.useRef<FakePlayer | null>(null);
      if (ref.current === null) {
        ref.current = makePlayer(source);
        if (setup !== undefined) setup(ref.current);
      }
      sources.push(source);
      return ref.current;
    },
    VideoView: () => null,
  };
});

jest.mock('expo-screen-orientation', () => ({
  OrientationLock: { LANDSCAPE: 'landscape' },
  lockAsync: jest.fn(async () => {}),
  unlockAsync: jest.fn(async () => {}),
}));

const videoMock = jest.requireMock('expo-video') as {
  __sources: unknown[];
  __players: FakePlayer[];
};
const orientationMock = jest.requireMock('expo-screen-orientation') as {
  OrientationLock: { LANDSCAPE: string };
  lockAsync: jest.Mock;
  unlockAsync: jest.Mock;
};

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

class FakeGateway {
  readonly getStreamCalls: string[] = [];
  readonly putHistoryCalls: { id: string; body: PutHistoryBody }[] = [];
  streamImpl?: (id: string) => Promise<StreamLink> | StreamLink;

  constructor(options: { streamImpl?: (id: string) => Promise<StreamLink> | StreamLink } = {}) {
    this.streamImpl = options.streamImpl;
  }

  async getStream(id: string): Promise<StreamLink> {
    this.getStreamCalls.push(id);
    if (this.streamImpl) return this.streamImpl(id);
    return { id, url: `http://gateway.local/stream/${id}`, mode: 'direct' };
  }

  async putHistory(id: string, body: PutHistoryBody): Promise<PutHistoryResponse> {
    this.putHistoryCalls.push({ id, body });
    return { id, lastWatchedAt: body.lastWatchedAt, lastPositionSec: body.lastPositionSec };
  }

  // DomainApiClient exige estes métodos; o player não os usa.
  async listCatalog(_query: CatalogQuery = {}): Promise<CatalogResponse> {
    return { items: [], total: 0, offset: 0, limit: 50 };
  }

  async setFavorite(id: string, body: SetFavoriteBody): Promise<MediaItem> {
    return {
      id,
      sourceId: 'src-1',
      title: `Canal ${id}`,
      streamUrl: `http://gateway.local/stream/${id}`,
      category: 'live',
      groupTitle: 'Notícias',
      isFavorite: body.favorite,
    };
  }

  async syncSource(id: string): Promise<Job> {
    return { id: `job-${id}`, sourceId: id, state: 'queued' };
  }

  async getJob(id: string): Promise<Job> {
    return { id, state: 'done' };
  }
}

interface RenderOptions {
  category?: MediaCategory;
  resumeSec?: number;
}

function renderScreen(fake: FakeGateway, options: RenderOptions = {}) {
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
      createElement(PairedContext.Provider, { value },
        createElement(PlayerScreen, {
          itemId: 'item-1',
          title: 'Canal Esporte',
          category: options.category ?? 'movie',
          ...(options.resumeSec !== undefined ? { resumeSec: options.resumeSec } : {}),
        }),
      ),
    );
  });
  return tree;
}

/** Drena as microtasks pendentes (cadeias async da tela/fakes). */
async function settle(): Promise<void> {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve();
  });
}

function press(tree: TestRenderer.ReactTestRenderer, testID: string): void {
  const el = tree.root.findByProps({ testID });
  act(() => {
    el.props.onPress();
  });
}

function hasTestId(tree: TestRenderer.ReactTestRenderer, testID: string): boolean {
  return tree.root.findAllByProps({ testID }).length > 0;
}

function flattenChildren(children: unknown): string {
  if (children === null || children === undefined) return '';
  if (typeof children === 'string' || typeof children === 'number') return String(children);
  if (Array.isArray(children)) return children.map(flattenChildren).join('');
  if (typeof children === 'object' && 'props' in (children as Record<string, unknown>)) {
    return flattenChildren((children as { props: { children?: unknown } }).props.children);
  }
  return '';
}

function textsOf(tree: TestRenderer.ReactTestRenderer): string[] {
  return tree.root.findAllByType(Text).map((node) => flattenChildren(node.props.children));
}

function lastSource(): { uri: string; headers?: Record<string, string> } {
  const source = videoMock.__sources[videoMock.__sources.length - 1];
  return source as { uri: string; headers?: Record<string, string> };
}

function player(): FakePlayer {
  return videoMock.__players[0];
}

beforeEach(() => {
  videoMock.__sources.length = 0;
  videoMock.__players.length = 0;
  orientationMock.lockAsync.mockClear();
  orientationMock.unlockAsync.mockClear();
});

describe('PlayerScreen — fonte e headers do contrato', () => {
  it('resolve o stream e monta a fonte com User-Agent/Referer quando o contrato expõe', async () => {
    const fake = new FakeGateway({
      streamImpl: () => ({
        id: 'item-1',
        url: 'http://gateway.local/stream/item-1',
        headers: { userAgent: 'M3UDeck/1.0', referrer: 'http://gateway.local/' },
        mode: 'direct',
      }),
    });
    const tree = renderScreen(fake);
    await settle();
    expect(fake.getStreamCalls).toEqual(['item-1']);
    expect(lastSource()).toEqual({
      uri: 'http://gateway.local/stream/item-1',
      headers: { 'User-Agent': 'M3UDeck/1.0', Referer: 'http://gateway.local/' },
    });
    tree.unmount();
  });

  it('contrato sem headers → fonte sem o campo headers', async () => {
    const fake = new FakeGateway();
    const tree = renderScreen(fake);
    await settle();
    const source = lastSource();
    expect(source.uri).toBe('http://gateway.local/stream/item-1');
    expect(source).not.toHaveProperty('headers');
    tree.unmount();
  });

  it('mostra "Carregando stream…" antes do link resolver', () => {
    const tree = renderScreen(new FakeGateway());
    expect(hasTestId(tree, 'player-loading')).toBe(true);
    tree.unmount();
  });
});

describe('PlayerScreen — retomada de posição', () => {
  it('VOD retoma em readyToPlay: seek na posição e play automático', async () => {
    const tree = renderScreen(new FakeGateway(), { resumeSec: 120 });
    await settle();
    act(() => {
      player().emit('statusChange', { status: 'readyToPlay', error: undefined });
    });
    expect(player().currentTime).toBe(120);
    expect(player().play).toHaveBeenCalled();
    tree.unmount();
  });

  it('VOD sem posição conhecida não faz seek', async () => {
    const tree = renderScreen(new FakeGateway());
    await settle();
    act(() => {
      player().emit('statusChange', { status: 'readyToPlay', error: undefined });
    });
    expect(player().currentTime).toBe(0);
    tree.unmount();
  });

  it('ao vivo não retoma (resumeSec ignorado)', async () => {
    const tree = renderScreen(new FakeGateway(), { category: 'live', resumeSec: 300 });
    await settle();
    act(() => {
      player().emit('statusChange', { status: 'readyToPlay', error: undefined });
    });
    expect(player().currentTime).toBe(0);
    expect(player().play).toHaveBeenCalled();
    tree.unmount();
  });

  it('retoma só uma vez: readyToPlay repetido não refaz o seek', async () => {
    const tree = renderScreen(new FakeGateway(), { resumeSec: 90 });
    await settle();
    act(() => {
      player().emit('statusChange', { status: 'readyToPlay', error: undefined });
    });
    player().currentTime = 400;
    act(() => {
      player().emit('statusChange', { status: 'readyToPlay', error: undefined });
    });
    expect(player().currentTime).toBe(400);
    tree.unmount();
  });
});

describe('PlayerScreen — erros diagnosticáveis', () => {
  it('erro de codec vira mensagem PT-BR com detalhe técnico', async () => {
    const tree = renderScreen(new FakeGateway());
    await settle();
    act(() => {
      player().emit('statusChange', {
        status: 'error',
        error: { message: 'ERROR_CODE_DECODER_INIT_FAILED (hvc1)' },
      });
    });
    const texts = textsOf(tree);
    expect(texts).toContain('Formato não suportado');
    expect(texts.some((text) => text.includes('decodificar'))).toBe(true);
    expect(hasTestId(tree, 'player-error-detail')).toBe(true);
    expect(texts).toContain('ERROR_CODE_DECODER_INIT_FAILED (hvc1)');
    tree.unmount();
  });

  it('erro de rede vira mensagem PT-BR distinta', async () => {
    const tree = renderScreen(new FakeGateway());
    await settle();
    act(() => {
      player().emit('statusChange', {
        status: 'error',
        error: { message: 'ERROR_CODE_IO_NETWORK_CONNECTION_FAILED' },
      });
    });
    const texts = textsOf(tree);
    expect(texts).toContain('Falha de rede na reprodução');
    expect(texts).toContain('ERROR_CODE_IO_NETWORK_CONNECTION_FAILED');
    tree.unmount();
  });

  it('falha ao resolver o stream é diagnosticável e retry refaz o fetch', async () => {
    const fake = new FakeGateway({
      streamImpl: () => {
        throw new ApiError('not_found', 'stream item-1 não existe', 404);
      },
    });
    const tree = renderScreen(fake);
    await settle();
    expect(textsOf(tree)).toContain('Item não encontrado');
    expect(hasTestId(tree, 'player-retry')).toBe(true);
    fake.streamImpl = () => ({ id: 'item-1', url: 'http://gw/s/item-1', mode: 'direct' });
    press(tree, 'player-retry');
    await settle();
    expect(fake.getStreamCalls).toHaveLength(2);
    expect(lastSource().uri).toBe('http://gw/s/item-1');
    expect(hasTestId(tree, 'player-error')).toBe(false);
    tree.unmount();
  });
});

describe('PlayerScreen — controles e tela cheia', () => {
  it('botão reproduzir/pausar alterna o player e o rótulo', async () => {
    const tree = renderScreen(new FakeGateway());
    await settle();
    press(tree, 'player-play');
    expect(player().play).toHaveBeenCalled();
    expect(textsOf(tree)).toContain('Pausar');
    press(tree, 'player-play');
    expect(player().pause).toHaveBeenCalled();
    expect(textsOf(tree)).toContain('Reproduzir');
    tree.unmount();
  });

  it('tela cheia esconde a barra superior e trava a orientação em paisagem', async () => {
    const tree = renderScreen(new FakeGateway());
    await settle();
    press(tree, 'player-fullscreen');
    expect(orientationMock.lockAsync).toHaveBeenCalledWith(
      orientationMock.OrientationLock.LANDSCAPE,
    );
    expect(hasTestId(tree, 'player-top-bar')).toBe(false);
    expect(hasTestId(tree, 'player-bottom-bar')).toBe(true);
    press(tree, 'player-fullscreen');
    expect(orientationMock.unlockAsync).toHaveBeenCalled();
    expect(hasTestId(tree, 'player-top-bar')).toBe(true);
    tree.unmount();
  });

  it('ao vivo mostra selo AO VIVO e tempo "Ao vivo"', async () => {
    const tree = renderScreen(new FakeGateway(), { category: 'live' });
    await settle();
    expect(hasTestId(tree, 'player-live-badge')).toBe(true);
    expect(textsOf(tree)).toContain('Ao vivo');
    tree.unmount();
  });
});

describe('PlayerScreen — histórico (resume via PUT /history/:id)', () => {
  it('pausa em VOD grava a posição atual', async () => {
    const fake = new FakeGateway();
    const tree = renderScreen(fake, { resumeSec: 120 });
    await settle();
    act(() => {
      player().emit('statusChange', { status: 'readyToPlay', error: undefined });
    });
    act(() => {
      player().emit('timeUpdate', { currentTime: 65 });
    });
    press(tree, 'player-play'); // pausa
    expect(fake.putHistoryCalls).toHaveLength(1);
    expect(fake.putHistoryCalls[0].id).toBe('item-1');
    expect(fake.putHistoryCalls[0].body.lastPositionSec).toBe(65);
    expect(typeof fake.putHistoryCalls[0].body.lastWatchedAt).toBe('string');
    tree.unmount();
  });

  it('desmonte em VOD grava a posição final', async () => {
    const fake = new FakeGateway();
    const tree = renderScreen(fake);
    await settle();
    act(() => {
      player().emit('statusChange', { status: 'readyToPlay', error: undefined });
    });
    act(() => {
      player().emit('timeUpdate', { currentTime: 200 });
    });
    tree.unmount();
    await settle(); // a gravação do desmonte é async (microtask).
    const recorded = fake.putHistoryCalls.filter(
      (call) => call.body.lastPositionSec !== undefined,
    );
    expect(recorded).toHaveLength(1);
    expect(recorded[0].body.lastPositionSec).toBe(200);
  });

  it('ao vivo grava histórico sem posição', async () => {
    const fake = new FakeGateway();
    const tree = renderScreen(fake, { category: 'live' });
    await settle();
    act(() => {
      player().emit('statusChange', { status: 'readyToPlay', error: undefined });
    });
    press(tree, 'player-play'); // pausa
    expect(fake.putHistoryCalls).toHaveLength(1);
    expect(fake.putHistoryCalls[0].body).not.toHaveProperty('lastPositionSec');
    tree.unmount();
  });

  it('desmonte destrava a orientação (best-effort)', async () => {
    const tree = renderScreen(new FakeGateway());
    await settle();
    tree.unmount();
    expect(orientationMock.unlockAsync).toHaveBeenCalled();
  });
});