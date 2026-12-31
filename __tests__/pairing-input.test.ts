/**
 * Testes de parseamento/validação da entrada de pareamento (M7-03):
 * host:porta manual, URI de QR m3udeck://, token de 64 hex e máscara.
 */
import {
  PairingInputError,
  buildBaseUrl,
  isValidToken,
  maskToken,
  parseHostPort,
  parsePairingInput,
  parseQrPayload,
} from '../src/pairing';

const TOKEN = 'a'.repeat(64);
const TOKEN63 = 'a'.repeat(63);
const TOKEN64UPPER = 'A'.repeat(64);
const TOKEN64C = 'c'.repeat(64);

describe('parseHostPort', () => {
  it.each([
    ['192.168.0.10:8787', '192.168.0.10', 8787],
    ['http://192.168.0.10:8787', '192.168.0.10', 8787],
    ['https://192.168.0.10:8787/', '192.168.0.10', 8787],
    ['localhost:8787', 'localhost', 8787],
    ['gateway.local:1', 'gateway.local', 1],
    ['  192.168.0.10:65535  ', '192.168.0.10', 65535],
    ['192.168.0.10:8787/catalog', '192.168.0.10', 8787],
  ])('aceita %s', (input, host, port) => {
    expect(parseHostPort(input)).toEqual({ host, port });
  });

  it.each([
    ['', 'invalid_host'],
    ['   ', 'invalid_host'],
    ['192.168.0.10', 'invalid_port'],
    ['192.168.0.10:', 'invalid_port'],
    ['192.168.0.10:0', 'invalid_port'],
    ['192.168.0.10:65536', 'invalid_port'],
    ['192.168.0.10:abc', 'invalid_port'],
    ['999.1.1.1:80', 'invalid_host'],
    ['192.168.0.300:80', 'invalid_host'],
    ['a..b:80', 'invalid_host'],
    ['-host:80', 'invalid_host'],
    ['host:8787:99', 'invalid_host'],
  ])('rejeita %s com %s', (input, reason) => {
    expect(() => parseHostPort(input)).toThrow(PairingInputError);
    try {
      parseHostPort(input);
    } catch (error) {
      expect((error as PairingInputError).reason).toBe(reason);
    }
  });
});

describe('parseQrPayload', () => {
  it('lê a URI m3udeck:// completa', () => {
    expect(parseQrPayload(`m3udeck://192.168.0.10:8787?token=${TOKEN}`)).toEqual({
      host: '192.168.0.10',
      port: 8787,
      token: TOKEN,
    });
  });

  it('aceita scheme maiúsculo e hostname', () => {
    expect(parseQrPayload(`M3UDECK://Gateway.Local:8787?token=${'b'.repeat(64)}`)).toEqual({
      host: 'gateway.local',
      port: 8787,
      token: 'b'.repeat(64),
    });
  });

  it.each([
    ['m3udeck://192.168.0.10:8787', 'invalid_uri'], // sem token
    [`m3udeck://192.168.0.10?token=${TOKEN64C}`, 'invalid_port'], // sem porta
    [`m3udeck://192.168.0.10:8787?token=${TOKEN63}`, 'invalid_token'],
    ['https://192.168.0.10:8787', 'invalid_uri'], // scheme errado
    ['m3udeck://', 'invalid_host'],
  ])('rejeita %s com %s', (input, reason) => {
    try {
      parseQrPayload(input);
      throw new Error('deveria ter lançado');
    } catch (error) {
      expect(error).toBeInstanceOf(PairingInputError);
      expect((error as PairingInputError).reason).toBe(reason);
    }
  });

  it('token do QR em maiúsculas é normalizado (mesma regra da entrada manual)', () => {
    expect(parseQrPayload(`m3udeck://192.168.0.10:8787?token=${TOKEN64UPPER}`)).toEqual({
      host: '192.168.0.10',
      port: 8787,
      token: TOKEN,
    });
  });
});

describe('parseQrPayload — caminho de aparelho', () => {
  it('roda com o URL do React Native (hostname vazio para m3udeck://) e sem URL algum', () => {
    const savedUrl = globalThis.URL;
    try {
      // RN troca o URL global por um que só reconhece https?:// — para o
      // scheme próprio, hostname volta ''. O parser não pode depender dele.
      class RNLikeURL {
        hostname = '';
        port = '';
        searchParams = new URLSearchParams();
      }
      globalThis.URL = RNLikeURL as unknown as typeof URL;
      expect(parseQrPayload(`m3udeck://192.168.0.10:8787?token=${TOKEN}`)).toEqual({
        host: '192.168.0.10',
        port: 8787,
        token: TOKEN,
      });
      // E também sem URL global algum.
      delete (globalThis as { URL?: unknown }).URL;
      expect(parsePairingInput(`m3udeck://Gateway.Local:8787?token=${'b'.repeat(64)}`).token).toBe(
        'b'.repeat(64),
      );
    } finally {
      globalThis.URL = savedUrl;
    }
  });

  it('mensagens de erro nunca embutem a URI nem o token', () => {
    const cases = [
      `m3udeck://192.168.0.10:8787?token=${TOKEN63}`,
      `m3udeck://192.168.0.10:8787?token=${'g'.repeat(64)}`,
      `m3udeck://999.1.1.1:8787?token=${TOKEN}`,
      'm3udeck://192.168.0.10:8787?token=***',
    ];
    for (const input of cases) {
      let message = '';
      try {
        parseQrPayload(input);
        throw new Error('deveria ter lançado');
      } catch (error) {
        expect(error).toBeInstanceOf(PairingInputError);
        message = (error as Error).message;
      }
      expect(message).not.toContain(TOKEN);
      expect(message).not.toContain(TOKEN63);
      expect(message).not.toContain('deadbeef');
    }
  });
});

describe('token nunca vaza em mensagens de erro — caminho do parseHostPort', () => {
  // Token com conteúdo distinto: vazamento parcial (fatias de 16 chars)
  // também conta como vazamento.
  const LEAK = 'abcdef0123456789'.repeat(4);
  const cases: [string, (input: string) => unknown][] = [
    // QR malformado: `&token=` sem `?` — a authority seria a string inteira.
    [`m3udeck://192.168.0.2:18787&token=${LEAK}`, (input) => parseQrPayload(input)],
    // QR com userinfo: o token vive antes do `@`.
    [`m3udeck://${LEAK}@host:8787`, (input) => parseQrPayload(input)],
    // QR colado no campo manual (o caso mais provável na UI): `?token=` na porta.
    [`192.168.0.2:18787?token=${LEAK}`, (input) => parsePairingInput(input)],
    // Manual com porta não-digital seguida de query colada.
    [`192.168.0.2:18787x?token=${LEAK}`, (input) => parseHostPort(input)],
  ];
  it.each(cases)('mensagem estática sem o token: %s', (_input, run) => {
    let message = '';
    try {
      run(_input);
      throw new Error('deveria ter lançado');
    } catch (error) {
      expect(error).toBeInstanceOf(PairingInputError);
      message = (error as Error).message;
    }
    for (let i = 0; i + 16 <= LEAK.length; i += 16) {
      expect(message).not.toContain(LEAK.slice(i, i + 16));
    }
  });
});

describe('parsePairingInput', () => {
  it('entrada manual host:porta + token', () => {
    expect(parsePairingInput('192.168.0.10:8787', TOKEN)).toEqual({
      baseUrl: 'http://192.168.0.10:8787/api/v1',
      token: TOKEN,
    });
  });

  it('token com espaços é aparado', () => {
    expect(parsePairingInput('192.168.0.10:8787', `  ${TOKEN}  `).token).toBe(TOKEN);
  });

  it('token manual em maiúsculas é normalizado (hex do gateway é minúsculo)', () => {
    expect(parsePairingInput('192.168.0.10:8787', TOKEN64UPPER).token).toBe(TOKEN);
  });

  it('QR colado dispensa o campo de token', () => {
    expect(parsePairingInput(`m3udeck://192.168.0.10:8787?token=${TOKEN}`)).toEqual({
      baseUrl: 'http://192.168.0.10:8787/api/v1',
      token: TOKEN,
    });
  });

  it('quando a URI traz token, ela é a fonte (campo separado ignorado)', () => {
    const result = parsePairingInput(`m3udeck://192.168.0.10:8787?token=${TOKEN}`, 'b'.repeat(64));
    expect(result.token).toBe(TOKEN);
  });

  it('manual sem token é invalid_token', () => {
    try {
      parsePairingInput('192.168.0.10:8787');
      throw new Error('deveria ter lançado');
    } catch (error) {
      expect((error as PairingInputError).reason).toBe('invalid_token');
    }
  });

  it('manual com token de shape errado é invalid_token', () => {
    try {
      parsePairingInput('192.168.0.10:8787', 'nao-e-hex-64');
      throw new Error('deveria ter lançado');
    } catch (error) {
      expect((error as PairingInputError).reason).toBe('invalid_token');
    }
  });
});

describe('isValidToken / buildBaseUrl / maskToken', () => {
  it('token precisa de exatamente 64 hex minúsculos', () => {
    expect(isValidToken(TOKEN)).toBe(true);
    expect(isValidToken('A'.repeat(64))).toBe(false);
    expect(isValidToken('a'.repeat(63))).toBe(false);
    expect(isValidToken('a'.repeat(65))).toBe(false);
    expect(isValidToken('')).toBe(false);
    expect(isValidToken('z'.repeat(64))).toBe(false);
  });

  it('buildBaseUrl antepõe o prefixo /api/v1 do contrato', () => {
    expect(buildBaseUrl('192.168.0.10', 8787)).toBe('http://192.168.0.10:8787/api/v1');
  });

  it('maskToken nunca expõe o token inteiro', () => {
    const masked = maskToken(TOKEN);
    expect(masked).not.toContain(TOKEN);
    expect(masked.startsWith('aaaaaa…')).toBe(true);
    expect(masked.endsWith('aaaa')).toBe(true);
    expect(maskToken('curto')).toBe('••••••');
  });
});