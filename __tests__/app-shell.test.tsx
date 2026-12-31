/**
 * Testes do shell (M7-04/M7-07): metadados das abas em PT-BR e a tela
 * Configurações com o contexto pareado (versão, porta, endereço, token
 * mascarado, capacidades, seção de sync manual) e o despareamento com
 * confirmação. Catálogo (M7-05), Favoritos e Recentes (M7-07) têm
 * telas reais com suítes próprias.
 */
import { act, createElement } from 'react';
import { Alert, Text } from 'react-native';
import TestRenderer from 'react-test-renderer';
import { maskToken } from '../src/pairing';
import type { Info } from '../src/api/types';
import { PairedContext } from '../src/ui/paired-context';
import type { PairedValue } from '../src/ui/pairing-gate';
import { TABS } from '../src/ui/tabs-meta';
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
    // SyncSection lê GET /sources via client; o shell de teste não tem
    // gateway, então devolve lista vazia ("Nenhuma fonte cadastrada").
    client: { listSources: async () => ({ items: [] }) } as unknown as PairedValue['client'],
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

describe('SettingsScreen', () => {
  it('mostra versão, porta, endereço, token mascarado e capacidades', async () => {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
      tree = TestRenderer.create(
        createElement(PairedContext.Provider, { value: pairedValue() }, createElement(SettingsScreen)),
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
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
    // Seção de sync manual (M7-07): sem fontes cadastradas no mock.
    expect(text).toContain('Sincronização manual');
    expect(text).toContain('Nenhuma fonte cadastrada no gateway.');
  });

  it('Desparear pede confirmação e só então chama unpair', async () => {
    let unpaired = 0;
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
      tree = TestRenderer.create(
        createElement(
          PairedContext.Provider,
          { value: pairedValue({ unpair: () => (unpaired += 1) }) },
          createElement(SettingsScreen),
        ),
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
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