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
npm run pair:smoke   # smoke de pareamento contra um gateway real (ver abaixo)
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

## Pareamento (M7-03)

Módulo `src/pairing`: entrada manual (`host:porta` + token de 64 hex) ou QR
colado/escaneado no formato `m3udeck://host:porta?token=<64 hex>`; handshake
em duas etapas (`GET /health` público antes de `GET /info` com Bearer) para
diferenciar bloqueio de rede de token inválido; credenciais persistidas em
`expo-secure-store` (o token nunca vai para AsyncStorage nem para logs) e
reconexão automática com backoff exponencial (1s ×2, teto 30s, jitter
50–100%). `invalid_token` é falha terminal; `unreachable`/`server_error`
retentam.

### Smoke contra gateway real (`pair:smoke`)

```bash
# handshake simples (token em arquivo — não deixe o token no histórico do shell)
npm run pair:smoke -- --host 192.168.0.10 --port 8787 --token-file token.txt --expect paired
npm run pair:smoke -- --host 192.168.0.10 --port 9999 --token-file token.txt --expect unreachable

# caminho de aparelho: QR parseado sem o URL do Node, store com validação de
# chaves do expo-secure-store e restart simulado por processo filho (--restore)
npm run pair:smoke -- --host 192.168.0.10 --port 8787 --token-file token.txt --cycle store.json
```

Exits: 0 pareado (ou `--expect` satisfeito), 2 token inválido, 3 inacessível,
4 server_error, 5 restore sem credencial, 1 uso/compilação errados.