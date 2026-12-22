import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  entrarComoAdmin,
  novoMontador,
  novoUid,
  painelPorSlug,
  pdfFalso,
  publicarChecklist,
  sha256,
  subirServidor,
  type Ambiente,
  type Cliente,
} from './apoio.js';

/**
 * Revisões do checklist: o construtor grava um rascunho, os montadores recebem
 * o que é publicado, e um envio é analisado na revisão com que o PDF saiu.
 */
describe('revisões do checklist', () => {
  const FORM = 'sen-plus-montagem';
  let amb: Ambiente;
  let admin: Cliente;
  let montador: Cliente;
  let painelId: number;

  before(async () => {
    amb = await subirServidor();
    admin = await entrarComoAdmin(amb.url);
    montador = await novoMontador(amb.url, admin, 'ivo@parceiro.local', 'Ivo');
    painelId = (await painelPorSlug(montador, 'sen-plus')).id;
  });
  after(async () => amb?.encerrar());

  const doMontador = async (id = FORM) =>
    (await painelPorSlug(montador, 'sen-plus')).formularios.find((f) => f.id === id)?.definicao;
  const abrir = (id = FORM) => admin.ok('GET', `/api/admin/formularios/${id}`);
  const gravar = async (id: string, mudar: (definicao: any) => void) => {
    const { definicao, versao, ativo } = await abrir(id);
    mudar(definicao);
    return admin.ok('PUT', `/api/admin/formularios/${id}`, { nome: definicao.nome, ativo, definicao, versaoBase: versao });
  };
  const etapaDe = (definicao: any, id: string) => definicao.secoes.flatMap((s: any) => s.etapas).find((e: any) => e.id === id);

  it('o que já existia entra como a revisão em uso, sem pendência', async () => {
    const aberto = await abrir();
    assert.equal(aberto.pendente, false);
    assert.deepEqual(aberto.revisoes.map((r: any) => r.revisao), ['rev00']);
    assert.deepEqual(await doMontador(), aberto.definicao);
    const { paineis } = await admin.ok('GET', '/api/admin/paineis');
    for (const f of paineis.flatMap((p: any) => p.formularios)) assert.equal(f.pendente, false, f.id);
  });

  it('o rascunho só chega ao montador depois de publicado', async () => {
    const r = await gravar(FORM, (d) => {
      etapaDe(d, 'S1.1').descricao = 'Texto da rev01';
      d.revisao = 'rev99';
    });
    assert.equal(r.formulario.pendente, true);
    assert.equal((await abrir()).definicao.revisao, 'rev00', 'o número da revisão é do servidor');
    assert.notEqual(etapaDe(await doMontador(), 'S1.1').descricao, 'Texto da rev01');

    assert.equal(await publicarChecklist(admin, FORM, 'Texto da S1.1 revisto'), 'rev01');
    const recebida = await doMontador();
    assert.equal(recebida.revisao, 'rev01');
    assert.match(recebida.dataRevisao, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(etapaDe(recebida, 'S1.1').descricao, 'Texto da rev01');
    const aberto = await abrir();
    assert.equal(aberto.pendente, false);
    assert.equal(aberto.revisoes[0].motivo, 'Texto da S1.1 revisto');
    assert.equal(aberto.revisoes[0].publicadoPor, 'Administradora Teste');
    const [fato] = await amb.sql('SELECT acao, detalhe FROM auditoria ORDER BY id DESC LIMIT 1');
    assert.equal(fato.acao, 'publicou a revisão rev01 do checklist');
  });

  it('recusa publicar sem motivo, sem alteração, sem etapa ou sobre versão antiga', async () => {
    const publicar = (id: string, corpo: unknown) => admin.pedir('POST', `/api/admin/formularios/${id}/publicacao`, corpo);
    const { versao } = await abrir();
    assert.equal((await publicar(FORM, { motivo: '  ', versaoBase: versao })).status, 400);
    assert.match((await publicar(FORM, { motivo: 'Nada mudou', versaoBase: versao })).dados.erro, /Não há alterações/);
    assert.equal((await publicar(FORM, { motivo: 'Tela antiga', versaoBase: versao - 1 })).dados.codigo, 'versao-desatualizada');

    const { formulario } = await admin.ok('POST', `/api/admin/paineis/${painelId}/formularios`, { tipo: 'montagem' });
    assert.match((await publicar(formulario.id, { motivo: 'Emissão inicial', versaoBase: 1 })).dados.erro, /nenhuma verificação ativa/);
    assert.equal(await doMontador(formulario.id), undefined, 'checklist novo não aparece antes de publicado');
    await gravar(formulario.id, (d) => {
      d.secoes = [{ id: 'S1', titulo: 'Seção', etapas: [{ id: 'S1.1', descricao: 'Etapa', tipoResposta: 'check' }] }];
    });
    assert.equal(await publicarChecklist(admin, formulario.id), 'rev00', 'a primeira publicação é a rev00');
    assert.ok(await doMontador(formulario.id));
  });

  it('desativar vale na hora, sem publicar', async () => {
    const { definicao, versao } = await abrir();
    const corpo = { nome: definicao.nome, definicao };
    const r = await admin.ok('PUT', `/api/admin/formularios/${FORM}`, { ...corpo, ativo: false, versaoBase: versao });
    assert.equal(r.formulario.pendente, false);
    assert.equal(await doMontador(), undefined);
    await admin.ok('PUT', `/api/admin/formularios/${FORM}`, { ...corpo, ativo: true, versaoBase: r.versao });
    assert.ok(await doMontador());
  });

  it('o envio é analisado na revisão com que o PDF saiu', async () => {
    const enviar = async (projetoUid: string, revisoes: Record<string, string> | undefined, formRevisao: string) => {
      const pdf = novoUid();
      const bytes = pdfFalso(pdf);
      const consulta = new URLSearchParams({
        empresa: 'Empresa', projeto: 'Obra', titulo: 'PDF', painel: 'sen-plus', nomeArquivo: 'a.pdf',
        emitidoEm: String(Date.now()), sha256: sha256(bytes),
      });
      assert.equal((await montador.enviarArquivo(`/api/pdfs/${pdf}?${consulta}`, bytes, 'application/pdf')).status, 200);
      const uid = novoUid();
      const tag = novoUid();
      const agora = Date.now();
      await montador.ok('POST', '/api/verificacoes', {
        uid, pdfUid: pdf, painelId, projetoUid, tipo: 'montagem', geradoEm: agora,
        documento: {
          projeto: { empresa: 'Empresa', nomeProjeto: 'Obra', operador: 'Ivo', criadoEm: agora, atualizadoEm: agora },
          ...(revisoes ? { revisoes } : {}),
          tags: [{ uid: tag, nome: 'T1', ordem: 0, formIds: [FORM] }],
          preenchimentos: [
            { tagUid: tag, formId: FORM, formRevisao, cabecalho: {}, respostas: { 'S1.1': { valor: true } }, atualizadoEm: agora },
          ],
          midias: [],
        },
      });
      const { verificacao } = await montador.ok('POST', `/api/verificacoes/${uid}/concluir`, {});
      return { id: verificacao.id as number, tag };
    };
    const analisar = (id: number) => admin.ok('GET', `/api/admin/verificacoes/${id}`);

    const novo = await enviar(novoUid(), { [FORM]: 'rev01' }, 'rev00');
    const antigo = await enviar(novoUid(), undefined, 'rev00');
    await gravar(FORM, (d) => {
      const s1 = d.secoes[0];
      s1.etapas = s1.etapas.filter((e: any) => e.id !== 'S1.1');
      s1.etapas.push({ id: 'S1.50', descricao: 'Só na rev02', tipoResposta: 'check' });
    });
    assert.equal(await publicarChecklist(admin, FORM, 'Troca da S1.1'), 'rev02');

    const a = await analisar(novo.id);
    assert.equal(a.definicoes[FORM].revisao, 'rev01');
    assert.equal(etapaDe(a.definicoes[FORM], 'S1.1').descricao, 'Texto da rev01');
    assert.deepEqual(a.revisoesAtuais, { [FORM]: 'rev02' });
    assert.equal((await analisar(antigo.id)).definicoes[FORM].revisao, 'rev00', 'aplicativo antigo: a revisão do preenchimento');

    // O apontamento usa o texto da etapa que o montador viu, já fora da rev02.
    const r = await admin.ok('POST', `/api/admin/verificacoes/${novo.id}/decisao`, {
      decisao: 'reprovada',
      comentario: '',
      itens: [{ tagUid: novo.tag, formId: FORM, etapaId: 'S1.1', motivo: 'Refazer' }],
    });
    assert.equal(r.verificacao.itens[0].etapaDescricao, 'Texto da rev01');

    await admin.ok('DELETE', `/api/admin/formularios/${FORM}`);
    const depois = await analisar(antigo.id);
    assert.equal(depois.definicoes[FORM].revisao, 'rev00', 'a revisão fica depois de o checklist ser excluído');
    assert.deepEqual(depois.revisoesAtuais, { [FORM]: null });
  });

  it('uma revisão publicada não muda nem se apaga', async () => {
    await assert.rejects(amb.sql("UPDATE formularios_revisoes SET motivo = 'outro'"), /não pode ser alterada/);
    await assert.rejects(amb.sql('DELETE FROM formularios_revisoes'), /não pode ser apagada/);
  });
});
