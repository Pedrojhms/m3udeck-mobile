/**
 * Contexto do shell pareado (M7-04): cliente v1, /info do handshake,
 * credenciais (token mascarado na UI) e DomainState — consumidos pelas
 * telas de Catálogo/Favoritos/Recentes/Configurações.
 */
import { createContext, useContext } from 'react';
import type { PairedValue } from './pairing-gate';

export const PairedContext = createContext<PairedValue | null>(null);

/** Lê o contexto de pareamento; lança fora do shell pareado (uso incorreto). */
export function usePaired(): PairedValue {
  const value = useContext(PairedContext);
  if (!value) {
    throw new Error('usePaired precisa estar dentro do shell pareado (PairedContext)');
  }
  return value;
}