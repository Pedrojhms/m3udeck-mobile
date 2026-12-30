import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View } from 'react-native';
import { CLIENT_ENDPOINTS } from './src/contract/endpoints';

export default function App() {
  return (
    <View style={styles.container}>
      <Text style={styles.title}>M3UDeck Mobile</Text>
      <Text style={styles.subtitle}>
        Bootstrap — contrato OpenAPI v1 congelado em docs/openapi/v1.yaml
      </Text>
      <Text style={styles.meta}>{CLIENT_ENDPOINTS.length} endpoints na superfície do cliente</Text>
      <StatusBar style="auto" />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  title: {
    fontSize: 28,
    fontWeight: '700',
  },
  subtitle: {
    marginTop: 8,
    fontSize: 14,
    textAlign: 'center',
    color: '#555',
  },
  meta: {
    marginTop: 16,
    fontSize: 12,
    color: '#888',
  },
});
