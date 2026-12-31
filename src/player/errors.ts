/**
 * Diagnóstico de erros do player (M7-08).
 *
 * O expo-video reporta falha via `statusChange` com `PlayerError` (só
 * `message`, shape do contrato da lib); a resolução do stream
 * (GET /stream/:id) pode falhar com `ApiError` do cliente v1. Ambos
 * viram `PlayerFailure` aqui: `kind` distingue codec x rede x
 * desconhecido e as mensagens PT-BR são a fonte única da tela e dos
 * testes. `detail` carrega a mensagem técnica original — o erro é
 * diagnosticável.
 */
import { isApiError } from '../api';

export type PlayerFailureKind = 'codec' | 'network' | 'unknown';

export interface PlayerFailure {
  kind: PlayerFailureKind;
  /** Título curto PT-BR do banner de erro. */
  title: string;
  /** Explicação PT-BR do que fazer. */
  body: string;
  /** Detalhe técnico original (ExoPlayer/AVPlayer/gateway). */
  detail: string;
}

/**
 * Padrões de mensagem do player nativo. O ExoPlayer (Android) emite
 * códigos como ERROR_CODE_DECODER_* / ERROR_CODE_IO_*; o AVPlayer
 * (iOS) emite NSURLError* e mensagens de abertura de arquivo. O
 * casamento é deliberadamente amplo — falso positivo aqui só troca a
 * sugestão do banner, nunca esconde o detalhe técnico.
 */
const CODEC_PATTERN =
  /codec|decoder|decoding|decoded|unsupported|not supported|mime|avformat|format|ERROR_CODE_(DECODER|DECODING|SOURCE|FORMAT)|UNSUPPORTED_FORMAT/i;
const NETWORK_PATTERN =
  /network|internet|timeout|timed out|connection|connect|dns|socket|host|unable to resolve|failed to (fetch|open|load)|http ?\d{3}|ERROR_CODE_IO|ERROR_CODE_OFFLINE|NSURLError|ERR_NETWORK/i;

/** Classifica a mensagem de erro do player em codec x rede x unknown. */
export function classifyPlayerFailure(message: string): PlayerFailure {
  const detail = message.trim() === '' ? 'sem detalhes do player' : message.trim();
  if (CODEC_PATTERN.test(detail)) {
    return {
      kind: 'codec',
      title: 'Formato não suportado',
      body:
        'Este aparelho não consegue decodificar o vídeo/codec deste stream. ' +
        'Tente outro item ou canal.',
      detail,
    };
  }
  if (NETWORK_PATTERN.test(detail)) {
    return {
      kind: 'network',
      title: 'Falha de rede na reprodução',
      body:
        'Não foi possível baixar o vídeo. Verifique a rede deste aparelho ' +
        'e se o gateway está acessível.',
      detail,
    };
  }
  return {
    kind: 'unknown',
    title: 'Não foi possível reproduzir',
    body: 'O player falhou ao reproduzir este stream.',
    detail,
  };
}

/**
 * Falha ao resolver o link de reprodução (GET /stream/:id). O código do
 * `ApiError` guia a mensagem; status 0 é falha do lado do cliente
 * (timeout/rede sem resposta HTTP) e conta como rede.
 */
export function streamLinkFailure(error: unknown): PlayerFailure {
  if (isApiError(error)) {
    if (error.status === 0) {
      return {
        kind: 'network',
        title: 'Gateway inacessível',
        body:
          'Não houve resposta do gateway ao pedir o stream. Verifique a rede ' +
          'e se o gateway está no ar.',
        detail: error.message,
      };
    }
    switch (error.code) {
      case 'not_found':
        return {
          kind: 'unknown',
          title: 'Item não encontrado',
          body: 'O gateway não reconhece este item do catálogo.',
          detail: error.message,
        };
      case 'unauthorized':
        return {
          kind: 'unknown',
          title: 'Sessão expirada',
          body: 'O token do gateway não confere. Repareie o app nas Configurações.',
          detail: error.message,
        };
      case 'rate_limited':
        return {
          kind: 'network',
          title: 'Gateway sobrecarregado',
          body: 'O gateway limitou as requisições. Aguarde um instante e tente de novo.',
          detail: error.message,
        };
      default:
        break;
    }
  }
  const detail = error instanceof Error ? error.message : String(error);
  return {
    kind: 'unknown',
    title: 'Não foi possível abrir o stream',
    body: 'Falha inesperada ao pedir o link de reprodução ao gateway.',
    detail,
  };
}