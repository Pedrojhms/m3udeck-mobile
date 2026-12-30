/**
 * Testes de favoritos: idempotência do POST /catalog/:id/favorite,
 * conjunto local, toggle, cache da listagem e invalidação cruzada das
 * páginas de catálogo.
 */
import { FavoritesService, StateCache } from '../src/state';
import { FakeClient, mediaItem } from './state-fake-client';

describe('FavoritesService', () => {
  it('set chama POST com o body do contrato e marca o item como favorito', async () => {
    const client = new FakeClient();
    const favorites = new FavoritesService(client, new StateCache());
    const item = await favorites.set('canal 1', true);
    expect(client.setFavoriteCalls).toEqual([{ id: 'canal 1', body: { favorite: true } }]);
    expect(item.isFavorite).toBe(true);
    expect(favorites.isFavorite('canal 1')).toBe(true);
  });

  it('é idempotente: definir o mesmo valor duas vezes mantém o estado', async () => {
    const favoritesSet = new Set<string>();
    const client = new FakeClient({
      favorite: (id, body) => {
        if (body.favorite) favoritesSet.add(id);
        else favoritesSet.delete(id);
        return mediaItem({ id, isFavorite: body.favorite });
      },
    });
    const favorites = new FavoritesService(client, new StateCache());
    await favorites.set('a', true);
    await favorites.set('a', true);
    expect(client.setFavoriteCalls).toHaveLength(2);
    expect(favorites.isFavorite('a')).toBe(true);
    expect(favoritesSet.has('a')).toBe(true);
  });

  it('toggle inverte o favorito conhecido (desconhecido → true)', async () => {
    const client = new FakeClient();
    const favorites = new FavoritesService(client, new StateCache());
    await favorites.toggle('a');
    expect(favorites.isFavorite('a')).toBe(true);
    await favorites.toggle('a');
    expect(favorites.isFavorite('a')).toBe(false);
    expect(client.setFavoriteCalls.map((call) => call.body.favorite)).toEqual([true, false]);
  });

  it('lista só favoritos com cache e invalida páginas de catálogo após mudança', async () => {
    const favoritesSet = new Set<string>(['a']);
    const client = new FakeClient({
      favorite: (id, body) => {
        if (body.favorite) favoritesSet.add(id);
        else favoritesSet.delete(id);
        return mediaItem({ id, isFavorite: body.favorite });
      },
      catalog: (query) => {
        const items = query.favoritesOnly
          ? [...favoritesSet].map((id) => mediaItem({ id, isFavorite: true }))
          : [];
        return { items, total: items.length, offset: 0, limit: 50 };
      },
    });
    const cache = new StateCache();
    // página de catálogo "suja" em cache — favorite.set deve invalidá-la
    cache.set('catalog:page', { items: [], total: 0, offset: 0, limit: 50 });
    const favorites = new FavoritesService(client, cache);

    const first = await favorites.list();
    expect(client.listCatalogCalls[0]).toMatchObject({ favoritesOnly: true });
    expect(first.items.map((item) => item.id)).toEqual(['a']);

    const second = await favorites.list();
    expect(client.listCatalogCalls).toHaveLength(1); // cache hit
    expect(second).toBe(first);

    await favorites.set('a', false);
    expect(cache.get('catalog:page')).toBeUndefined(); // invalidada
    const third = await favorites.list();
    expect(client.listCatalogCalls).toHaveLength(2); // refetch após invalidação
    expect(third.items).toHaveLength(0);
  });
});