/**
 * Tela Favoritos (M7-07): lista os favoritos do gateway via
 * DomainState.favorites (GET /catalog?favoritesOnly=true), com
 * desmarcar por item, puxar-para-atualizar e estados de
 * carregando/erro/vazio. O toque no item abre o player (M7-08) via
 * `onOpenItem` quando o dono da rota o injeta.
 */
import { useCallback, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import type { MediaItem } from '../../api';
import { CATALOG_CACHE_PREFIX } from '../../state';
import { categoryLabel } from '../format';
import { usePaired } from '../paired-context';
import { useAsyncList } from '../use-async-list';
import { screenStyles } from './screen-styles';
import { theme } from '../theme';

export interface FavoritesScreenProps {
  /** Abre o item no player (chegada no M7-08). */
  onOpenItem?: (item: MediaItem) => void;
}

export function FavoritesScreen({ onOpenItem }: FavoritesScreenProps) {
  const { domain } = usePaired();
  const list = useAsyncList(() => domain.favorites.list());
  // IDs desmarcados nesta sessão: a linha sai na hora, sem recarregar a
  // página. Derivação em render — nada de efeito de sincronização.
  const [removedIds, setRemovedIds] = useState<ReadonlySet<string>>(new Set());
  const [pendingIds, setPendingIds] = useState<ReadonlySet<string>>(new Set());
  const [actionError, setActionError] = useState<string | null>(null);

  const items =
    list.status === 'ready' && list.data !== null
      ? list.data.items.filter((item) => !removedIds.has(item.id))
      : null;

  const unfavorite = useCallback(
    (item: MediaItem) => {
      setActionError(null);
      setPendingIds((prev) => new Set(prev).add(item.id));
      domain.favorites
        .toggle(item.id)
        .then(() => {
          setRemovedIds((prev) => new Set(prev).add(item.id));
        })
        .catch((error: unknown) => {
          setActionError(
            error instanceof Error ? error.message : 'Não foi possível atualizar o favorito.',
          );
        })
        .finally(() => {
          setPendingIds((prev) => {
            const next = new Set(prev);
            next.delete(item.id);
            return next;
          });
        });
    },
    [domain],
  );

  const onRefresh = async () => {
    // Puxar-para-atualizar é pedido explícito de dados novos: descarta a
    // página em cache (TTL de 60s serve à navegação, não a este gesto).
    domain.cache.invalidate(CATALOG_CACHE_PREFIX);
    await list.refresh();
  };

  const showLoading = list.status === 'loading' && items === null;
  const showError = list.status === 'error' && items === null;

  return (
    <View style={screenStyles.screen} accessibilityLabel="Favoritos">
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
          Favoritos
        </Text>

        {actionError !== null && (
          <Text style={screenStyles.errorText} testID="favorites-action-error">
            {actionError}
          </Text>
        )}

        {showLoading && (
          <Text style={screenStyles.empty} testID="favorites-loading">
            Carregando favoritos…
          </Text>
        )}

        {showError && (
          <View style={screenStyles.card} testID="favorites-error">
            <Text style={screenStyles.errorText}>{list.error}</Text>
            <Pressable
              testID="favorites-retry"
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
          <Text style={screenStyles.empty} testID="favorites-empty">
            Nenhum favorito ainda. Marque itens no Catálogo para vê-los aqui.
          </Text>
        )}

        {items !== null && items.length > 0 && (
          <View style={screenStyles.list} testID="favorites-list">
            {items.map((item) => (
              <View key={item.id} style={screenStyles.itemRow} testID={`favorite-row-${item.id}`}>
                <Pressable
                  testID={`open-favorite-${item.id}`}
                  style={screenStyles.itemText}
                  accessibilityRole="button"
                  accessibilityLabel={`Abrir ${item.title}`}
                  onPress={() => onOpenItem?.(item)}
                >
                  <Text style={screenStyles.itemTitle} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <Text style={screenStyles.itemMeta} numberOfLines={1}>
                    {categoryLabel(item.category)} · {item.groupTitle}
                  </Text>
                </Pressable>
                <Pressable
                  testID={`unfavorite-${item.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={`Remover ${item.title} dos favoritos`}
                  accessibilityState={{ disabled: pendingIds.has(item.id) }}
                  disabled={pendingIds.has(item.id)}
                  onPress={() => unfavorite(item)}
                  style={screenStyles.iconBtn}
                >
                  <Text style={styles.heart} accessibilityLabel="Remover dos favoritos">
                    ♥
                  </Text>
                </Pressable>
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}

const styles = {
  scroll: { flex: 1 },
  heart: {
    color: theme.colors.danger,
    fontSize: 18,
    lineHeight: 22,
  },
};