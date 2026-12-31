/**
 * Tela Favoritos (placeholder do shell M7-04): a lista de favoritos chega
 * no M7-07, sobre DomainState.favorites do contexto pareado.
 */
import { Text, View } from 'react-native';
import { screenStyles } from './screen-styles';

export function FavoritesScreen() {
  return (
    <View style={screenStyles.screen} accessibilityLabel="Favoritos">
      <View style={screenStyles.content}>
        <Text style={screenStyles.title} accessibilityRole="header">
          Favoritos
        </Text>
        <Text style={screenStyles.body}>
          Os itens marcados como favoritos do gateway aparecem aqui — a tela chega no M7-07.
        </Text>
      </View>
    </View>
  );
}