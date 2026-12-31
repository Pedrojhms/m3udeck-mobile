/**
 * Testes do diagnóstico de erros do player (M7-08): classificação
 * codec x rede x unknown da mensagem do player nativo e mapeamento das
 * falhas de GET /stream/:id (ApiError) para mensagens PT-BR.
 */
import { describe, expect, it } from '@jest/globals';
import { ApiError } from '../src/api';
import { classifyPlayerFailure, streamLinkFailure } from '../src/player';

describe('classifyPlayerFailure', () => {
  it('código de decoder do ExoPlayer é codec', () => {
    const failure = classifyPlayerFailure(
      'ExoPlayer: PlaybackBase: ERROR_CODE_DECODER_INIT_FAILED (codec hvc1.1.6.L93.B0)',
    );
    expect(failure.kind).toBe('codec');
    expect(failure.title).toBe('Formato não suportado');
    expect(failure.body).toContain('decodificar');
    expect(failure.detail).toContain('ERROR_CODE_DECODER_INIT_FAILED');
  });

  it('mensagem de formato não suportado (avformat) é codec', () => {
    const failure = classifyPlayerFailure('avformat_open_input: Unsupported codec');
    expect(failure.kind).toBe('codec');
  });

  it('código IO de rede do ExoPlayer é rede', () => {
    const failure = classifyPlayerFailure(
      'ExoPlayer: PlaybackBase: ERROR_CODE_IO_NETWORK_CONNECTION_FAILED',
    );
    expect(failure.kind).toBe('network');
    expect(failure.title).toBe('Falha de rede na reprodução');
    expect(failure.body).toContain('gateway');
  });

  it('timeout de busca é rede', () => {
    expect(classifyPlayerFailure('The request timed out').kind).toBe('network');
  });

  it('erro NSURLError (iOS) é rede', () => {
    expect(classifyPlayerFailure('NSURLErrorDomain error -1009').kind).toBe('network');
  });

  it('mensagem sem padrão é unknown e carrega o detalhe', () => {
    const failure = classifyPlayerFailure('algo inesperado no player');
    expect(failure.kind).toBe('unknown');
    expect(failure.title).toBe('Não foi possível reproduzir');
    expect(failure.detail).toBe('algo inesperado no player');
  });

  it('mensagem vazia vira detalhe padrão', () => {
    const failure = classifyPlayerFailure('   ');
    expect(failure.kind).toBe('unknown');
    expect(failure.detail).toBe('sem detalhes do player');
  });
});

describe('streamLinkFailure', () => {
  it('not_found é diagnosticável como item não encontrado', () => {
    const failure = streamLinkFailure(new ApiError('not_found', 'stream não existe', 404));
    expect(failure.title).toBe('Item não encontrado');
    expect(failure.detail).toBe('stream não existe');
  });

  it('unauthorized pede repar do app', () => {
    const failure = streamLinkFailure(new ApiError('unauthorized', 'token inválido', 401));
    expect(failure.title).toBe('Sessão expirada');
    expect(failure.body).toContain('Repareie');
  });

  it('rate_limited é rede/sobrecarga', () => {
    const failure = streamLinkFailure(new ApiError('rate_limited', 'calma', 429));
    expect(failure.kind).toBe('network');
    expect(failure.title).toBe('Gateway sobrecarregado');
  });

  it('status 0 (sem resposta HTTP) é gateway inacessível', () => {
    const failure = streamLinkFailure(new ApiError('internal', 'network request failed', 0));
    expect(failure.kind).toBe('network');
    expect(failure.title).toBe('Gateway inacessível');
  });

  it('erro que não é ApiError vira unknown com a mensagem', () => {
    const failure = streamLinkFailure(new Error('boom'));
    expect(failure.kind).toBe('unknown');
    expect(failure.title).toBe('Não foi possível abrir o stream');
    expect(failure.detail).toBe('boom');
  });
});