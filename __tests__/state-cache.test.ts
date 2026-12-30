/**
 * Testes do cache local leve: TTL com clock injetado, invalidação por
 * prefixo e chaves determinísticas.
 */
import { CATALOG_CACHE_PREFIX, StateCache, cacheKey } from '../src/state';

function fixedClock(start = 0): { now(): number; advance(ms: number): void } {
  let current = start;
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };
}

describe('StateCache', () => {
  it('guarda e recupera valores', () => {
    const cache = new StateCache();
    cache.set('catalog:a', { items: [] });
    expect(cache.get('catalog:a')).toEqual({ items: [] });
    expect(cache.has('catalog:a')).toBe(true);
    expect(cache.get('outra')).toBeUndefined();
  });

  it('expira registros pelo TTL usando o clock injetado', () => {
    const clock = fixedClock();
    const cache = new StateCache({ clock });
    cache.set('k', 1, 1000);
    clock.advance(999);
    expect(cache.get('k')).toBe(1);
    clock.advance(1);
    expect(cache.get('k')).toBeUndefined();
    expect(cache.size).toBe(0);
  });

  it('invalida por prefixo e devolve quantas chaves removeu', () => {
    const cache = new StateCache();
    cache.set('catalog:a', 1);
    cache.set('catalog:b', 2);
    cache.set('other', 3);
    expect(cache.invalidate(CATALOG_CACHE_PREFIX)).toBe(2);
    expect(cache.get('catalog:a')).toBeUndefined();
    expect(cache.get('other')).toBe(3);
  });

  it('clear remove tudo', () => {
    const cache = new StateCache();
    cache.set('a', 1);
    cache.set('b', 2);
    cache.clear();
    expect(cache.size).toBe(0);
  });
});

describe('cacheKey', () => {
  it('é determinística independentemente da ordem das propriedades', () => {
    expect(cacheKey('catalog', { b: 2, a: 1 })).toBe(cacheKey('catalog', { a: 1, b: 2 }));
  });

  it('omite undefined e mantém o prefixo', () => {
    expect(cacheKey('catalog', { a: 1, b: undefined })).toBe('catalog:a=1');
    expect(cacheKey('catalog', {})).toBe('catalog');
  });
});