/**
 * Tela de conexão (M7-04): endereço IP:porta + token, validação instantânea
 * por campo, botão Colar (QR m3udeck://, endereço ou token), botão Parear e
 * banners de estado que distinguem a causa do erro — rede (unreachable),
 * token (invalid_token) ou servidor (server_error) — durante o handshake
 * /health → /info.
 *
 * Componente controlado: quem possua a PairingSession (o gate) injeta o
 * estado e recebe as ações. `readClipboard` é injetável para testes; o
 * default lê o clipboard via expo-clipboard.
 */
import * as Clipboard from 'expo-clipboard';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  PairingInputError,
  isValidToken,
  maskToken,
  parseHostPort,
  parsePairingInput,
  parseQrPayload,
  type PairingState,
} from '../pairing';
import { pairingStateMessage, type Tone } from './messages';
import { theme } from './theme';

export interface ConnectionScreenProps {
  /** Estado vivo da sessão de pareamento (idle = formulário livre). */
  state: PairingState;
  /** Aviso do gate (ex.: token salvo rejeitado pelo restore). */
  notice?: string | null;
  /** host:porta pré-preenchido (restore ou retentativa). */
  initialHost?: string | null;
  /** Token pré-preenchido (raro; o QR preenche via Colar). */
  initialToken?: string | null;
  /** Dispara o pareamento com a entrada válida do formulário. */
  onPair: (hostPort: string, token: string) => void;
  /** Cancela a sessão em voo (aparece durante pairing/retrying). */
  onCancel?: () => void;
  /** Leitor do clipboard para o botão Colar (default: expo-clipboard). */
  readClipboard?: () => Promise<string>;
}

const TONE_COLORS: Record<Tone, { bg: string; fg: string }> = {
  info: { bg: theme.colors.infoBg, fg: theme.colors.info },
  warning: { bg: theme.colors.warningBg, fg: theme.colors.warning },
  danger: { bg: theme.colors.dangerBg, fg: theme.colors.danger },
  success: { bg: theme.colors.successBg, fg: theme.colors.success },
};

function Banner({
  tone,
  title,
  text,
  testID,
}: {
  tone: Tone;
  title?: string;
  text: string;
  testID?: string;
}) {
  const colors = TONE_COLORS[tone];
  return (
    <View
      testID={testID}
      style={[styles.banner, { backgroundColor: colors.bg, borderColor: colors.fg }]}
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
    >
      {title ? <Text style={[styles.bannerTitle, { color: colors.fg }]}>{title}</Text> : null}
      <Text style={[styles.bannerText, { color: colors.fg }]}>{text}</Text>
    </View>
  );
}

export function ConnectionScreen({
  state,
  notice = null,
  initialHost = '',
  initialToken = '',
  onPair,
  onCancel,
  readClipboard,
}: ConnectionScreenProps) {
  const [hostText, setHostText] = useState(initialHost ?? '');
  const [tokenText, setTokenText] = useState(initialToken ?? '');
  const [attempted, setAttempted] = useState(false);
  const [pasteMsg, setPasteMsg] = useState<string | null>(null);

  const host = hostText.trim();
  const token = tokenText.trim().toLowerCase();

  // Validação instantânea: erro aparece assim que o campo tem conteúdo
  // inválido, sem esperar o submit.
  const hostError = useMemo(() => {
    if (!host) return null;
    try {
      parseHostPort(host);
      return null;
    } catch (error) {
      return error instanceof PairingInputError ? error.message : 'endereço inválido';
    }
  }, [host]);

  const tokenError =
    token && !isValidToken(token)
      ? `token deve ter 64 caracteres hexadecimais [0-9a-f] (${token.length}/64)`
      : null;

  const parsed = useMemo(() => {
    try {
      return parsePairingInput(host, token);
    } catch {
      return null;
    }
  }, [host, token]);

  const busy = state.kind === 'pairing' || state.kind === 'retrying';
  const canPair = parsed !== null && !busy;

  const submit = () => {
    setAttempted(true);
    if (!parsed) return;
    setPasteMsg(null);
    onPair(host, token);
  };

  const paste = async () => {
    const read = readClipboard ?? (() => Clipboard.getStringAsync());
    let text = '';
    try {
      text = (await read()).trim();
    } catch {
      text = '';
    }
    if (!text) {
      setPasteMsg(
        'O clipboard está vazio — copie um QR m3udeck://, um endereço host:porta ou o token de 64 caracteres.',
      );
      return;
    }
    if (/^m3udeck:\/\//i.test(text)) {
      try {
        const qr = parseQrPayload(text);
        setHostText(`${qr.host}:${qr.port}`);
        setTokenText(qr.token);
        setPasteMsg(`QR colado — endereço e token preenchidos (token ${maskToken(qr.token)}).`);
        return;
      } catch (error) {
        setPasteMsg(
          error instanceof PairingInputError ? error.message : 'QR inválido.',
        );
        return;
      }
    }
    if (isValidToken(text)) {
      setTokenText(text.toLowerCase());
      setPasteMsg('Token colado.');
      return;
    }
    try {
      const addr = parseHostPort(text);
      setHostText(`${addr.host}:${addr.port}`);
      setPasteMsg('Endereço colado.');
      return;
    } catch {
      // Nada reconhecido — mensagem orientativa abaixo.
    }
    setPasteMsg(
      'Nada reconhecido no clipboard — cole um QR m3udeck://, um endereço host:porta ou um token de 64 caracteres hexadecimais.',
    );
  };

  const status = pairingStateMessage(state);
  const showHostError = hostError !== null && (host !== '' || attempted);
  const showTokenError = tokenError !== null && (token !== '' || attempted);
  const missingHost = attempted && !host;
  const missingToken = attempted && !token;

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      accessibilityLabel="Tela de conexão com o gateway"
    >
      <Text style={styles.title} accessibilityRole="header">
        Pareamento
      </Text>
      <Text style={styles.subtitle}>
        Conecte este aparelho ao gateway da sua rede local.
      </Text>

      <View style={styles.field}>
        <Text style={styles.label}>Endereço do gateway (IP e porta)</Text>
        <TextInput
          value={hostText}
          onChangeText={(next) => {
            setHostText(next);
            setPasteMsg(null);
          }}
          placeholder="192.168.0.10:8787"
          placeholderTextColor={theme.colors.muted}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          accessibilityLabel="Endereço do gateway, IP e porta"
          testID="host-input"
          style={[styles.input, showHostError ? styles.inputError : null]}
        />
        {showHostError ? (
          <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="assertive">
            {hostError}
          </Text>
        ) : null}
        {missingHost ? (
          <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="assertive">
            informe o endereço do gateway
          </Text>
        ) : null}
      </View>

      <View style={styles.field}>
        <Text style={styles.label}>Token do gateway (64 caracteres)</Text>
        <TextInput
          value={tokenText}
          onChangeText={(next) => {
            setTokenText(next);
            setPasteMsg(null);
          }}
          placeholder="digite ou cole o token de 64 caracteres"
          placeholderTextColor={theme.colors.muted}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Token do gateway, 64 caracteres hexadecimais"
          testID="token-input"
          style={[styles.input, showTokenError ? styles.inputError : null]}
        />
        {showTokenError ? (
          <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="assertive">
            {tokenError}
          </Text>
        ) : null}
        {missingToken ? (
          <Text style={styles.error} accessibilityRole="alert" accessibilityLiveRegion="assertive">
            informe o token do gateway
          </Text>
        ) : null}
      </View>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Colar do clipboard"
        testID="paste-button"
        onPress={() => void paste()}
        style={({ pressed }) => [styles.secondaryBtn, pressed ? styles.pressed : null]}
      >
        <Text style={styles.secondaryBtnText}>Colar</Text>
      </Pressable>

      {pasteMsg ? (
        <Text style={styles.pasteMsg} accessibilityLiveRegion="polite">
          {pasteMsg}
        </Text>
      ) : null}
      {notice ? <Banner tone="info" text={notice} testID="gate-notice" /> : null}
      {status ? (
        <Banner tone={status.tone} title={status.title} text={status.body} testID="pair-status" />
      ) : null}

      <View style={styles.actions}>
        {busy ? (
          <>
            {state.kind === 'pairing' ? (
              <ActivityIndicator
                accessibilityRole="progressbar"
                accessibilityLabel="Conectando ao gateway"
                color={theme.colors.primary}
              />
            ) : null}
            {onCancel ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Cancelar pareamento"
                testID="cancel-button"
                onPress={onCancel}
                style={({ pressed }) => [styles.secondaryBtn, pressed ? styles.pressed : null]}
              >
                <Text style={styles.secondaryBtnText}>Cancelar</Text>
              </Pressable>
            ) : null}
          </>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Parear com o gateway"
            accessibilityState={{ disabled: !canPair }}
            testID="pair-button"
            disabled={!canPair}
            onPress={submit}
            style={({ pressed }) => [
              styles.primaryBtn,
              !canPair || pressed ? styles.primaryBtnDisabled : null,
            ]}
          >
            <Text style={styles.primaryBtnText}>Parear</Text>
          </Pressable>
        )}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: theme.colors.bg,
  },
  content: {
    padding: theme.spacing.xl,
    paddingBottom: theme.spacing.xl * 2,
    gap: theme.spacing.md,
  },
  title: {
    color: theme.colors.text,
    fontSize: 28,
    fontWeight: '700',
  },
  subtitle: {
    color: theme.colors.muted,
    fontSize: 15,
    marginBottom: theme.spacing.sm,
  },
  field: {
    gap: theme.spacing.xs,
  },
  label: {
    color: theme.colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  input: {
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    color: theme.colors.text,
    fontSize: 16,
    paddingHorizontal: theme.spacing.md,
    paddingVertical: theme.spacing.md,
  },
  inputError: {
    borderColor: theme.colors.danger,
  },
  error: {
    color: theme.colors.danger,
    fontSize: 13,
  },
  secondaryBtn: {
    alignItems: 'center',
    backgroundColor: theme.colors.surface,
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    justifyContent: 'center',
    paddingVertical: theme.spacing.md,
  },
  secondaryBtnText: {
    color: theme.colors.text,
    fontSize: 15,
    fontWeight: '600',
  },
  pressed: {
    opacity: 0.7,
  },
  pasteMsg: {
    color: theme.colors.muted,
    fontSize: 13,
  },
  banner: {
    borderColor: theme.colors.border,
    borderRadius: theme.radius.md,
    borderLeftWidth: 4,
    borderStyle: 'solid',
    gap: theme.spacing.xs,
    padding: theme.spacing.md,
  },
  bannerTitle: {
    fontSize: 15,
    fontWeight: '700',
  },
  bannerText: {
    fontSize: 14,
    lineHeight: 20,
  },
  actions: {
    alignItems: 'stretch',
    flexDirection: 'row',
    gap: theme.spacing.md,
    justifyContent: 'center',
    marginTop: theme.spacing.sm,
  },
  primaryBtn: {
    alignItems: 'center',
    backgroundColor: theme.colors.primary,
    borderRadius: theme.radius.md,
    flex: 1,
    justifyContent: 'center',
    paddingVertical: theme.spacing.md + 2,
  },
  primaryBtnDisabled: {
    backgroundColor: theme.colors.border,
  },
  primaryBtnText: {
    color: theme.colors.primaryText,
    fontSize: 16,
    fontWeight: '700',
  },
});