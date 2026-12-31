/**
 * Estilos compartilhados das telas do shell (M7-04).
 */
import { StyleSheet } from 'react-native';
import { theme } from '../theme';

export const screenStyles = StyleSheet.create({
  screen: {
    backgroundColor: theme.colors.bg,
    flex: 1,
  },
  content: {
    gap: theme.spacing.lg,
    padding: theme.spacing.xl,
  },
  title: {
    color: theme.colors.text,
    fontSize: 26,
    fontWeight: '700',
  },
  body: {
    color: theme.colors.muted,
    fontSize: 15,
    lineHeight: 22,
  },
  card: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    gap: theme.spacing.sm,
    padding: theme.spacing.lg,
  },
  cardTitle: {
    color: theme.colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  rowLabel: {
    color: theme.colors.muted,
    fontSize: 14,
  },
  rowValue: {
    color: theme.colors.text,
    flexShrink: 1,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'right',
  },
  dangerBtn: {
    alignItems: 'center',
    backgroundColor: theme.colors.dangerBg,
    borderColor: theme.colors.danger,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    justifyContent: 'center',
    paddingVertical: theme.spacing.md,
  },
  dangerBtnText: {
    color: theme.colors.danger,
    fontSize: 15,
    fontWeight: '700',
  },
  // --- listas de domínio (M7-07) ------------------------------------------
  list: {
    gap: theme.spacing.md,
  },
  itemRow: {
    alignItems: 'center',
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.lg,
    borderWidth: 1,
    flexDirection: 'row',
    gap: theme.spacing.md,
    justifyContent: 'space-between',
    padding: theme.spacing.lg,
  },
  itemText: {
    flex: 1,
    gap: theme.spacing.xs,
  },
  itemTitle: {
    color: theme.colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  itemMeta: {
    color: theme.colors.muted,
    fontSize: 13,
  },
  iconBtn: {
    padding: theme.spacing.sm,
  },
  empty: {
    color: theme.colors.muted,
    fontSize: 15,
    lineHeight: 22,
    paddingVertical: theme.spacing.lg,
  },
  errorText: {
    color: theme.colors.danger,
    fontSize: 14,
    lineHeight: 20,
  },
  successText: {
    color: theme.colors.success,
    fontSize: 14,
    lineHeight: 20,
  },
  primaryBtn: {
    alignItems: 'center',
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.md,
    justifyContent: 'center',
    paddingVertical: theme.spacing.md,
  },
  primaryBtnText: {
    color: theme.colors.primaryText,
    fontSize: 15,
    fontWeight: '700',
  },
  primaryBtnDisabled: {
    backgroundColor: theme.colors.border,
  },
  primaryBtnDisabledText: {
    color: theme.colors.muted,
  },
  progressTrack: {
    backgroundColor: theme.colors.border,
    borderRadius: theme.radius.sm,
    height: 6,
    overflow: 'hidden',
  },
  progressFill: {
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.sm,
    height: 6,
  },
});