import type { OpdsClient, OpdsFeed } from './types';

/**
 * Cliente OPDS (Fase 9). La implementación real validará la URL, detectará si
 * el catálogo es Atom/XML (OPDS 1.2) o JSON (OPDS 2.0), normalizará las
 * entradas a `OpdsFeed` y resolverá las descargas autorizadas.
 */
export class OpdsNotAvailableError extends Error {
  readonly phase = 9;

  constructor(message = 'Los catálogos OPDS se activarán en la Fase 9.') {
    super(message);
    this.name = 'OpdsNotAvailableError';
  }
}

export const opdsClient: OpdsClient = {
  async fetchFeed(_url: string): Promise<OpdsFeed> {
    throw new OpdsNotAvailableError();
  },
};
