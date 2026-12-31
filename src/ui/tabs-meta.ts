/**
 * Metadados das abas do shell (M7-04): nomes de rota, títulos PT-BR e ícones
 * Ionicons. A rota vive em src/app/(tabs)/; este módulo existe para que a
 * configuração das abas seja testável sem contexto de router.
 */
export interface TabMeta {
  /** Nome da rota em src/app/(tabs)/. */
  name: string;
  /** Título PT-BR exibido na barra de abas. */
  title: string;
  /** Nome do ícone Ionicons (outline quando disponível). */
  icon: string;
}

export const TABS: readonly TabMeta[] = [
  { name: 'index', title: 'Catálogo', icon: 'grid-outline' },
  { name: 'favorites', title: 'Favoritos', icon: 'heart-outline' },
  { name: 'recent', title: 'Recentes', icon: 'time-outline' },
  { name: 'settings', title: 'Configurações', icon: 'settings-outline' },
] as const;