/**
 * Tela Catálogo (M7-05): lista virtualizada de GET /catalog com
 * paginação (?profile=mobile é o default do cliente SDK), filtro por
 * categoria/grupo via GET /catalog/groups, busca FTS5 com debounce
 * ~300ms e toggle de favorito otimista (rollback em erro). Consome o
 * cliente pareado e o DomainState via PairedContext.
 */
import { useEffect, useState } from 'react';
import { FlatList, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { GroupSummary, MediaCategory, MediaItem } from '../../api';
import { usePaired } from '../paired-context';
import { catalogStyles as styles } from './catalog-styles';
import {
  SEARCH_DEBOUNCE_MS,
  useCatalogPages,
  type CatalogFilters,
} from './use-catalog-pages';

/** Rótulos PT-BR das categorias no subtítulo da linha. */
const CATEGORY_LABELS: Record<MediaCategory, string> = {
  live: 'Ao vivo',
  movie: 'Filme',
  series: 'Série',
};

/** Chips de filtro de categoria (undefined = todas). */
const CATEGORY_CHIPS: { value: MediaCategory | undefined; label: string; testId: string }[] = [
  { value: undefined, label: 'Todos', testId: 'category-chip-all' },
  { value: 'live', label: 'Ao vivo', testId: 'category-chip-live' },
  { value: 'movie', label: 'Filmes', testId: 'category-chip-movie' },
  { value: 'series', label: 'Séries', testId: 'category-chip-series' },
];

export interface CatalogScreenProps {
  /** Abre o item no player (M7-08); a posição de retomada viaja no item. */
  onOpenItem?: (item: MediaItem) => void;
}

export function CatalogScreen({ onOpenItem }: CatalogScreenProps = {}) {
  const { client, domain } = usePaired();

  // Busca: texto imediato no input, consulta só após o debounce.
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<MediaCategory | undefined>(undefined);
  const [groupTitle, setGroupTitle] = useState<string | undefined>(undefined);

  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [favError, setFavError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchText.trim()), SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchText]);

  const filters: CatalogFilters = { category, groupTitle, search };
  const pages = useCatalogPages(client, filters);

  // Grupos agregados: no mount e a cada troca de categoria (a contagem é
  // por categoria). Se o grupo selecionado sumir da nova lista, limpa.
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await client.listGroups(category ? { category } : {});
        if (cancelled) return;
        setGroups(response.items);
        setGroupTitle((prev) =>
          prev !== undefined && !response.items.some((group) => group.name === prev)
            ? undefined
            : prev,
        );
      } catch {
        if (!cancelled) setGroups([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [client, category]);

  /** Favorito otimista: inverte na lista, confirma com a API, reverte em erro. */
  async function toggleFavorite(item: MediaItem): Promise<void> {
    const next = !item.isFavorite;
    pages.patchFavorite(item.id, next);
    setFavError(null);
    try {
      const updated = await domain.favorites.set(item.id, next);
      pages.patchFavorite(item.id, updated.isFavorite);
    } catch {
      pages.patchFavorite(item.id, item.isFavorite);
      setFavError('Não foi possível atualizar o favorito.');
    }
  }

  function renderRow({ item }: { item: MediaItem }) {
    const subtitle = `${item.groupTitle} · ${CATEGORY_LABELS[item.category]}`;
    return (
      <Pressable
        testID={`catalog-row-${item.id}`}
        style={styles.row}
        accessibilityRole="button"
        accessibilityLabel={`${item.title}, ${subtitle}`}
        onPress={() => onOpenItem?.(item)}
      >
        <View style={styles.rowText}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {item.title}
          </Text>
          <Text style={styles.rowSubtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
        <Pressable
          testID={`favorite-button-${item.id}`}
          onPress={() => void toggleFavorite(item)}
          accessibilityRole="button"
          accessibilityState={{ checked: item.isFavorite }}
          accessibilityLabel={
            item.isFavorite ? `Remover favorito de ${item.title}` : `Favoritar ${item.title}`
          }
          hitSlop={8}
          style={styles.favButton}
        >
          <Ionicons
            name={item.isFavorite ? 'star' : 'star-outline'}
            size={22}
            color={item.isFavorite ? '#f59e0b' : '#6b7280'}
          />
        </Pressable>
      </Pressable>
    );
  }

  return (
    <View style={styles.screen} accessibilityLabel="Catálogo">
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header">
          Catálogo
        </Text>
        <TextInput
          testID="catalog-search"
          style={styles.searchInput}
          value={searchText}
          onChangeText={setSearchText}
          placeholder="Buscar no catálogo"
          placeholderTextColor="#6b7280"
          returnKeyType="search"
          clearButtonMode="while-editing"
          accessibilityLabel="Buscar no catálogo"
        />
      </View>

      <View style={styles.chipsRow}>
        {CATEGORY_CHIPS.map((chip) => {
          const active = category === chip.value;
          return (
            <Pressable
              key={chip.testId}
              testID={chip.testId}
              onPress={() => setCategory(chip.value)}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={[styles.chip, active && styles.chipActive]}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>{chip.label}</Text>
            </Pressable>
          );
        })}
      </View>

      {groups.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.groupsRow}
          testID="catalog-groups"
        >
          <Pressable
            testID="group-chip-all"
            onPress={() => setGroupTitle(undefined)}
            accessibilityRole="button"
            accessibilityState={{ selected: groupTitle === undefined }}
            style={[styles.chip, groupTitle === undefined && styles.chipActive]}
          >
            <Text
              style={[styles.chipText, groupTitle === undefined && styles.chipTextActive]}
            >
              Todos os grupos
            </Text>
          </Pressable>
          {groups.map((group) => {
            const active = groupTitle === group.name;
            return (
              <Pressable
                key={`${group.category}:${group.name}`}
                testID={`group-chip-${group.name}`}
                onPress={() => setGroupTitle(group.name)}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {group.name} ({group.count})
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {favError !== null && (
        <Text testID="favorite-error" style={styles.errorText}>
          {favError}
        </Text>
      )}

      {pages.error !== null && (
        <View testID="catalog-error" style={styles.errorBox}>
          <Text style={styles.errorText}>Falha ao carregar o catálogo: {pages.error}</Text>
          <Pressable
            testID="catalog-retry"
            onPress={pages.reload}
            accessibilityRole="button"
            style={styles.retryBtn}
          >
            <Text style={styles.retryText}>Tentar novamente</Text>
          </Pressable>
        </View>
      )}

      {pages.loading && pages.items.length > 0 && (
        <Text testID="catalog-refreshing" style={styles.refreshing}>
          Atualizando catálogo…
        </Text>
      )}

      <FlatList
        testID="catalog-list"
        style={styles.list}
        contentContainerStyle={styles.listContent}
        data={pages.items}
        keyExtractor={(item) => item.id}
        renderItem={renderRow}
        onEndReached={pages.loadMore}
        onEndReachedThreshold={0.4}
        initialNumToRender={15}
        maxToRenderPerBatch={15}
        windowSize={11}
        removeClippedSubviews
        ListEmptyComponent={
          pages.loading ? (
            <Text testID="catalog-loading" style={styles.loading}>
              Carregando catálogo…
            </Text>
          ) : pages.error !== null ? undefined : (
            <View testID="catalog-empty" style={styles.empty}>
              <Text style={styles.emptyTitle}>Nenhum item encontrado.</Text>
              <Text style={styles.emptyBody}>
                Ajuste a busca ou os filtros para ver canais, filmes e séries do gateway.
              </Text>
            </View>
          )
        }
        ListFooterComponent={
          pages.loadingMore ? (
            <Text testID="catalog-loading-more" style={styles.footer}>
              Carregando mais…
            </Text>
          ) : undefined
        }
      />
    </View>
  );
}