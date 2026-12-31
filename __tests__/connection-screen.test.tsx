/**
 * Testes da tela de conexão (M7-04): formulário PT-BR, validação
 * instantânea por campo, botão Colar (QR/endereço/token/lixo), pareamento
 * habilitado só com entrada válida, banners de estado que distinguem rede x
 * token x servidor, notice do gate e cancelamento durante pareamento.
 */
import { act, createElement, type ComponentProps } from 'react';
import { Text } from 'react-native';
import TestRenderer from 'react-test-renderer';
import { ApiError } from '../src/api';
import { maskToken } from '../src/pairing';
import type { PairingState } from '../src/pairing';
import { ConnectionScreen } from '../src/ui/ConnectionScreen';

const TOKEN = 'a'.repeat(64);
const IDLE: PairingState = { kind: 'idle' };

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

function inputValue(tree: TestRenderer.ReactTestRenderer, testID: string): string {
  return tree.root.findByProps({ testID }).props.value as string;
}

function type(tree: TestRenderer.ReactTestRenderer, testID: string, value: string): void {
  act(() => {
    tree.root.findByProps({ testID }).props.onChangeText(value);
  });
}

async function press(tree: TestRenderer.ReactTestRenderer, testID: string): Promise<void> {
  await act(async () => {
    await tree.root.findByProps({ testID }).props.onPress();
    // Flusha microtasks do handler assíncrono (Colar lê o clipboard).
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function render(props: Partial<ComponentProps<typeof ConnectionScreen>> = {}) {
  let tree!: TestRenderer.ReactTestRenderer;
  act(() => {
    tree = TestRenderer.create(
      createElement(ConnectionScreen, { state: IDLE, onPair: () => {}, ...props }),
    );
  });
  return tree;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('ConnectionScreen — formulário', () => {
  it('renderiza o formulário em PT-BR com labels, Colar e Parear', () => {
    const tree = render();
    const text = allText(tree);
    expect(text).toContain('Pareamento');
    expect(text).toContain('Endereço do gateway (IP e porta)');
    expect(text).toContain('Token do gateway (64 caracteres)');
    expect(text).toContain('Colar');
    expect(text).toContain('Parear');
  });

  it('Parear começa desabilitado com o formulário vazio', () => {
    const tree = render();
    const button = tree.root.findByProps({ testID: 'pair-button' });
    expect(button.props.accessibilityState?.disabled).toBe(true);
  });

  it('valida o endereço instantaneamente (porta obrigatória)', () => {
    const tree = render();
    type(tree, 'host-input', '192.168.0.10');
    expect(allText(tree)).toContain('porta obrigatória');
    type(tree, 'host-input', '192.168.0.10:8787');
    expect(allText(tree)).not.toContain('porta obrigatória');
  });

  it('valida o endereço instantaneamente (formato inválido)', () => {
    const tree = render();
    type(tree, 'host-input', 'não-um-host');
    expect(allText(tree)).toContain('host inválido');
  });

  it('valida o token instantaneamente com contador', () => {
    const tree = render();
    type(tree, 'token-input', 'abc');
    expect(allText(tree)).toContain('token deve ter 64 caracteres hexadecimais [0-9a-f] (3/64)');
    type(tree, 'token-input', TOKEN);
    expect(allText(tree)).not.toContain('token deve ter 64 caracteres');
  });

  it('submit vazio marca os campos obrigatórios', async () => {
    const tree = render();
    await press(tree, 'pair-button');
    const text = allText(tree);
    expect(text).toContain('informe o endereço do gateway');
    expect(text).toContain('informe o token do gateway');
  });
});

describe('ConnectionScreen — botão Colar', () => {
  it('preenche host e token a partir de um QR m3udeck://', async () => {
    const tree = render({ readClipboard: async () => `m3udeck://192.168.1.50:8787?token=${TOKEN}` });
    await press(tree, 'paste-button');
    expect(inputValue(tree, 'host-input')).toBe('192.168.1.50:8787');
    expect(inputValue(tree, 'token-input')).toBe(TOKEN);
    expect(allText(tree)).toContain(`QR colado — endereço e token preenchidos (token ${maskToken(TOKEN)}).`);
  });

  it('preenche o token a partir de um token puro de 64 hex', async () => {
    const tree = render({ readClipboard: async () => TOKEN });
    await press(tree, 'paste-button');
    expect(inputValue(tree, 'token-input')).toBe(TOKEN);
    expect(allText(tree)).toContain('Token colado.');
  });

  it('preenche o endereço a partir de host:porta', async () => {
    const tree = render({ readClipboard: async () => '10.0.0.2:9000' });
    await press(tree, 'paste-button');
    expect(inputValue(tree, 'host-input')).toBe('10.0.0.2:9000');
    expect(allText(tree)).toContain('Endereço colado.');
  });

  it('avisa quando o clipboard não contém nada reconhecível', async () => {
    const tree = render({ readClipboard: async () => 'oi' });
    await press(tree, 'paste-button');
    expect(allText(tree)).toContain('Nada reconhecido no clipboard');
  });

  it('avisa quando o clipboard está vazio', async () => {
    const tree = render({ readClipboard: async () => '   ' });
    await press(tree, 'paste-button');
    expect(allText(tree)).toContain('O clipboard está vazio');
  });

  it('rejeita QR malformado com mensagem legível', async () => {
    const tree = render({ readClipboard: async () => 'm3udeck://host-sem-porta?token=x' });
    await press(tree, 'paste-button');
    expect(allText(tree)).toContain('porta obrigatória');
  });
});

describe('ConnectionScreen — pareamento', () => {
  it('habilita Parear com entrada válida e dispara onPair', async () => {
    const calls: [string, string][] = [];
    const tree = render({ onPair: (host, token) => calls.push([host, token]) });
    type(tree, 'host-input', '192.168.0.10:8787');
    type(tree, 'token-input', TOKEN);
    expect(tree.root.findByProps({ testID: 'pair-button' }).props.accessibilityState?.disabled).toBe(false);
    await press(tree, 'pair-button');
    expect(calls).toEqual([['192.168.0.10:8787', TOKEN]]);
  });

  it('não dispara onPair com entrada inválida', async () => {
    const calls: [string, string][] = [];
    const tree = render({ onPair: (host, token) => calls.push([host, token]) });
    type(tree, 'host-input', '192.168.0.10');
    await press(tree, 'pair-button');
    expect(calls).toEqual([]);
  });
});

describe('ConnectionScreen — estados de erro por causa', () => {
  it('retrying/unreachable mostra erro de rede com tentativa e countdown', () => {
    const state: PairingState = {
      kind: 'retrying',
      reason: 'unreachable',
      attempt: 2,
      delayMs: 3500,
    };
    const tree = render({ state });
    const text = allText(tree);
    expect(text).toContain('Gateway inacessível');
    expect(text).toContain('mesma rede');
    expect(text).toContain('Tentativa 2');
    expect(text).toContain('~4s');
  });

  it('retrying/server_error mostra erro de servidor distinto do de rede', () => {
    const state: PairingState = {
      kind: 'retrying',
      reason: 'server_error',
      attempt: 1,
      delayMs: 1000,
    };
    const tree = render({ state });
    const text = allText(tree);
    expect(text).toContain('Servidor respondeu de forma inesperada');
    expect(text).not.toContain('Gateway inacessível');
  });

  it('failed/invalid_token mostra erro de token e mantém o formulário editável', () => {
    const state: PairingState = {
      kind: 'failed',
      reason: 'invalid_token',
      error: new ApiError('unauthorized', 'token rejeitado', 401),
    };
    const tree = render({ state });
    const text = allText(tree);
    expect(text).toContain('Token inválido');
    expect(text).toContain('não confere');
    expect(tree.root.findByProps({ testID: 'pair-button' })).toBeTruthy();
  });

  it('pairing mostra progresso e botão Cancelar; cancel dispara onCancel', async () => {
    let cancelled = 0;
    const tree = render({ state: { kind: 'pairing' }, onCancel: () => (cancelled += 1) });
    expect(allText(tree)).toContain('Conectando ao gateway…');
    expect(tree.root.findByProps({ testID: 'cancel-button' })).toBeTruthy();
    expect(() => tree.root.findByProps({ testID: 'pair-button' })).toThrow();
    await press(tree, 'cancel-button');
    expect(cancelled).toBe(1);
  });

  it('exibe o notice do gate (token salvo rejeitado)', () => {
    const tree = render({ notice: 'O token salvo não é mais válido — digite o token atual do gateway.' });
    expect(tree.root.findByProps({ testID: 'gate-notice' })).toBeTruthy();
    expect(allText(tree)).toContain('O token salvo não é mais válido');
  });

  it('input inicial do gate pré-preenche o host', () => {
    const tree = render({ initialHost: '192.168.0.10:8787' });
    expect(inputValue(tree, 'host-input')).toBe('192.168.0.10:8787');
  });
});