/**
 * Testes de histórico/continuar assistindo: corpo de PUT /history/:id
 * (lastWatchedAt do relógio injetado + lastPositionSec opcional),
 * posição local para retomar no player, cache de recentes e
 * invalidação das páginas de catálogo.
 */
import { HistoryService, StateCache } from '../src/state';
import { FakeClient, mediaItem } from './state-fake-client';

describe('HistoryService', () => {
  it('record envia lastWatchedAt do relógio injetado e lastPositionSec', async () => {
    const client = new FakeClient();
    const history = new HistoryService(client, new StateCache(), {
      now: () => new Date('2026-12-30T12:00:00.000Z'),
    });
    const response = await history.record('filme 1', 125);
    expect(client.putHistoryCalls).toEqual([
      {
        id: 'filme 1',
        body: { lastWatchedAt: '2026-12-30T12:00:00.000Z', lastPositionSec: 125 },
      },
    ]);
    expect(response.lastPositionSec).toBe(125);
    expect(history.lastPosition('filme 1')).toBe(125);
    expect(history.entry('filme 1')?.lastWatchedAt).toBe('2026-12-30T12:00:00.000Z');
  });

  it('record sem posição omite lastPositionSec (stream ao vivo)', async () => {
    const client = new FakeClient();
    const history = new HistoryService(client, new StateCache(), { now: () => new Date(0) });
    await history.record('live 1');
    expect(client.putHistoryCalls[0].body).toEqual({
      lastWatchedAt: '1970-01-01T00:00:00.000Z',
    });
    expect(history.lastPosition('live 1')).toBeUndefined();
  });

  it('record invalida páginas de catálogo em cache', async () => {
    const cache = new StateCache();
    cache.set('catalog:recent', { items: [], total: 0, offset: 0, limit: 50 });
    const history = new HistoryService(new FakeClient(), cache, { now: () => new Date(0) });
    await history.record('a', 5);
    expect(cache.get('catalog:recent')).toBeUndefined();
  });

  it('listRecent usa recentOnly=true e cacheia a página', async () => {
    const client = new FakeClient({
      catalog: () => ({
        items: [mediaItem({ id: 'a', lastWatchedAt: 'x', lastPositionSec: 9 })],
        total: 1,
        offset: 0,
        limit: 50,
      }),
    });
    const history = new HistoryService(client, new StateCache());
    const first = await history.listRecent({ limit: 10 });
    expect(client.listCatalogCalls[0]).toMatchObject({ recentOnly: true, limit: 10 });
    const second = await history.listRecent({ limit: 10 });
    expect(client.listCatalogCalls).toHaveLength(1); // cache hit
    expect(second).toBe(first);
  });
});