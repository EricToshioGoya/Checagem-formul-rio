import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { etapaSchema, type Etapa } from '../../compartilhado/formulario.js';
import { contarMidias, etapaRespondida, fotosDe } from '../../compartilhado/progresso.js';

/**
 * Qualquer etapa com área de anexo aceita foto, vídeo e PDF. A contagem separa
 * os três: o PDF fica anexado, mas não vale como a foto (nem o vídeo) exigida.
 */

function etapa(campos: Partial<Etapa>): Etapa {
  return etapaSchema.parse({ id: 'S1.1', descricao: 'Etapa de teste', tipoResposta: 'foto', ...campos });
}

const FOTO = 'image/jpeg';
const VIDEO = 'video/mp4';
const PDF = 'application/pdf';

/** Contagem de uma etapa só, a partir dos tipos anexados. */
function anexos(...mimes: string[]) {
  return contarMidias(mimes.map((mime) => ({ etapaId: 'S1.1', mime })))['S1.1'];
}

describe('anexos na etapa: foto, vídeo e PDF', () => {
  it('conta cada tipo à parte', () => {
    const c = anexos(FOTO, 'image/png', VIDEO, PDF, PDF);
    assert.deepEqual(c, { arquivos: 5, videos: 1, pdfs: 2 });
    assert.equal(fotosDe(c), 2);
  });

  it('foto obrigatória: o PDF não substitui a foto', () => {
    const e = etapa({ tipoResposta: 'foto', fotoObrigatoria: true });
    assert.equal(etapaRespondida(e, undefined, anexos(PDF)), false);
    assert.equal(etapaRespondida(e, undefined, anexos(PDF, VIDEO)), false);
    assert.equal(etapaRespondida(e, undefined, anexos(PDF, FOTO)), true);
  });

  it('vídeo obrigatório: o PDF não substitui o vídeo', () => {
    const e = etapa({ tipoResposta: 'check_com_foto', videoObrigatorio: true });
    assert.equal(etapaRespondida(e, { valor: true }, anexos(PDF, FOTO)), false);
    assert.equal(etapaRespondida(e, { valor: true }, anexos(PDF, VIDEO)), true);
  });

  it('sem exigência, um PDF basta na etapa de foto', () => {
    assert.equal(etapaRespondida(etapa({ tipoResposta: 'foto' }), undefined, anexos(PDF)), true);
  });

  it('marcar e anexar: o PDF opcional não muda a regra da marcação', () => {
    const e = etapa({ tipoResposta: 'check_com_foto' });
    assert.equal(etapaRespondida(e, { valor: true }, anexos(PDF)), true);
    assert.equal(etapaRespondida(e, undefined, anexos(PDF)), false);
  });

  it('etapa de anexo em PDF continua respondida com qualquer anexo, como antes', () => {
    const e = etapa({ tipoResposta: 'anexo_pdf' });
    assert.equal(etapaRespondida(e, undefined, anexos(PDF)), true);
    assert.equal(etapaRespondida(e, undefined, anexos(FOTO)), true);
    assert.equal(etapaRespondida(e, undefined, anexos(VIDEO)), true);
    assert.equal(etapaRespondida(e, undefined), false);
  });
});
