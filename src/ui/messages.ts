/**
 * Mensagens PT-BR dos estados de pareamento (M7-04).
 *
 * O contrato da tela de conexão exige erros legíveis que DISTINGUEM a causa:
 * rede (unreachable) x token (invalid_token) x servidor (server_error). Este
 * módulo é a única fonte dessas mensagens — a tela e os testes consomem daqui.
 */
import type { PairingState } from '../pairing';

export type Tone = 'info' | 'warning' | 'danger' | 'success';

export interface StatusMessage {
  tone: Tone;
  title: string;
  body: string;
}

function retrySeconds(delayMs: number): number {
  return Math.max(1, Math.ceil(delayMs / 1000));
}

/**
 * Mensagem do estado atual da sessão de pareamento, ou null quando o estado
 * não pede banner (idle/paired/stopped).
 */
export function pairingStateMessage(state: PairingState): StatusMessage | null {
  switch (state.kind) {
    case 'pairing':
      return {
        tone: 'info',
        title: 'Conectando ao gateway…',
        body: 'Handshake de pareamento: saúde (/health) e informações (/info).',
      };
    case 'retrying': {
      const secs = retrySeconds(state.delayMs);
      if (state.reason === 'unreachable') {
        return {
          tone: 'warning',
          title: 'Gateway inacessível',
          body:
            'Não foi possível falar com o gateway. Verifique se este aparelho está na mesma rede ' +
            `e se o gateway está no ar. Tentativa ${state.attempt} — nova tentativa em ~${secs}s.`,
        };
      }
      return {
        tone: 'warning',
        title: 'Servidor respondeu de forma inesperada',
        body:
          'O gateway respondeu de forma inesperada durante o handshake. ' +
          `Tentativa ${state.attempt} — nova tentativa em ~${secs}s.`,
      };
    }
    case 'failed':
      // O único motivo terminal da sessão é token rejeitado (401): rede e
      // servidor ficam em `retrying` até o pareamento colidir ou o usuário
      // cancelar.
      return {
        tone: 'danger',
        title: 'Token inválido',
        body:
          'O gateway respondeu, mas o token não confere. ' +
          'Digite o token de 64 caracteres exibido na tela do gateway.',
      };
    case 'paired':
      return {
        tone: 'success',
        title: 'Pareado',
        body: `Conectado ao gateway na porta ${state.info.gateway.port}.`,
      };
    default:
      return null;
  }
}