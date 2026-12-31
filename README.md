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
npm run android:dev  # build de dev + instala em device/emulador (expo run:android) — não rodar no Windows local (ver "Build do APK")
npm run typecheck    # tsc --noEmit
npm run lint         # eslint .
npm test             # jest (jest-expo)
npm run check:contract  # valida o snapshot OpenAPI contra src/contract/endpoints.json
npm run pair:smoke   # smoke de pareamento contra um gateway real (ver abaixo)
npm run android:prepare # regenera android/ via prebuild + reaplica limites de RAM do gradle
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

## Guia de pareamento (passo a passo)

### No Desktop (M3UDeck)

1. Abra **Configurações → Gateway** e ligue o toggle
   **“Compartilhar biblioteca na rede local”** (desligado por padrão).
2. O gateway sobe em `0.0.0.0:8787` (porta editável no formulário “Porta”).
   A seção mostra o **QR de pareamento**, a **URL LAN**
   (ex. `http://192.168.0.10:8787`) e o **token** mascarado com botões
   **Copiar** e **Gerar novo token**.
3. O QR carrega apenas a URL (`http://host:porta`) — o token vive só no
   header Bearer (ADR-004) e é copiado à parte.

### No celular (M3UDeck Mobile)

1. Instale o APK (ver “Build do APK” abaixo) e abra o app.
2. Na tela de conexão, há dois caminhos:
   - **Manual:** cole a URL do Desktop (ou digite `host:porta`, ex.
     `192.168.0.10:8787`) no campo de endereço e cole o token de 64 hex
     no segundo campo.
   - **QR:** escaneie/cole a URI `m3udeck://host:porta?token=<64 hex>` —
     nesse formato o token vai na própria URI e o campo de token é
     dispensado.
3. O handshake roda em duas etapas (`GET /health` público → `GET /info`
   com Bearer): falha de rede e token inválido são reportados como causas
   diferentes. Credenciais ficam em `expo-secure-store`; a reconexão é
   automática com backoff (1s ×2, teto 30s). `invalid_token` é falha
   terminal — repare; `unreachable`/`server_error` retentam sozinhos.

### Firewall do Windows (Desktop)

O gateway escuta em todas as interfaces (`0.0.0.0`), então o Windows
Firewall precisa liberar a porta de entrada na rede **particular**:

```powershell
# regra por porta (profile particular; ajuste a porta se mudou)
netsh advfirewall firewall add rule name="M3UDeck Gateway 8787" dir=in action=allow protocol=TCP localport=8787 profile=private
```

No primeiro bind o Windows pode exibir o prompt de acesso do processo
(node.exe em dev, M3UDeck.exe no build empacotado) — marque **Redes
particulares**. Se a rede estiver como **pública**, o profile `private`
da regra não casa: mude a rede para particular ou repita a regra com
`profile=any`.

## Troubleshooting de rede

| Sintoma | Causa provável | Correção |
| --- | --- | --- |
| `unreachable` / timeout no pareamento | Celular e Desktop em redes diferentes, ou firewall barrando entrada | Mesmo Wi-Fi/LAN; regra do firewall acima; desative isolamento de AP (AP isolation) do roteador |
| URL LAN errada no Desktop (IP de virtual) | Interface Hyper-V/WSL/VMware escolhida | O Desktop prefere IPv4 privado físico; em caso de dúvida pareie manualmente com o IP certo (`ipconfig`) |
| “IP local não resolvido” no Desktop | Sem interface LAN de rede (só VPN/loopback) | Conecte a rede local; o QR aparece quando o IP for resolvido |
| `invalid_token` | Token rotacionado no Desktop | Copie o token atual (botão Copiar) e repare — falha terminal, não retenta |
| `server_error` | 5xx do gateway | O app retenta com backoff; verifique o log do Desktop |
| Navegador do celular não abre `http://IP:8787/api/v1/health` | Rede bloqueada ou gateway desligado | Toggle do gateway ligado; firewall; teste o health antes de parear |
| App instala mas não fala com o gateway | Cleartext bloqueado | O app já libera HTTP na LAN via `network_security_config.xml` — sem ação |

Teste rápido de rede (no celular, navegador): `http://IP:8787/api/v1/health`
deve responder JSON público antes de qualquer pareamento.

## Build do APK

O APK de release é construído **no GitHub Actions**, não na máquina local: o
workflow [`.github/workflows/android-apk.yml`](.github/workflows/android-apk.yml)
roda em `ubuntu-latest` a cada push na `main`, em tags `v*` e via
`workflow_dispatch`, e produz `M3UDeck-Mobile-<versão>.apk` +
`SHA256SUMS.txt`.

**Regra operacional (vale para todos os agentes no repo):** nunca rodar
`gradlew` / `expo run:android` localmente no Windows — o gradle/NDK esmaga a
máquina quando o LLM local está ativo (detalhes em [`.hermes.md`](.hermes.md)).
Os gates locais no Windows são apenas `npm run typecheck`, `npm run lint`,
`npm test` e `npm run check:contract`.

### Baixar o APK

- **Pushes na `main`:** artefato `M3UDeck-Mobile-apk` na aba **Actions** do
  run do workflow.
- **Tags `v*`:** a GitHub Release em rascunho recebe o `.apk` e o
  `SHA256SUMS.txt`. Para baixar:

  ```bash
  gh release download v0.1.0 --repo Pedrojhms/m3udeck-mobile
  ```

  ou pela aba **Releases** do repo (o rascunho é publicado manualmente).

### Detalhes do build (CI)

- `android/` é gitignored — o workflow regenera com `npm run android:prepare`
  (prebuild + limites de RAM do gradle + patch do worklets, expo/expo#54332).
- Assinado com o **debug keystore** do Expo (`signingConfigs.debug`, mantido
  pelo `build.gradle` gerado pelo prebuild) — é um release de desenvolvimento
  do MVP v0.1.0: instala em qualquer aparelho sem loja. Para produção, gere
  keystore próprio e ajuste `signingConfigs` em `android/app/build.gradle`.
- R8 minify ligado; APK fat com as 4 ABIs (`armeabi-v7a`, `arm64-v8a`,
  `x86`, `x86_64`). `minSdkVersion 24` (Android 7.0+).
- `android.cmakeVersion=3.31.6` no `gradle.properties` (ninja 1.12.1 — o CMake
  padrão do SDK, 3.22.1, falha com caminhos profundos); o workflow instala
  esse CMake via `sdkmanager` quando não vem pré-instalado no runner.
- No Windows local, caminhos longos também precisavam de
  `LongPathsEnabled=1` no registro para builds nativos — irrelevante no CI
  (ubuntu sem limite de caminho), mas vale se um dia buildar localmente.

## Notas de versão do MVP

O release notes do MVP (v0.1.0, Marco 7) vive em
[`docs/RELEASE-NOTES.md`](docs/RELEASE-NOTES.md).