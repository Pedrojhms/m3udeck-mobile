/**
 * Tela Recentes (placeholder do shell M7-04): o histórico "continuar
 * assistindo" chega no M7-07, sobre DomainState.history do contexto pareado.
 */
import { Text, View } from 'react-native';
import { screenStyles } from './screen-styles';

export function RecentScreen() {
  return (
    <View style={screenStyles.screen} accessibilityLabel="Recentes">
      <View style={screenStyles.content}>
        <Text style={screenStyles.title} accessibilityRole="header">
          Recentes
        </Text>
        <Text style={screenStyles.body}>
          O histórico de reprodução — continuar de onde parou — chega no M7-07.
        </Text>
      </View>
    </View>
  );
}