/**
 * Testes de sync manual: dispara POST /sources/:id/sync, acompanha o
 * job com polling injetado, emite progresso exibível, rejeita em
 * `error` e em timeout, e invalida o cache ao concluir.
 */
import { ApiError } from '../src/api';
import { SyncService, StateCache, type SyncProgress } from '../src/state';
import { FakeClient } from './state-fake-client';

const sleepNoop = async (): Promise<void> => {};

describe('SyncService', () => {
  it('dispara sync e acompanha o job até done emitindo progresso exibível', async () => {
    const client = new FakeClient({
      sync: (sourceId) => ({ id: 'job-1', sourceId, state: 'queued' }),
      jobs: [
        { id: 'job-1', sourceId: 'src-1', state: 'running', progress: 0.4 },
        { id: 'job-1', sourceId: 'src-1', state: 'running', progress: 0.9 },
        { id: 'job-1', sourceId: 'src-1', state: 'done', itemCount: 120 },
      ],
    });
    const cache = new StateCache();
    cache.set('catalog:x', 1);
    const sync = new SyncService(client, cache);
    const progresses: SyncProgress[] = [];
    const final = await sync.start('src-1', {
      sleep: sleepNoop,
      onProgress: (progress) => progresses.push(progress),
    });
    expect(client.syncSourceCalls).toEqual(['src-1']);
    expect(final.state).toBe('done');
    expect(final.itemCount).toBe(120);
    expect(progresses.map((progress) => [progress.state, progress.progress])).toEqual([
      ['queued', null],
      ['running', 0.4],
      ['running', 0.9],
      ['done', null],
    ]);
    expect(cache.size).toBe(0); // sync concluído invalida tudo
    expect(sync.progress('job-1')?.state).toBe('done');
  });

  it('job em error rejeita com ApiError e a mensagem do job', async () => {
    const client = new FakeClient({
      sync: () => ({ id: 'job-2', state: 'queued' }),
      jobs: [{ id: 'job-2', state: 'error', error: 'playlist inalcançável' }],
    });
    const sync = new SyncService(client, new StateCache());
    await expect(sync.start('src-1', { sleep: sleepNoop })).rejects.toMatchObject({
      name: 'ApiError',
      code: 'internal',
      message: 'playlist inalcançável',
    });
    expect(sync.progress('job-2')?.error).toBe('playlist inalcançável');
  });

  it('excede o prazo e rejeita com timeout', async () => {
    let current = 0;
    const client = new FakeClient({
      sync: () => ({ id: 'job-3', state: 'running', progress: 0.1 }),
      jobs: [{ id: 'job-3', state: 'running', progress: 0.2 }],
    });
    const sync = new SyncService(client, new StateCache());
    await expect(
      sync.start('src-1', {
        timeoutMs: 5000,
        pollIntervalMs: 1000,
        now: () => current,
        sleep: async (ms) => {
          current += ms;
        },
      }),
    ).rejects.toMatchObject({
      name: 'ApiError',
      message: expect.stringContaining('excedeu 5000ms'),
    });
    expect(ApiError).toBeDefined();
  });

  it('track acompanha um job já disparado sem chamar syncSource', async () => {
    const client = new FakeClient({ jobs: [{ id: 'job-4', state: 'done', itemCount: 3 }] });
    const sync = new SyncService(client, new StateCache());
    const final = await sync.track({ id: 'job-4', state: 'running', progress: 0.5 }, { sleep: sleepNoop });
    expect(client.syncSourceCalls).toHaveLength(0);
    expect(final.state).toBe('done');
  });
});