import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { validarDefinicao, type DefinicaoFormulario } from '../../compartilhado/formulario.js';
import { ATUALIZACOES, mesclarDefinicao } from '../src/atualizacoesFormularios.js';

/**
 * Mescla da nova revisão do protocolo num checklist que já está no banco:
 * conteúdo do protocolo atualizado pelo `id`, etapas novas na posição do
 * documento e tudo o que a administração fez preservado.
 */

const etapa = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  descricao: `Etapa ${id}`,
  tipoResposta: 'check_com_foto',
  ...extra,
});

function definicao(secoes: unknown[], cabecalho: unknown[] = []): DefinicaoFormulario {
  return validarDefinicao({
    id: 'sen-plus-montagem',
    nome: 'Checklist',
    linhaProduto: 'SEN Plus',
    tipo: 'montagem',
    revisao: 'rev00',
    dataRevisao: '2026-03-09',
    cabecalho,
    secoes,
  });
}

const regra = { etapasNovas: ['S1.8', 'S4.5'], prefixoMidia: '/media/sen-plus/' };

describe('mescla da revisão do protocolo', () => {
  const noBanco = definicao(
    [
      {
        id: 'S1',
        titulo: 'Estrutura (renomeada)',
        etapas: [
          etapa('S1.4', { tipoResposta: 'selecao', opcoes: ['575 mm', '600 mm'] }),
          etapa('S1.5', {
            pendenteTranscricao: true,
            fotoObrigatoria: true,
            midiaApoio: [
              { tipo: 'imagem', src: '/media/sen-plus/s1-5.png' },
              { tipo: 'imagem', src: '/api/apoio/enviada-pela-admin' },
            ],
          }),
          etapa('S1.9', { descricao: 'Criada pela administração' }),
        ],
      },
      { id: 'S4', titulo: 'Separações', etapas: [etapa('S4.4')] },
    ],
    [{ id: 'fabricante', rotulo: 'Fabricante', tipo: 'texto', ajuda: 'da administração' }],
  );

  const semente = definicao(
    [
      {
        id: 'S1',
        titulo: 'Estrutura',
        etapas: [
          etapa('S1.4', { descricaoCompleta: ['Texto do protocolo S1.4'] }),
          etapa('S1.8', { codigo: 'S1.5', descricao: 'Placa inferior' }),
          etapa('S1.5', {
            codigo: 'S1.6',
            descricao: 'Bucha da base',
            descricaoCompleta: ['Texto integral'],
            midiaApoio: [{ tipo: 'imagem', src: '/media/sen-plus/s1-6.webp' }],
          }),
          etapa('S1.6', { codigo: 'S1.7' }),
        ],
      },
      { id: 'S4', titulo: 'Separações', etapas: [etapa('S4.4'), etapa('S4.5')] },
    ],
    [
      { id: 'fabricante', rotulo: 'Fabricante do conjunto', tipo: 'texto' },
      { id: 'ue', rotulo: 'Tensão de isolação (Ue)', tipo: 'numero', unidade: 'V' },
    ],
  );

  const r = mesclarDefinicao(noBanco, semente, regra);
  const s1 = r.secoes.find((s) => s.id === 'S1')!;
  const s4 = r.secoes.find((s) => s.id === 'S4')!;

  it('etapa nova entra na posição do documento e a da administração fica', () => {
    assert.deepEqual(s1.etapas.map((e) => e.id), ['S1.4', 'S1.8', 'S1.5', 'S1.9']);
    assert.deepEqual(s4.etapas.map((e) => e.id), ['S4.4', 'S4.5']);
  });

  it('etapa removida pela administração não volta', () => {
    assert.equal(s1.etapas.some((e) => e.id === 'S1.6'), false);
  });

  it('atualiza o conteúdo do protocolo e preserva o comportamento', () => {
    const bucha = s1.etapas.find((e) => e.id === 'S1.5')!;
    assert.equal(bucha.codigo, 'S1.6');
    assert.equal(bucha.descricao, 'Bucha da base');
    assert.deepEqual(bucha.descricaoCompleta, ['Texto integral']);
    assert.equal(bucha.fotoObrigatoria, true);
    assert.equal(bucha.pendenteTranscricao, undefined);
    assert.deepEqual(
      bucha.midiaApoio.map((m) => m.src),
      ['/media/sen-plus/s1-6.webp', '/api/apoio/enviada-pela-admin'],
    );
    const perfilU = s1.etapas.find((e) => e.id === 'S1.4')!;
    assert.equal(perfilU.tipoResposta, 'selecao');
    assert.deepEqual(perfilU.opcoes, ['575 mm', '600 mm']);
  });

  it('cabeçalho ganha só os campos que faltavam', () => {
    assert.deepEqual(r.cabecalho.map((c) => c.id), ['fabricante', 'ue']);
    assert.equal(r.cabecalho[0].ajuda, 'da administração');
    assert.equal(s1.titulo, 'Estrutura (renomeada)');
  });

  it('mesclar duas vezes dá o mesmo resultado', () => {
    assert.deepEqual(mesclarDefinicao(r, semente, regra), r);
  });
});

describe('semente SEN Plus', () => {
  const [atualizacao] = ATUALIZACOES;
  const semente = validarDefinicao(
    JSON.parse(readFileSync(`servidor/sementes/forms/${atualizacao.arquivo}`, 'utf8')),
  );
  const etapas = semente.secoes.flatMap((s) => s.etapas);

  it('as etapas novas declaradas existem na semente', () => {
    for (const id of atualizacao.etapasNovas) assert.ok(etapas.some((e) => e.id === id), id);
  });

  it('toda etapa tem o texto integral do protocolo e nenhuma está pendente', () => {
    for (const e of etapas) {
      assert.ok(e.descricaoCompleta?.length, e.id);
      assert.equal(e.pendenteTranscricao, undefined, e.id);
    }
  });

  it('códigos exibidos não se repetem', () => {
    const codigos = etapas.map((e) => e.codigo || e.id);
    assert.equal(new Set(codigos).size, codigos.length);
  });
});
