/**
 * Parseamento e validação da entrada de pareamento (M7-03).
 *
 * Formatos aceitos:
 * - Manual: `host:porta` (ou `http://host:porta`) + token de 64 hex em
 *   campo separado — ex. `192.168.0.10:8787` + `ab...64`.
 * - QR colado/escaneado: URI `m3udeck://host:porta?token=<64 hex>` — o QR
 *   carrega host, porta e token juntos (decisão de contrato deste card: o
 *   snapshot OpenAPI não define QR; o gateway emite token hex de 64 chars,
 *   ver packages/gateway src/headless-token.ts).
 *
 * O host é IPv4 ou hostname RFC1123 (sem IPv6 entre colchetes — a LAN do
 * produto é IPv4/hostname). A baseUrl pareada é sempre
 * `http://host:porta/api/v1` (cleartext da LAN, habilitado no app.json).
 */

/** Token do gateway: exatamente 64 hex minúsculos (randomBytes(32)). */
export const TOKEN_PATTERN: RegExp = /^[0-9a-f]{64}$/;

/** Motivos de rejeição da entrada de pareamento. */
export type PairingInputReason =
  | 'invalid_host'
  | 'invalid_port'
  | 'invalid_token'
  | 'invalid_uri';

export class PairingInputError extends Error {
  readonly reason: PairingInputReason;

  constructor(reason: PairingInputReason, message: string) {
    super(message);
    this.name = 'PairingInputError';
    this.reason = reason;
  }
}

const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

const HOSTNAME_LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

function isIPv4(host: string): boolean {
  const match = IPV4_PATTERN.exec(host);
  if (!match) return false;
  return match.slice(1).every((octet) => {
    const value = Number(octet);
    return value <= 255 && String(value) === octet.replace(/^0+(?=\d)/, '');
  });
}

function isHostname(host: string): boolean {
  if (host.length === 0 || host.length > 253) return false;
  const labels = host.split('.');
  return labels.every((label) => HOSTNAME_LABEL.test(label));
}

/** Host com 4 partes numéricas é IPv4 ou tentativa de IPv4 — nunca hostname. */
function looksLikeIPv4(host: string): boolean {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

export interface HostPort {
  host: string;
  port: number;
}

function validatePort(portRaw: string): number {
  if (!/^\d+$/.test(portRaw)) {
    // Mensagem estática: texto cru nunca entra na mensagem (token colado
    // na porta não pode vazar para log/tela).
    throw new PairingInputError('invalid_port', 'porta inválida (apenas dígitos, ex. 8787)');
  }
  const port = Number(portRaw);
  if (port < 1 || port > 65535) {
    throw new PairingInputError('invalid_port', `porta fora do intervalo 1-65535: ${port}`);
  }
  return port;
}

function validateHost(host: string): string {
  const normalized = host.trim().toLowerCase();
  if (!normalized) {
    throw new PairingInputError('invalid_host', 'host obrigatório (IP ou hostname da LAN)');
  }
  const valid = looksLikeIPv4(normalized) ? isIPv4(normalized) : isHostname(normalized);
  if (!valid) {
    // Mensagem estática: o host cru pode trazer userinfo/token colado.
    throw new PairingInputError('invalid_host', 'host inválido (IP ou hostname da LAN)');
  }
  return normalized;
}

/**
 * Interpreta `host`, `host:porta`, `http://host:porta` ou
 * `https://host:porta` (caminho e barra final são tolerados e descartados).
 * A authority termina no primeiro caractere de URI fora de host:porta —
 * `/`, `?`, `#`, `&` (query malformada sem `?`) ou `@` (userinfo): assim
 * texto colado (ex. o QR inteiro no campo manual) é cortado antes da
 * validação e nunca chega às mensagens de erro.
 */
export function parseHostPort(input: string): HostPort {
  const trimmed = input.trim();
  if (!trimmed) {
    throw new PairingInputError('invalid_host', 'host obrigatório (IP ou hostname da LAN)');
  }
  let rest = trimmed.replace(/^https?:\/\//i, '');
  const cut = rest.search(/[/?#&@]/);
  if (cut >= 0) rest = rest.slice(0, cut);
  if (!rest) {
    throw new PairingInputError('invalid_host', 'host obrigatório (IP ou hostname da LAN)');
  }
  const colon = rest.lastIndexOf(':');
  const host = colon >= 0 ? rest.slice(0, colon) : rest;
  const portRaw = colon >= 0 ? rest.slice(colon + 1) : '';
  const normalizedHost = validateHost(host);
  if (portRaw === '') {
    throw new PairingInputError('invalid_port', 'porta obrigatória (ex. 8787)');
  }
  return { host: normalizedHost, port: validatePort(portRaw) };
}

/** true quando o token tem o shape exato do gateway (64 hex minúsculos). */
export function isValidToken(token: string): boolean {
  return typeof token === 'string' && TOKEN_PATTERN.test(token);
}

export interface QrPayload {
  host: string;
  port: number;
  token: string;
}

/**
 * Lê um parâmetro da query string sem usar o `URL` global — no React Native
 * o `URL` trocado pelo runtime só reconhece `https?://` e devolveria
 * hostname vazio para o scheme próprio `m3udeck://`.
 */
function readQueryParam(query: string, name: string): string {
  for (const part of query.split('&')) {
    const eq = part.indexOf('=');
    const key = eq >= 0 ? part.slice(0, eq) : part;
    if (key === name) return eq >= 0 ? part.slice(eq + 1) : '';
  }
  return '';
}

/**
 * Lê o payload do QR de pareamento: `m3udeck://host:porta?token=<64 hex>`.
 * O QR é a única fonte de token nesse formato — sem token na URI a
 * entrada é rejeitada (o QR completo do gateway sempre o carrega).
 *
 * Parse manual de propósito: não usa o `URL` global, que no React Native
 * (react-native/Libraries/Blob/URL.js) só reconhece `https?://` e faria
 * todo QR `m3udeck://` voltar hostname vazio no aparelho. As mensagens de
 * erro nunca embutem a URI — o token não pode vazar para log/tela.
 */
export function parseQrPayload(text: string): QrPayload {
  const trimmed = text.trim();
  if (!/^m3udeck:\/\//i.test(trimmed)) {
    throw new PairingInputError(
      'invalid_uri',
      'QR esperado no formato m3udeck://host:porta?token=<64 hex>',
    );
  }
  const withoutScheme = trimmed.replace(/^m3udeck:\/\//i, '');
  const queryIndex = withoutScheme.indexOf('?');
  const authority = queryIndex >= 0 ? withoutScheme.slice(0, queryIndex) : withoutScheme;
  const query = queryIndex >= 0 ? withoutScheme.slice(queryIndex + 1) : '';
  // Reaproveita a validação de host/porta da entrada manual (a parte antes
  // de `?` é exatamente `host:porta`, caminho/barra final tolerados).
  const { host, port } = parseHostPort(authority);
  // Mesma normalização da entrada manual: hex maiúsculo é frustração
  // evitável — o gateway emite minúsculos.
  const token = readQueryParam(query, 'token').trim().toLowerCase();
  if (!token) {
    throw new PairingInputError(
      'invalid_uri',
      'QR sem token — escaneie o QR completo exibido no gateway',
    );
  }
  if (!isValidToken(token)) {
    throw new PairingInputError(
      'invalid_token',
      'token do QR deve ter 64 caracteres hexadecimais [0-9a-f]',
    );
  }
  return { host, port, token };
}

/** baseUrl da API v1 a partir de host:porta (prefixo /api/v1 do contrato). */
export function buildBaseUrl(host: string, port: number): string {
  return `http://${host}:${port}/api/v1`;
}

export interface PairingInput {
  baseUrl: string;
  token: string;
}

/**
 * Entrada unificada do pareamento: URI `m3udeck://` (QR colado) ou
 * `host:porta` com o token em campo separado. Quando a URI traz token,
 * ela é a fonte; o argumento `token` só completa a entrada manual.
 */
export function parsePairingInput(input: string, token?: string): PairingInput {
  const trimmed = input.trim();
  if (/^m3udeck:\/\//i.test(trimmed)) {
    const qr = parseQrPayload(trimmed);
    return { baseUrl: buildBaseUrl(qr.host, qr.port), token: qr.token };
  }
  const { host, port } = parseHostPort(trimmed);
  // Hex maiúsculo é frustração evitável: o gateway emite minúsculos, então
  // normalizamos a entrada manual em vez de rejeitar.
  const candidate = (token ?? '').trim().toLowerCase();
  if (!candidate) {
    throw new PairingInputError(
      'invalid_token',
      'token obrigatório (64 hex) — digite o token do gateway ou cole o QR',
    );
  }
  if (!isValidToken(candidate)) {
    throw new PairingInputError(
      'invalid_token',
      'token deve ter 64 caracteres hexadecimais [0-9a-f]',
    );
  }
  return { baseUrl: buildBaseUrl(host, port), token: candidate };
}

/**
 * Representação segura do token para logs/UI: nunca expõe o valor
 * inteiro (o token completo vive só no SecureStore e no header).
 */
export function maskToken(token: string): string {
  if (typeof token !== 'string' || token.length <= 12) return '••••••';
  return `${token.slice(0, 6)}…${token.slice(-4)}`;
}