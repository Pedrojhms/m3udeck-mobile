/**
 * Tela do player (M7-08): reprodução via adapter expo-video sobre
 * GET /stream/:id. Cabeçalhos User-Agent/Referer entram na fonte quando
 * o contrato os expõe; VOD retoma a posição (prop `resumeSec` ou
 * DomainState.history.lastPosition) e grava histórico (PUT /history/:id)
 * em pausa/fim/desmonte — ao vivo registra sem posição. Tela cheia
 * esconde a barra superior e trava a orientação (src/player). Erros
 * distinguem codec x rede com mensagem PT-BR e detalhe técnico.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { VideoView, useVideoPlayer } from 'expo-video';
import type { MediaCategory, StreamLink } from '../../api';
import {
  classifyPlayerFailure,
  enterFullscreen,
  exitFullscreen,
  streamLinkFailure,
  buildVideoSource,
  type PlayerFailure,
} from '../../player';
import { formatDuration } from '../format';
import { usePaired } from '../paired-context';
import { playerStyles as styles } from './player-styles';

/** Intervalo do evento timeUpdate (também o ritmo da posição na UI). */
export const TIME_UPDATE_INTERVAL_SEC = 5;

export interface PlayerScreenProps {
  /** Id do item no catálogo (GET /stream/:id e PUT /history/:id). */
  itemId: string;
  /** Título exibido na barra superior. */
  title: string;
  /** Categoria da mídia: 'live' não retoma nem grava posição. */
  category: MediaCategory;
  /** Posição de retomada conhecida (ex.: lastPositionSec do item). */
  resumeSec?: number;
  /** Volta para a tela anterior (rota chama router.back()). */
  onBack?: () => void;
}

type LinkState =
  | { kind: 'loading' }
  | { kind: 'error'; failure: PlayerFailure }
  | { kind: 'ready'; link: StreamLink };

export function PlayerScreen({
  itemId,
  title,
  category,
  resumeSec,
  onBack,
}: PlayerScreenProps) {
  const { client, domain } = usePaired();
  const isLive = category === 'live';

  // Alvo de retomada: a posição trazida pela rota tem prioridade; sem
  // ela, a última posição conhecida do item na camada de estado.
  const resumeTargetRef = useRef(
    resumeSec !== undefined && resumeSec > 0
      ? resumeSec
      : (domain.history.lastPosition(itemId) ?? 0),
  );

  const [linkState, setLinkState] = useState<LinkState>({ kind: 'loading' });
  const [status, setStatus] = useState<'idle' | 'loading' | 'readyToPlay' | 'error'>('idle');
  const [isPlaying, setIsPlaying] = useState(false);
  const [positionSec, setPositionSec] = useState(0);
  const [durationSec, setDurationSec] = useState(0);
  const [playerFailure, setPlayerFailure] = useState<PlayerFailure | null>(null);
  const [fullscreen, setFullscreen] = useState(false);

  const positionRef = useRef(0);
  const playingRef = useRef(false);
  const resumedRef = useRef(false);
  const startedRef = useRef(false);

  /** Grava o histórico na posição atual (ao vivo: sem posição). */
  const recordPosition = useCallback(() => {
    const pos = Math.floor(positionRef.current);
    const position = !isLive && pos > 0 ? pos : undefined;
    void domain.history.record(itemId, position).catch(() => {
      // Histórico é melhor esforço: falha de rede não derruba o player.
    });
  }, [domain, itemId, isLive]);
  const recordRef = useRef(recordPosition);
  useEffect(() => {
    recordRef.current = recordPosition;
  });

  // Resolução do link de reprodução. O efeito só dispara o fetch; todo
  // setState acontece na continuação (regra do repo: sem setState
  // síncrono no corpo do efeito).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await client.getStream(itemId);
        if (!cancelled) setLinkState({ kind: 'ready', link: response });
      } catch (error) {
        if (!cancelled) setLinkState({ kind: 'error', failure: streamLinkFailure(error) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, itemId]);

  /** Retry manual do gesture: limpa o estado e refaz o fetch. */
  const retry = useCallback(() => {
    setLinkState({ kind: 'loading' });
    setPlayerFailure(null);
    void (async () => {
      try {
        const response = await client.getStream(itemId);
        setLinkState({ kind: 'ready', link: response });
      } catch (error) {
        setLinkState({ kind: 'error', failure: streamLinkFailure(error) });
      }
    })();
  }, [client, itemId]);

  const source = linkState.kind === 'ready' ? buildVideoSource(linkState.link) : null;
  const player = useVideoPlayer(source, (instance) => {
    instance.timeUpdateEventInterval = TIME_UPDATE_INTERVAL_SEC;
  });

  // Assinatura dos eventos do player: status (erro/pronto), play/pause,
  // posição, duração e fim da reprodução.
  useEffect(() => {
    const subscriptions = [
      player.addListener('statusChange', ({ status: next, error }) => {
        setStatus(next);
        setPlayerFailure(error !== undefined ? classifyPlayerFailure(error.message) : null);
        if (next === 'readyToPlay') {
          setDurationSec(player.duration);
          if (!resumedRef.current && !isLive && resumeTargetRef.current > 0) {
            resumedRef.current = true;
            player.currentTime = resumeTargetRef.current;
          }
          if (!startedRef.current) {
            startedRef.current = true;
            player.play();
          }
        }
      }),
      player.addListener('playingChange', ({ isPlaying: playing }) => {
        const was = playingRef.current;
        playingRef.current = playing;
        setIsPlaying(playing);
        if (was && !playing) recordRef.current();
      }),
      player.addListener('timeUpdate', ({ currentTime }) => {
        positionRef.current = currentTime;
        setPositionSec(currentTime);
      }),
      player.addListener('sourceLoad', ({ duration }) => {
        setDurationSec(duration);
      }),
      player.addListener('playToEnd', () => {
        recordRef.current();
        setIsPlaying(false);
        playingRef.current = false;
      }),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.remove();
    };
  }, [player, isLive]);

  // Desmonte: grava a posição final e destrava a orientação.
  useEffect(
    () => () => {
      recordRef.current();
      void exitFullscreen();
    },
    [],
  );

  const togglePlay = useCallback(() => {
    if (playingRef.current) player.pause();
    else player.play();
  }, [player]);

  const toggleFullscreen = useCallback(() => {
    setFullscreen((prev) => {
      const next = !prev;
      void (next ? enterFullscreen() : exitFullscreen());
      return next;
    });
  }, []);

  const failure = linkState.kind === 'error' ? linkState.failure : playerFailure;
  const loading =
    failure === null &&
    (linkState.kind === 'loading' || status === 'idle' || status === 'loading');

  const timeLabel = isLive
    ? 'Ao vivo'
    : durationSec > 0
      ? `${formatDuration(positionSec)} / ${formatDuration(durationSec)}`
      : formatDuration(positionSec);

  return (
    <View style={styles.screen} testID="player-screen" accessibilityLabel={`Player: ${title}`}>
      <VideoView
        testID="player-video"
        player={player}
        nativeControls={false}
        contentFit="contain"
        style={styles.video}
      />

      {loading && (
        <View style={styles.center} testID="player-loading">
          <Text style={styles.loading}>Carregando stream…</Text>
        </View>
      )}

      {failure !== null && (
        <View style={styles.errorCard} testID="player-error">
          <Text style={styles.errorTitle}>{failure.title}</Text>
          <Text style={styles.errorBody}>{failure.body}</Text>
          <Text style={styles.errorDetail} testID="player-error-detail">
            {failure.detail}
          </Text>
          <Pressable
            testID="player-retry"
            accessibilityRole="button"
            accessibilityLabel="Tentar novamente"
            onPress={retry}
            style={styles.retryBtn}
          >
            <Text style={styles.retryText}>Tentar novamente</Text>
          </Pressable>
        </View>
      )}

      {failure === null && (
        <>
          {!fullscreen && (
            <View style={styles.topBar} testID="player-top-bar">
              <Pressable
                testID="player-back"
                accessibilityRole="button"
                accessibilityLabel="Voltar"
                onPress={onBack}
                style={styles.backBtn}
                hitSlop={8}
              >
                <Text style={styles.backText}>‹ Voltar</Text>
              </Pressable>
              <Text style={styles.title} numberOfLines={1} testID="player-title">
                {title}
              </Text>
              {isLive && (
                <Text style={styles.liveBadge} testID="player-live-badge">
                  AO VIVO
                </Text>
              )}
            </View>
          )}

          <View style={styles.bottomBar} testID="player-bottom-bar">
            <Pressable
              testID="player-play"
              accessibilityRole="button"
              accessibilityLabel={isPlaying ? 'Pausar' : 'Reproduzir'}
              onPress={togglePlay}
              style={styles.controlBtn}
            >
              <Text style={styles.controlText}>{isPlaying ? 'Pausar' : 'Reproduzir'}</Text>
            </Pressable>
            <Text style={styles.time} testID="player-time">
              {timeLabel}
            </Text>
            <Pressable
              testID="player-fullscreen"
              accessibilityRole="button"
              accessibilityState={{ checked: fullscreen }}
              accessibilityLabel={fullscreen ? 'Sair da tela cheia' : 'Tela cheia'}
              onPress={toggleFullscreen}
              style={styles.controlBtn}
            >
              <Text style={styles.controlText}>
                {fullscreen ? 'Sair' : 'Tela cheia'}
              </Text>
            </Pressable>
          </View>
        </>
      )}
    </View>
  );
}