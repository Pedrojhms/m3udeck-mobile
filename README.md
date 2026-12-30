# M3UDeck Mobile

App Android (Expo / React Native) do M3UDeck — cliente LAN do Gateway/BFF
(`@m3udeck/gateway`) que roda no Desktop. Parte do ecossistema
[Pedrojhms/m3udeck](https://github.com/Pedrojhms/m3udeck).

## Stack

- Expo SDK 58 (dev client via `expo-dev-client`), React Native 0.88, TypeScript strict.
- Contrato: snapshot congelado de `docs/openapi/v1.yaml` (OpenAPI 3.1) — a
  superfície usada pelo cliente vive em `src/contract/endpoints.json`.
- Rede: LAN-first — `android.usesCleartextTraffic` +
  `network_security_config.xml` (plugin `plugins/withNetworkSecurityConfig.js`)
  permitem HTTP cleartext na rede local, onde o Gateway serve.

## Comandos

```bash
npm start            # Expo dev server
npm run android      # expo start --android
npm run android:dev  # build de dev + instala em device/emulador (expo run:android)
npm run typecheck    # tsc --noEmit
npm run lint         # eslint .
npm test             # jest (jest-expo)
npm run check:contract  # valida o snapshot OpenAPI contra src/contract/endpoints.json
```

## Contrato (check:contract)

`docs/openapi/v1.yaml` é um **snapshot congelado** do contrato da origem
(`iptv-windows-player/docs/openapi/v1.yaml`, ADR-004). Não editar aqui:
atualizar na origem e recongelar. `npm run check:contract` valida a estrutura
do snapshot e cruza cada endpoint de `src/contract/endpoints.json`
(caminho, método, operationId) com o spec.

## Dev build Android

Requer Android SDK + JDK 17+. Com device/emulador conectado:

```bash
npm run android:dev
```

O app usa o dev client (`expo-dev-client`); mudanças JS entram por fast
refresh sem rebuild.