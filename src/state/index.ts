/**
 * Camada de estado de domínio (M7-06) — superfície pública.
 * Favoritos, histórico/continuar assistindo e sync manual sobre o
 * SDK HTTP v1 (src/api), com cache local leve e invalidação cruzada.
 */
export * from './cache';
export * from './port';
export * from './favorites';
export * from './history';
export * from './sync';
export * from './domain-state';