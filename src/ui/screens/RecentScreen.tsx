/**
 * Tela Recentes — continuar assistindo (M7-07): histórico via
 * DomainState.history.listRecent (GET /catalog?recentOnly=true), com a
 * data de "assistido em" e a posição retomável por item. O toque no item
 * pede a abertura no player (M7-08) via `onOpenItem`; a posição de
 * retomada fica disponível em DomainState.history.lastPosition(id).
 */
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import type { MediaItem } from '../../api';
import { CATALOG_CACHE_PREFIX } from '../../state';
import { formatDuration, formatWatchedAt } from '../format';
import { usePaired } from '../paired-context';
import { useAsyncList } from '../use-async-list';
import { screenStyles } from './screen-styles';
import { theme } from '../theme';

export interface RecentScreenProps {
  /** Abre o item no player retomando a posição (chegada no M7-08). */
  onOpenItem?: (item: MediaItem) => void;
}

function metaOf(item: MediaItem): string | null {
  const parts: string[] = [];
  if (item.lastWatchedAt) {
    const when = formatWatchedAt(item.lastWatchedAt);
    if (when) parts.push(`Assistido em ${when}`);
  }
  if (item.lastPositionSec !== undefined && item.lastPositionSec > 0) {
    parts.push(`Retomar em ${formatDuration(item.lastPositionSec)}`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function RecentScreen({ onOpenItem }: RecentScreenProps) {
  const { domain } = usePaired();
  const list = useAsyncList(() => domain.history.listRecent());

  const onRefresh = async () => {
    // Puxar-para-atualizar é pedido explícito de dados novos: descarta a
    // página em cache (TTL de 60s serve à navegação, não a este gesto).
    domain.cache.invalidate(CATALOG_CACHE_PREFIX);
    await list.refresh();
  };

  const showLoading = list.status === 'loading' && list.data === null;
  const showError = list.status === 'error' && list.data === null;
  const items = list.data?.items ?? null;

  return (
    <View style={screenStyles.screen} accessibilityLabel="Recentes">
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={screenStyles.content}
        refreshControl={
          <RefreshControl
            refreshing={list.status === 'loading'}
            onRefresh={onRefresh}
            tintColor={theme.colors.primary}
            colors={[theme.colors.primary]}
          />
        }
      >
        <Text style={screenStyles.title} accessibilityRole="header">
          Recentes
        </Text>

        {showLoading && (
          <Text style={screenStyles.empty} testID="recent-loading">
            Carregando recentes…
          </Text>
        )}

        {showError && (
          <View style={screenStyles.card} testID="recent-error">
            <Text style={screenStyles.errorText}>{list.error}</Text>
            <Pressable
              testID="recent-retry"
              accessibilityRole="button"
              accessibilityLabel="Tentar novamente"
              onPress={list.refresh}
              style={screenStyles.primaryBtn}
            >
              <Text style={screenStyles.primaryBtnText}>Tentar novamente</Text>
            </Pressable>
          </View>
        )}

        {list.status === 'ready' && items !== null && items.length === 0 && (
          <Text style={screenStyles.empty} testID="recent-empty">
            Nada assistido ainda. Reproduza um item do Catálogo para ele aparecer aqui.
          </Text>
        )}

        {items !== null && items.length > 0 && (
          <View style={screenStyles.list} testID="recent-list">
            {items.map((item) => {
              const meta = metaOf(item);
              return (
                <Pressable
                  key={item.id}
                  testID={`recent-row-${item.id}`}
                  style={screenStyles.itemRow}
                  accessibilityRole="button"
                  accessibilityLabel={`Continuar ${item.title}`}
                  onPress={() => onOpenItem?.(item)}
                >
                  <View style={screenStyles.itemText}>
                    <Text style={screenStyles.itemTitle} numberOfLines={1}>
                      {item.title}
                    </Text>
                    {meta !== null && (
                      <Text style={screenStyles.itemMeta} numberOfLines={1}>
                        {meta}
                      </Text>
                    )}
                  </View>
                  <Text style={styles.play} accessibilityLabel="Continuar assistindo">
                    ▶
                  </Text>
                </Pressable>
              );
            })}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = {
  scroll: { flex: 1 },
  play: {
    color: theme.colors.primary,
    fontSize: 16,
    lineHeight: 20,
  },
};