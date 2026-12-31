/**
 * Testes do shell (M7-04): metadados das abas em PT-BR, telas placeholder
 * e a tela Configurações com o contexto pareado (versão, porta, endereço,
 * token mascarado, capacidades) e o despareamento com confirmação.
 */
import { act, createElement, type ReactElement } from 'react';
import { Alert, Text } from 'react-native';
import TestRenderer from 'react-test-renderer';
import { maskToken } from '../src/pairing';
import type { Info } from '../src/api/types';
import { PairedContext } from '../src/ui/paired-context';
import type { PairedValue } from '../src/ui/pairing-gate';
import { TABS } from '../src/ui/tabs-meta';
import { CatalogScreen } from '../src/ui/screens/CatalogScreen';
import { FavoritesScreen } from '../src/ui/screens/FavoritesScreen';
import { RecentScreen } from '../src/ui/screens/RecentScreen';
import { SettingsScreen } from '../src/ui/screens/SettingsScreen';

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

function pairedValue(overrides: Partial<PairedValue> = {}): PairedValue {
  return {
    client: {} as PairedValue['client'],
    info: INFO,
    credentials: { baseUrl: 'http://127.0.0.1:8787/api/v1', token: TOKEN },
    domain: {} as PairedValue['domain'],
    unpair: () => {},
    ...overrides,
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

function render(element: ReactElement) {
  let tree!: TestRenderer.ReactTestRenderer;
  act(() => {
    tree = TestRenderer.create(element);
  });
  return tree;
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('abas do shell', () => {
  it('TABS cobre as quatro rotas com títulos PT-BR', () => {
    expect(TABS.map((tab) => [tab.name, tab.title])).toEqual([
      ['index', 'Catálogo'],
      ['favorites', 'Favoritos'],
      ['recent', 'Recentes'],
      ['settings', 'Configurações'],
    ]);
  });
});

describe('telas placeholder', () => {
  it('Catálogo informa a chegada da lista no M7-05', () => {
    const tree = render(createElement(CatalogScreen));
    const text = allText(tree);
    expect(text).toContain('Catálogo');
    expect(text).toContain('M7-05');
  });

  it('Favoritos informa a chegada da lista no M7-07', () => {
    const tree = render(createElement(FavoritesScreen));
    expect(allText(tree)).toContain('Favoritos');
    expect(allText(tree)).toContain('M7-07');
  });

  it('Recentes informa a chegada do histórico no M7-07', () => {
    const tree = render(createElement(RecentScreen));
    expect(allText(tree)).toContain('Recentes');
    expect(allText(tree)).toContain('M7-07');
  });
});

describe('SettingsScreen', () => {
  it('mostra versão, porta, endereço, token mascarado e capacidades', () => {
    const tree = render(
      createElement(PairedContext.Provider, { value: pairedValue() }, createElement(SettingsScreen)),
    );
    const text = allText(tree);
    expect(text).toContain('Configurações');
    expect(text).toContain('Gateway pareado');
    expect(text).toContain('Versão');
    expect(text).toContain('9.9.9-test');
    expect(text).toContain('Porta');
    expect(text).toContain('8787');
    expect(text).toContain('http://127.0.0.1:8787/api/v1');
    expect(text).toContain(maskToken(TOKEN));
    expect(text).not.toContain(TOKEN);
    expect(text).toContain('sincronização, favoritos, histórico, streaming');
  });

  it('Desparear pede confirmação e só então chama unpair', () => {
    let unpaired = 0;
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const tree = render(
      createElement(
        PairedContext.Provider,
        { value: pairedValue({ unpair: () => (unpaired += 1) }) },
        createElement(SettingsScreen),
      ),
    );
    act(() => {
      tree.root.findByProps({ testID: 'unpair-button' }).props.onPress();
    });
    expect(alertSpy).toHaveBeenCalledTimes(1);
    const [title, , buttons] = alertSpy.mock.calls[0] as [string, string, { text: string; onPress?: () => void }[]];
    expect(title).toBe('Desparear gateway');
    expect(unpaired).toBe(0);
    const destructive = buttons.find((button) => button.text === 'Desparear');
    expect(destructive).toBeTruthy();
    act(() => {
      destructive?.onPress?.();
    });
    expect(unpaired).toBe(1);
    alertSpy.mockRestore();
  });
});