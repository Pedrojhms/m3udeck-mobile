/**
 * Root layout (M7-04): o gate de pareamento decide o que o app mostra.
 * Sem pareamento (ou com restore falho) → tela de conexão; pareado →
 * shell com navegação por abas (Catálogo, Favoritos, Recentes,
 * Configurações) sob o PairedContext.
 */
import { Stack } from 'expo-router';
import { Text, View } from 'react-native';
import { ConnectionScreen } from '../ui/ConnectionScreen';
import { usePairingGate } from '../ui/pairing-gate';
import { PairedContext } from '../ui/paired-context';
import { theme } from '../ui/theme';

export default function RootLayout() {
  const gate = usePairingGate();

  if (gate.phase === 'restoring') {
    return (
      <View style={styles.center} accessibilityLabel="Restaurando pareamento salvo">
        <Text style={styles.text}>Restaurando pareamento…</Text>
      </View>
    );
  }

  if (gate.phase === 'paired' && gate.paired) {
    return (
      <PairedContext.Provider value={gate.paired}>
        <Stack>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen
            name="player"
            options={{ headerShown: false, presentation: 'fullScreenModal' }}
          />
        </Stack>
      </PairedContext.Provider>
    );
  }

  return (
    <ConnectionScreen
      state={gate.state}
      notice={gate.notice}
      initialHost={gate.initialHost}
      onPair={gate.pair}
      onCancel={gate.cancel}
    />
  );
}

const styles = {
  center: {
    alignItems: 'center' as const,
    backgroundColor: theme.colors.bg,
    flex: 1,
    justifyContent: 'center' as const,
  },
  text: {
    color: theme.colors.muted,
    fontSize: 15,
  },
};