/**
 * Tela Configurações (M7-04/M7-07): mostra o gateway pareado (versão,
 * porta, endereço, token mascarado, capacidades do /info), a seção de
 * sync manual com progresso do job e o despareamento com confirmação.
 * Consome o PairedContext do shell.
 */
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { maskToken } from '../../pairing';
import { usePaired } from '../paired-context';
import { screenStyles } from './screen-styles';
import { SyncSection } from './SyncSection';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={screenStyles.row}>
      <Text style={screenStyles.rowLabel}>{label}</Text>
      <Text style={screenStyles.rowValue} numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}

export function SettingsScreen() {
  const { info, credentials, unpair } = usePaired();

  const confirmUnpair = () => {
    Alert.alert(
      'Desparear gateway',
      'O app voltará para a tela de conexão e as credenciais serão removidas deste aparelho.',
      [
        { text: 'Cancelar', style: 'cancel' },
        { text: 'Desparear', style: 'destructive', onPress: unpair },
      ],
    );
  };

  const capabilities = [
    info.capabilities.sync ? 'sincronização' : null,
    info.capabilities.favorite ? 'favoritos' : null,
    info.capabilities.history ? 'histórico' : null,
    info.capabilities.stream ? 'streaming' : null,
  ]
    .filter((item): item is string => item !== null)
    .join(', ');

  return (
    <ScrollView style={screenStyles.screen} contentContainerStyle={screenStyles.content}>
      <Text style={screenStyles.title} accessibilityRole="header">
        Configurações
      </Text>

      <View style={screenStyles.card} accessibilityLabel="Gateway pareado">
        <Text style={screenStyles.cardTitle}>Gateway pareado</Text>
        <Row label="Versão" value={info.version} />
        <Row label="Porta" value={String(info.gateway.port)} />
        <Row label="Endereço" value={credentials.baseUrl} />
        <Row label="Token" value={maskToken(credentials.token)} />
        <Row label="Capacidades" value={capabilities || 'nenhuma'} />
      </View>

      <SyncSection />

      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Desparear gateway"
        testID="unpair-button"
        onPress={confirmUnpair}
        style={({ pressed }) => [screenStyles.dangerBtn, pressed ? styles.pressed : null]}
      >
        <Text style={screenStyles.dangerBtnText}>Desparear</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  pressed: {
    opacity: 0.7,
  },
});