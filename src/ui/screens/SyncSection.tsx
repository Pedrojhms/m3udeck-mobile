/**
 * Seção de sync manual (M7-07), exibida nas Configurações: lista as
 * fontes do gateway (GET /sources), deixa escolher a fonte e dispara o
 * sync (POST /sources/:id/sync + polling de GET /jobs/:id via
 * DomainState.sync), exibindo o progresso do job — na fila, porcentagem
 * e contagem de itens durante `running`, resumo ao terminar ou a mensagem
 * de falha com nova tentativa.
 *
 * `pollIntervalMs`/`sleep` são injetáveis para testes e harnesses
 * controlarem o loop de polling sem timers reais (mesmo padrão do gate
 * de pareamento).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { PlaylistSource } from '../../api';
import type { SyncProgress } from '../../state';
import { usePaired } from '../paired-context';
import { useAsyncList } from '../use-async-list';
import { screenStyles } from './screen-styles';
import { theme } from '../theme';

export interface SyncSectionProps {
  /** Intervalo entre polls do job em ms (default do SyncService: 1000). */
  pollIntervalMs?: number;
  /** Sleep injetável no lugar do setTimeout do SyncService. */
  sleep?: (ms: number) => Promise<void>;
}

/** Texto de progresso do job, pronto para exibição. */
export function syncProgressText(progress: SyncProgress): string {
  switch (progress.state) {
    case 'queued':
      return 'Na fila…';
    case 'running': {
      const base =
        progress.progress !== null ? `Sincronizando… ${Math.round(progress.progress * 100)}%` : 'Sincronizando…';
      return progress.itemCount !== undefined ? `${base} · ${progress.itemCount} itens` : base;
    }
    case 'done':
      return 'Sincronizado';
    case 'error':
      return progress.error ? `Falha no sync: ${progress.error}` : 'Falha no sync';
  }
}

export function SyncSection({ pollIntervalMs, sleep }: SyncSectionProps) {
  const { client, domain } = usePaired();
  const sources = useAsyncList(() => client.listSources());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<SyncProgress | null>(null);
  const [doneInfo, setDoneInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const items = sources.status === 'ready' && sources.data !== null ? sources.data.items : null;
  // Pré-seleção derivada em render: mantém a escolha do usuário enquanto a
  // fonte ainda existe; caso contrário, a primeira habilitada (ou a primeira).
  const effectiveId =
    items !== null && items.length > 0
      ? selectedId !== null && items.some((source) => source.id === selectedId)
        ? selectedId
        : (items.find((source) => source.enabled) ?? items[0]).id
      : null;

  const start = useCallback(() => {
    if (effectiveId === null || running) return;
    setRunning(true);
    setError(null);
    setDoneInfo(null);
    setProgress({ jobId: '', state: 'queued', progress: null });
    const options = {
      onProgress: (next: SyncProgress) => {
        if (mountedRef.current) setProgress(next);
      },
      ...(pollIntervalMs !== undefined ? { pollIntervalMs } : {}),
      ...(sleep !== undefined ? { sleep } : {}),
    };
    domain.sync
      .start(effectiveId, options)
      .then((job) => {
        if (!mountedRef.current) return;
        setRunning(false);
        setDoneInfo(
          job.itemCount !== undefined ? `Sincronizado — ${job.itemCount} itens.` : 'Sincronizado.',
        );
        sources.refresh(); // lastSyncedAt/itemCount da fonte ficam obsoletos
      })
      .catch((syncError: unknown) => {
        if (!mountedRef.current) return;
        setRunning(false);
        setError(syncError instanceof Error ? syncError.message : 'Falha no sync.');
      });
  }, [effectiveId, running, domain, pollIntervalMs, sleep, sources]);

  const percent =
    progress !== null && progress.state === 'running' && progress.progress !== null
      ? Math.round(progress.progress * 100)
      : null;

  return (
    <View style={screenStyles.card} accessibilityLabel="Sincronização manual">
      <Text style={screenStyles.cardTitle}>Sincronização manual</Text>

      {sources.status === 'loading' && sources.data === null && (
        <Text style={screenStyles.itemMeta} testID="sync-sources-loading">
          Carregando fontes…
        </Text>
      )}

      {sources.status === 'error' && (
        <Text style={screenStyles.errorText} testID="sync-sources-error">
          {sources.error}
        </Text>
      )}

      {items !== null && items.length === 0 && (
        <Text style={screenStyles.empty} testID="sync-no-sources">
          Nenhuma fonte cadastrada no gateway.
        </Text>
      )}

      {items !== null && items.length > 0 && (
        <View style={styles.stack}>
          <View style={screenStyles.list} testID="sync-sources">
            {items.map((source: PlaylistSource) => {
              const selected = source.id === effectiveId;
              return (
                <Pressable
                  key={source.id}
                  testID={`source-row-${source.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Fonte ${source.name}`}
                  accessibilityState={{ selected }}
                  onPress={() => setSelectedId(source.id)}
                  style={[styles.sourceRow, selected ? styles.sourceRowSelected : null]}
                >
                  <View style={screenStyles.itemText}>
                    <Text style={screenStyles.itemTitle} numberOfLines={1}>
                      {source.name}
                    </Text>
                    <Text style={screenStyles.itemMeta} numberOfLines={1}>
                      {source.itemCount} itens
                      {source.lastSyncedAt ? ` · sincronizada` : ' · nunca sincronizada'}
                    </Text>
                  </View>
                  {selected && (
                    <Text style={styles.check} accessibilityLabel="Fonte selecionada">
                      ✓
                    </Text>
                  )}
                </Pressable>
              );
            })}
          </View>

          <Pressable
            testID="sync-button"
            accessibilityRole="button"
            accessibilityLabel="Sincronizar agora"
            accessibilityState={{ disabled: running || effectiveId === null }}
            disabled={running || effectiveId === null}
            onPress={start}
            style={({ pressed }) => [
              screenStyles.primaryBtn,
              running || effectiveId === null ? screenStyles.primaryBtnDisabled : null,
              pressed ? styles.pressed : null,
            ]}
          >
            <Text
              style={[
                screenStyles.primaryBtnText,
                running || effectiveId === null ? screenStyles.primaryBtnDisabledText : null,
              ]}
            >
              {running ? 'Sincronizando…' : 'Sincronizar agora'}
            </Text>
          </Pressable>

          {running && progress !== null && (
            <View testID="sync-progress" accessibilityLiveRegion="polite">
              <View style={screenStyles.progressTrack}>
                {percent !== null && (
                  <View
                    testID="sync-progress-fill"
                    style={[screenStyles.progressFill, { width: `${percent}%` }]}
                  />
                )}
              </View>
              <Text style={screenStyles.itemMeta}>{syncProgressText(progress)}</Text>
            </View>
          )}

          {doneInfo !== null && (
            <Text style={screenStyles.successText} testID="sync-done">
              {doneInfo}
            </Text>
          )}

          {error !== null && (
            <Text style={screenStyles.errorText} testID="sync-error">
              {error}
            </Text>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {
    gap: theme.spacing.md,
  },
  sourceRow: {
    alignItems: 'center',
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    flexDirection: 'row',
    gap: theme.spacing.md,
    justifyContent: 'space-between',
    padding: theme.spacing.md,
  },
  sourceRowSelected: {
    borderColor: theme.colors.primary,
    backgroundColor: theme.colors.infoBg,
  },
  check: {
    color: theme.colors.primary,
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 20,
  },
  pressed: {
    opacity: 0.7,
  },
});