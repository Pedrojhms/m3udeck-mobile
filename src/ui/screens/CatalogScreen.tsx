/**
 * Tela Catálogo (placeholder do shell M7-04): a lista virtualizada de
 * canais/filmes/séries chega no M7-05, que consome o cliente pareado via
 * PairedContext.
 */
import { Text, View } from 'react-native';
import { screenStyles } from './screen-styles';

export function CatalogScreen() {
  return (
    <View style={screenStyles.screen} accessibilityLabel="Catálogo">
      <View style={screenStyles.content}>
        <Text style={screenStyles.title} accessibilityRole="header">
          Catálogo
        </Text>
        <Text style={screenStyles.body}>
          Canais, filmes e séries do gateway aparecem aqui — a lista virtualizada chega no
          M7-05.
        </Text>
      </View>
    </View>
  );
}