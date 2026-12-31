/**
 * Fluxo de pareamento ponta a ponta da UI (M7-04): gate + tela de conexão
 * integrados contra o gateway mock — digitar endereço/token, colar QR,
 * parear até o shell pareado e o caminho do token inválido.
 */
import { act, createElement, useEffect } from 'react';
import { Text } from 'react-native';
import TestRenderer from 'react-test-renderer';
import { ConnectionScreen } from '../src/ui/ConnectionScreen';
import { usePairingGate, type GateOptions, type GateResult } from '../src/ui/pairing-gate';
import {
  INFO_BODY,
  nodeFetchAdapter,
  startMockGateway,
  type MockGateway,
  type MockRoute,
} from './support/gateway-mock';

const TOKEN = 'a'.repeat(64);
const OK_HEALTH: MockRoute = { body: { status: 'ok' } };
const OK_INFO: MockRoute = { body: INFO_BODY };

async function mountApp(options: GateOptions, readClipboard?: () => Promise<string>) {
  const box: { current: GateResult | null } = { current: null };
  function Harness() {
    const gate = usePairingGate(options);
    useEffect(() => {
      box.current = gate;
    });
    if (gate.phase === 'paired' && gate.paired) {
      return createElement(Text, { testID: 'shell' }, `SHELL:${gate.paired.info.version}`);
    }
    return createElement(ConnectionScreen, {
      state: gate.state,
      notice: gate.notice,
      initialHost: gate.initialHost,
      onPair: gate.pair,
      onCancel: gate.cancel,
      readClipboard,
    });
  }
  let tree!: TestRenderer.ReactTestRenderer;
  await act(async () => {
    tree = TestRenderer.create(createElement(Harness));
  });
  return { tree, box };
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

async function waitFor(
  box: { current: GateResult | null },
  predicate: (gate: GateResult) => boolean,
  timeoutMs = 3000,
): Promise<void> {
  const start = Date.now();
  for (;;) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
    });
    const gate = box.current;
    if (gate && predicate(gate)) return;
    if (Date.now() - start > timeoutMs) {
      const g = box.current;
      throw new Error(
        `waitFor: tempo esgotado (phase=${g?.phase} state=${g?.state?.kind} notice=${g?.notice})`,
      );
    }
  }
}

function type(tree: TestRenderer.ReactTestRenderer, testID: string, value: string): void {
  act(() => {
    tree.root.findByProps({ testID }).props.onChangeText(value);
  });
}

async function press(tree: TestRenderer.ReactTestRenderer, testID: string): Promise<void> {
  await act(async () => {
    await tree.root.findByProps({ testID }).props.onPress();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('fluxo de pareamento da UI', () => {
  let gateway: MockGateway;

  beforeEach(async () => {
    gateway = await startMockGateway({ 'GET /health': OK_HEALTH, 'GET /info': OK_INFO });
  });

  afterEach(async () => {
    await gateway.close();
  });

  it('digita endereço e token, pareia e chega ao shell com o /info', async () => {
    const { tree, box } = await mountApp({ fetchImpl: nodeFetchAdapter() });
    await waitFor(box, (g) => g.phase === 'form');
    type(tree, 'host-input', `127.0.0.1:${gateway.port}`);
    type(tree, 'token-input', TOKEN);
    await press(tree, 'pair-button');
    await waitFor(box, (g) => g.phase === 'paired');
    expect(allText(tree)).toContain(`SHELL:${INFO_BODY.version}`);
    tree.unmount();
  });

  it('cola o QR, pareia e chega ao shell', async () => {
    const qr = `m3udeck://127.0.0.1:${gateway.port}?token=${TOKEN}`;
    const { tree, box } = await mountApp(
      { fetchImpl: nodeFetchAdapter() },
      async () => qr,
    );
    await waitFor(box, (g) => g.phase === 'form');
    await press(tree, 'paste-button');
    await press(tree, 'pair-button');
    await waitFor(box, (g) => g.phase === 'paired');
    expect(allText(tree)).toContain(`SHELL:${INFO_BODY.version}`);
    tree.unmount();
  });

  it('token errado mostra o erro de token e permanece na tela de conexão', async () => {
    const denyGateway = await startMockGateway({
      'GET /health': OK_HEALTH,
      'GET /info': { status: 401, body: { error: { code: 'unauthorized', message: 'token' } } },
    });
    const { tree, box } = await mountApp({ fetchImpl: nodeFetchAdapter() });
    await waitFor(box, (g) => g.phase === 'form');
    type(tree, 'host-input', `127.0.0.1:${denyGateway.port}`);
    type(tree, 'token-input', TOKEN);
    await press(tree, 'pair-button');
    await waitFor(box, (g) => g.state.kind === 'failed');
    const text = allText(tree);
    expect(text).toContain('Token inválido');
    expect(text).not.toContain('SHELL:');
    await denyGateway.close();
    tree.unmount();
  });
});