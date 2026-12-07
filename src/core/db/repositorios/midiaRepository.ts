import { somarMidia, type MapaMidias } from '../../../../compartilhado/progresso';
import { db } from '../db';
import type { Midia } from '../tipos';

export const MAX_FOTOS_POR_ETAPA = 4;

export const MidiaRepository = {
  listarPorEtapa(preenchimentoId: number, etapaId: string): Promise<Midia[]> {
    return db.midias
      .where('[preenchimentoId+etapaId]')
      .equals([preenchimentoId, etapaId])
      .sortBy('ordem');
  },

  listarPorPreenchimento(preenchimentoId: number): Promise<Midia[]> {
    return db.midias.where('preenchimentoId').equals(preenchimentoId).sortBy('ordem');
  },

  listarPorPreenchimentos(ids: number[]): Promise<Midia[]> {
    if (!ids.length) return Promise.resolve([]);
    return db.midias.where('preenchimentoId').anyOf(ids).toArray();
  },

  contarPorEtapa(preenchimentoId: number, etapaId: string): Promise<number> {
    return db.midias
      .where('[preenchimentoId+etapaId]')
      .equals([preenchimentoId, etapaId])
      .count();
  },

  /**
   * Contagem de arquivos, vídeos e PDFs por etapa. Percorre apenas as chaves do
   * índice composto: os arquivos não são carregados, o que mantém o cálculo de
   * progresso rápido mesmo com centenas de fotos e vídeos gravados.
   */
  async mapaContagem(preenchimentoId: number): Promise<MapaMidias> {
    const mapa: MapaMidias = {};
    await db.midias
      .where('[preenchimentoId+etapaId+mime]')
      .between([preenchimentoId, '', ''], [preenchimentoId, '\uffff', '\uffff'])
      .eachKey((chave) => {
        const [, etapaId, mime] = chave as unknown as [number, string, string];
        somarMidia(mapa, etapaId, mime);
      });
    return mapa;
  },

  async adicionar(midia: Omit<Midia, 'id' | 'ordem' | 'criadoEm'>): Promise<number> {
    const existentes = await this.contarPorEtapa(midia.preenchimentoId, midia.etapaId);
    return db.midias.add({ ...midia, ordem: existentes, criadoEm: Date.now() });
  },

  async remover(id: number): Promise<void> {
    await db.midias.delete(id);
  },

  async removerPorPreenchimento(preenchimentoId: number): Promise<void> {
    await db.midias.where('preenchimentoId').equals(preenchimentoId).delete();
  },
};
