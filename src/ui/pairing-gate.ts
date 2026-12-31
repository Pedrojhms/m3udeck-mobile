/**
 * Gate de pareamento do app (M7-04): máquina de estados da UI entre
 * "restaurando pareamento salvo", "formulário de conexão" e "shell pareado".
 *
 * O gate é dono da PairingSession (criada por connectPairing/restorePairing)
 * e tradutores dos estados da sessão para a UI:
 * - sem credenciais salvas → fase `form` (tela de conexão vazia);
 * - credenciais salvas → restore com reconexão automática; o formulário
 *   aparece pré-preenchido com host:porta enquanto o gateway não responde;
 * - handshake OK → fase `paired` com cliente v1, /info, credenciais,
 *   DomainState e ação de desparear;
 * - token salvo rejeitado (401) → volta ao `form` com aviso;
 * - desparear → apaga o SecureStore e volta ao `form`.
 *
 * Injeção (store/fetchImpl/timeoutMs) existe para testes e para o smoke de
 * aceite contra gateway real; o app de produção usa os defaults.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { createApiClient, type FetchLike, type M3uDeckApiClient } from '../api';
import type { Info } from '../api/types';
import {
  connectPairing,
  forgetPairing,
  loadCredentials,
  parseHostPort,
  parsePairingInput,
  restorePairing,
  type PairingSession,
  type PairingState,
} from '../pairing';
import type { GatewayCredentials, SecureStoreLike } from '../pairing/storage';
import { DomainState } from '../state';

export type GatePhase = 'restoring' | 'form' | 'paired';

/** O que o shell pareado precisa: cliente, /info, credenciais e domínio. */
export interface PairedValue {
  client: M3uDeckApiClient;
  info: Info;
  credentials: GatewayCredentials;
  domain: DomainState;
  /** Despareia: para a sessão, apaga credenciais e volta ao formulário. */
  unpair: () => void;
}

export interface GateOptions {
  store?: SecureStoreLike;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}

export interface GateResult {
  phase: GatePhase;
  /** Estado vivo da sessão de pareamento (idle quando não há sessão). */
  state: PairingState;
  paired: PairedValue | null;
  /** Aviso do gate (ex.: token salvo rejeitado), exibido na tela de conexão. */
  notice: string | null;
  /** host:porta pré-preenchido no formulário (restore/retentativa). */
  initialHost: string | null;
  /** Inicia um pareamento manual/QR com a entrada do formulário. */
  pair: (hostPort: string, token: string) => void;
  /** Cancela a sessão em voo (volta ao formulário livre). */
  cancel: () => void;
}

const IDLE: PairingState = { kind: 'idle' };

function hostPortOf(baseUrl: string): string | null {
  try {
    const { host, port } = parseHostPort(baseUrl);
    return `${host}:${port}`;
  } catch {
    return null;
  }
}

export function usePairingGate(options: GateOptions = {}): GateResult {
  const [phase, setPhase] = useState<GatePhase>('restoring');
  const [state, setState] = useState<PairingState>(IDLE);
  const [paired, setPaired] = useState<PairedValue | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [initialHost, setInitialHost] = useState<string | null>(null);

  // Opções lidas via ref: o efeito de mount roda uma vez só e não pode
  // depender da identidade do objeto `options` entre renders. A atualização
  // da ref acontece em efeito (declarado antes do mount) para não tocar em
  // refs durante o render.
  const optsRef = useRef(options);
  useEffect(() => {
    optsRef.current = options;
  });

  const sessionRef = useRef<PairingSession | null>(null);
  const genRef = useRef(0);
  const mountedRef = useRef(true);
  const unpairRef = useRef<() => void>(() => {});
  /** Transporte injetado (testes/smoke) repassado ao cliente pareado. */
  const transportRef = useRef<{ fetchImpl?: FetchLike; timeoutMs?: number }>({});

  /** Traduz um estado da sessão para a fase/aviso da UI. */
  const handleState = useCallback((next: PairingState, creds: GatewayCredentials, source: 'restore' | 'manual') => {
    setState(next);
    switch (next.kind) {
      case 'paired': {
        const client = createApiClient({
          baseUrl: creds.baseUrl,
          token: creds.token,
          ...transportRef.current,
        });
        setPaired({
          client,
          info: next.info,
          credentials: creds,
          domain: new DomainState(client),
          unpair: () => unpairRef.current(),
        });
        setPhase('paired');
        setNotice(null);
        break;
      }
      case 'failed':
        setPhase('form');
        setNotice(
          source === 'restore' && next.reason === 'invalid_token'
            ? 'O token salvo não é mais válido — digite o token atual do gateway.'
            : null,
        );
        break;
      case 'retrying':
      case 'pairing':
        // O formulário fica visível (pré-preenchido no restore) com o banner
        // de estado — o usuário pode editar/cancelar enquanto reconectamos.
        setPhase('form');
        break;
      case 'stopped':
        setState(IDLE);
        setPhase('form');
        setNotice(null);
        break;
      default:
        break; // idle
    }
  }, []);

  const unpair = useCallback(() => {
    genRef.current += 1;
    sessionRef.current?.stop();
    sessionRef.current = null;
    void forgetPairing(optsRef.current.store);
    setPaired(null);
    setState(IDLE);
    setInitialHost(null);
    setNotice('Despareado deste gateway — as credenciais foram removidas deste aparelho.');
    setPhase('form');
  }, []);
  useEffect(() => {
    unpairRef.current = unpair;
  }, [unpair]);

  // Mount: restaura o pareamento salvo, se houver.
  useEffect(() => {
    mountedRef.current = true;
    const gen = ++genRef.current;
    let cancelled = false;

    void (async () => {
      const { store, fetchImpl, timeoutMs } = optsRef.current;
      let creds: GatewayCredentials | null;
      try {
        creds = await loadCredentials(store);
      } catch {
        creds = null;
      }
      if (cancelled || gen !== genRef.current || !mountedRef.current) return;
      if (!creds) {
        setPhase('form');
        setState(IDLE);
        return;
      }
      setInitialHost(hostPortOf(creds.baseUrl));
      transportRef.current = { fetchImpl, timeoutMs };
      const session = await restorePairing({
        store,
        fetchImpl,
        timeoutMs,
        onState: (next) => {
          if (cancelled || gen !== genRef.current || !mountedRef.current) return;
          handleState(next, creds as GatewayCredentials, 'restore');
        },
      });
      if (cancelled || gen !== genRef.current || !mountedRef.current) {
        session?.stop();
        return;
      }
      if (!session) {
        // Corrido entre o load e o restore (despareamento externo): forma livre.
        setPhase('form');
        setState(IDLE);
        return;
      }
      sessionRef.current = session;
      void session.start();
    })();

    return () => {
      cancelled = true;
      mountedRef.current = false;
      sessionRef.current?.stop();
      sessionRef.current = null;
    };
  }, [handleState]);

  const pair = useCallback(
    (hostPort: string, token: string) => {
      const gen = ++genRef.current;
      sessionRef.current?.stop();
      setNotice(null);
      let creds: GatewayCredentials;
      try {
        const parsed = parsePairingInput(hostPort, token);
        creds = { baseUrl: parsed.baseUrl, token: parsed.token };
      } catch (error) {
        setNotice(error instanceof Error ? error.message : 'entrada inválida');
        setPhase('form');
        return;
      }
      const { store, fetchImpl, timeoutMs } = optsRef.current;
      transportRef.current = { fetchImpl, timeoutMs };
      const session = connectPairing({
        input: hostPort,
        token,
        store,
        fetchImpl,
        timeoutMs,
        onState: (next) => {
          if (gen !== genRef.current || !mountedRef.current) return;
          handleState(next, creds, 'manual');
        },
      });
      sessionRef.current = session;
      setInitialHost(null);
      void session.start();
    },
    [handleState],
  );

  const cancel = useCallback(() => {
    // stop() emite `stopped`, que handleState traduz de volta ao formulário.
    sessionRef.current?.stop();
  }, []);

  return { phase, state, paired, notice, initialHost, pair, cancel };
}