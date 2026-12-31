/**
 * Tokens de design do app (M7-04). Tema claro — app.json userInterfaceStyle: "light".
 * Cores com contraste AA sobre o fundo; espaçamentos e raios compartilhados.
 */
export const theme = {
  colors: {
    bg: '#ffffff',
    surface: '#f5f6f8',
    text: '#111827',
    muted: '#6b7280',
    primary: '#2563eb',
    primaryText: '#ffffff',
    border: '#e5e7eb',
    danger: '#b91c1c',
    dangerBg: '#fef2f2',
    warning: '#92400e',
    warningBg: '#fffbeb',
    info: '#1e40af',
    infoBg: '#eff6ff',
    success: '#15803d',
    successBg: '#f0fdf4',
  },
  spacing: { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 },
  radius: { sm: 6, md: 10, lg: 14 },
} as const;

export type Theme = typeof theme;