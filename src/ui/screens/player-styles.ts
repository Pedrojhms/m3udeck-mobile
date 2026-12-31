/**
 * Estilos da tela do player (M7-08): vídeo em tela preta, barras
 * sobrepostas semitransparentes e banner de erro diagnosticável.
 */
import { StyleSheet } from 'react-native';
import { theme } from '../theme';

export const playerStyles = StyleSheet.create({
  screen: {
    backgroundColor: '#000000',
    flex: 1,
  },
  video: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
  },
  center: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    padding: theme.spacing.xl,
  },
  loading: {
    color: '#e5e7eb',
    fontSize: 15,
  },
  topBar: {
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    flexDirection: 'row',
    gap: theme.spacing.md,
    left: 0,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.md,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  backBtn: {
    paddingVertical: theme.spacing.xs,
    paddingRight: theme.spacing.sm,
  },
  backText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  title: {
    color: '#ffffff',
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
  },
  liveBadge: {
    backgroundColor: theme.colors.danger,
    borderRadius: theme.radius.sm,
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '800',
    overflow: 'hidden',
    paddingHorizontal: theme.spacing.sm,
    paddingVertical: 2,
  },
  bottomBar: {
    alignItems: 'center',
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    bottom: 0,
    flexDirection: 'row',
    gap: theme.spacing.md,
    left: 0,
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.md,
    position: 'absolute',
    right: 0,
  },
  controlBtn: {
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    borderRadius: theme.radius.md,
    justifyContent: 'center',
    paddingHorizontal: theme.spacing.lg,
    paddingVertical: theme.spacing.sm,
  },
  controlText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  time: {
    color: '#e5e7eb',
    flex: 1,
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  errorCard: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    gap: theme.spacing.sm,
    left: theme.spacing.xl,
    padding: theme.spacing.lg,
    position: 'absolute',
    right: theme.spacing.xl,
    top: '30%',
  },
  errorTitle: {
    color: theme.colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  errorBody: {
    color: theme.colors.muted,
    fontSize: 14,
    lineHeight: 20,
  },
  errorDetail: {
    color: theme.colors.muted,
    fontSize: 12,
    lineHeight: 17,
  },
  retryBtn: {
    alignItems: 'center',
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.md,
    justifyContent: 'center',
    marginTop: theme.spacing.sm,
    paddingVertical: theme.spacing.md,
  },
  retryText: {
    color: theme.colors.primaryText,
    fontSize: 15,
    fontWeight: '700',
  },
});