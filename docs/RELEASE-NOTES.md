# M3UDeck Mobile v0.1.0 — MVP (Marco 7)

Release de desenvolvimento, assinado com o debug keystore. Instala em
Android 9+ (`minSdkVersion 24`, APK fat com as 4 ABIs). Contrato: snapshot
congelado do OpenAPI v1 (`docs/openapi/v1.yaml`, ADR-004 na origem).

## O que o MVP faz

- **Pareamento LAN** — entrada manual (`host:porta` + token de 64 hex) ou
  URI `m3udeck://host:porta?token=<64 hex>`; handshake em duas etapas
  (`GET /health` → `GET /info` Bearer) que separa bloqueio de rede de token
  inválido; credenciais em `expo-secure-store`; reconexão automática com
  backoff exponencial (1s ×2, teto 30s, jitter 50–100%).
- **Catálogo** — lista paginada de `GET /catalog`, filtro por grupo, busca
  FTS5 e favoritos com atualização otimista.
- **Favoritos** — lista real dos itens favoritados, desmarcar otimista com
  rollback em erro.
- **Recentes** — “continuar assistindo” com data e posição de retomada
  (`Retomar em MM:SS` quando há posição gravada).
- **Player** — VOD e ao vivo via `GET /stream/:id` com headers do contrato
  (User-Agent/Referer quando expostos); retomada de posição (resume da rota
  tem precedência sobre o histórico local); gravação de posição em
  pausa/fim/desmonte (`PUT /history/:id`); tela cheia com lock de
  orientação; erros diagnosticáveis em PT-BR (codec × rede × desconhecido)
  com retry.
- **Sincronização manual** — na Configurações, lista as fontes
  (`GET /sources`), dispara sync (`POST /sources/:id/sync`) com polling e
  barra de progresso por estado do job (fila, % + itens, concluído, erro
  com retry).
- **Configurações** — versão do gateway, porta, endereço pareado, token
  mascarado e capacidades.

## Limitações conhecidas (MVP)

- Contrato v1 não expõe `GET /history` — recentes via
  `GET /catalog?recentOnly=true` e retomada via histórico em memória +
  `resumeSec` da rota.
- Android é a plataforma validada; o código do player é compartilhado com
  iOS (erros `NSURLError*` já classificados como rede), mas iOS ainda não
  tem build neste marco.
- Assinatura de debug: suficiente para instalar em qualquer aparelho, sem
  loja nem update automático. Para produção, keystore próprio.
- Stream mode v1 é apenas `direct` (sem proxy/transcode no gateway).

## Instalação

1. Gere ou copie o APK: `cd android && ./gradlew assembleRelease
   --no-daemon` (saída em `android/app/build/outputs/apk/release/`).
2. Transfira ao aparelho e instale (permitir origens desconhecidas, se
   necessário).
3. Pareie com o Desktop seguindo o guia do `README.md` (toggle do gateway,
   porta 8787, firewall na rede particular).

## Gates de release

`npm run typecheck`, `npm run lint`, `npm test`, `npm run check:contract`
e `./gradlew assembleRelease` verdes no commit do release.