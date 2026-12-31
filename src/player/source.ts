/**
 * Construção da fonte de reprodução (M7-08).
 *
 * O contrato v1 expõe `StreamLink.headers` (userAgent/referrer) quando o
 * item da playlist os tem — aqui eles viram os headers HTTP da fonte do
 * expo-video (`User-Agent`/`Referer`). Quando o contrato não expõe, a
 * fonte sai sem o campo `headers` (o player pede sem cabeçalhos extras).
 */
import type { StreamHeaders, StreamLink } from '../api';
import type { VideoSourceObject } from 'expo-video';

/** Headers do contrato → headers HTTP da fonte; undefined quando vazios. */
export function streamHeadersToVideo(
  headers: StreamHeaders | undefined,
): Record<string, string> | undefined {
  if (headers === undefined) return undefined;
  const out: Record<string, string> = {};
  if (headers.userAgent !== undefined && headers.userAgent !== '') {
    out['User-Agent'] = headers.userAgent;
  }
  if (headers.referrer !== undefined && headers.referrer !== '') {
    out['Referer'] = headers.referrer;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Fonte do expo-video para o link de reprodução resolvido. */
export function buildVideoSource(link: StreamLink): VideoSourceObject {
  const headers = streamHeadersToVideo(link.headers);
  return {
    uri: link.url,
    ...(headers !== undefined ? { headers } : {}),
  };
}