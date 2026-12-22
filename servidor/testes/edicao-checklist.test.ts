import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { novaEtapa, novaSecao, proximoIdEtapa, proximoIdSecao, type Secao } from '../../compartilhado/formulario.js';
import { ADMIN, entrarComoAdmin, subirServidor, type Ambiente, type Cliente } from './apoio.js';

/**
 * Edição do checklist: o id de um item excluído não volta (as respostas
 * gravadas se ligam a ele) e uma gravação não passa por cima da de outra
 * pessoa.
 */

const secao = (id: string, ...etapas: string[]): Secao => ({
  id,
  titulo: `Seção ${id}`,
  etapas: etapas.map((e) => ({ ...novaEtapa({ id, titulo: '', etapas: [] }), id: e, descricao: `Etapa ${e}` })),
});

describe('próximo id de seção e de etapa', () => {
  it('pula os ids já usados, mesmo os excluídos', () => {
    const s = secao('S4', 'S4.1', 'S4.4');
    assert.equal(proximoIdEtapa(s), 'S4.5');
    assert.equal(proximoIdEtapa(s, ['S4.5', 'S4.6']), 'S4.7');
    assert.equal(proximoIdSecao([s], ['S4', 'S6', 'S6.9']), 'S7');
    assert.equal(novaEtapa(s, new Set(['S4.5'])).id, 'S4.6');
    assert.equal(novaSecao([s], new Set(['S5'])).id, 'S6');
  });

  it('não confunde S1 com S10 nem conta etapa como seção', () => {
    assert.equal(proximoIdEtapa(secao('S1', 'S1.1'), ['S10.30', 'S1.2']), 'S1.3');
    assert.equal(proximoIdSecao([secao('S1')], ['S1.90']), 'S2');
  });
});

describe('edição do checklist no servidor', () => {
  let amb: Ambiente;
  let admin: Cliente;
  let painelId: number;

  before(async () => {
    amb = await subirServidor();
    admin = await entrarComoAdmin(amb.url);
    const painel = await admin.ok('POST', '/api/admin/paineis', {
      nome: 'Painel de Edição',
      descricao: '',
      responsaveis: [ADMIN.email],
    });
    painelId = painel.id;
  });
  after(async () => amb?.encerrar());

  const criar = async () =>
    (await admin.ok('POST', `/api/admin/paineis/${painelId}/formularios`, { tipo: 'montagem' })).formulario.id as string;
  const abrir = (id: string) => admin.ok('GET', `/api/admin/formularios/${id}`);
  const gravar = (id: string, aberto: any, secoes: Secao[], extra: Record<string, unknown> = {}) =>
    admin.pedir('PUT', `/api/admin/formularios/${id}`, {
      nome: aberto.definicao.nome,
      ativo: true,
      definicao: { ...aberto.definicao, secoes },
      versaoBase: aberto.versao,
      ...extra,
    });

  it('recusa o id de uma etapa ou seção excluída e informa os já usados', async () => {
    const id = await criar();
    let aberto = await abrir(id);
    assert.equal((await gravar(id, aberto, [secao('S1', 'S1.1', 'S1.2'), secao('S2', 'S2.1')])).status, 200);
    aberto = await abrir(id);
    assert.equal((await gravar(id, aberto, [secao('S1', 'S1.1')])).status, 200);

    aberto = await abrir(id);
    assert.deepEqual([...aberto.idsUsados].sort(), ['S1', 'S1.1', 'S1.2', 'S2', 'S2.1']);
    for (const secoes of [[secao('S1', 'S1.1', 'S1.2')], [secao('S1', 'S1.1'), secao('S2')]]) {
      const r = await gravar(id, aberto, secoes);
      assert.equal(r.status, 409, JSON.stringify(r.dados));
      assert.equal(r.dados.codigo, 'codigo-reutilizado');
    }
    assert.equal((await gravar(id, aberto, [secao('S1', 'S1.1', 'S1.3'), secao('S3')])).status, 200);
  });

  it('recusa a gravação sobre uma versão antiga e mantém a de quem gravou antes', async () => {
    const id = await criar();
    const ana = await abrir(id);
    const bia = await abrir(id);
    const primeira = await gravar(id, ana, [secao('S1', 'S1.1')], { edicaoUid: randomUUID() });
    assert.equal(primeira.status, 200);
    assert.equal(primeira.dados.versao, ana.versao + 1);

    const segunda = await gravar(id, bia, [secao('S1', 'S1.1', 'S1.2')], { edicaoUid: randomUUID(), ativo: false });
    assert.equal(segunda.status, 409);
    assert.equal(segunda.dados.codigo, 'versao-desatualizada');
    assert.match(segunda.dados.erro, /outra janela/);

    const depois = await abrir(id);
    assert.equal(depois.versao, primeira.dados.versao);
    assert.equal(depois.ativo, true, 'a recusa não muda nem o "disponível"');
    assert.equal(depois.definicao.secoes[0].etapas.length, 1);
  });

  it('o aviso diz quem alterou o checklist antes', async () => {
    const id = await criar();
    const aberto = await abrir(id);
    await gravar(id, aberto, [secao('S1')]);
    await amb.sql("UPDATE auditoria SET autorId = NULL, autorNome = 'Bia Souza' WHERE alvoId = ?", id);
    const r = await gravar(id, aberto, [secao('S1', 'S1.1')]);
    assert.match(r.dados.erro, /^Bia Souza alterou este checklist/);
  });

  it('duas gravações ao mesmo tempo: só uma vale', async () => {
    const id = await criar();
    const aberto = await abrir(id);
    const r = await Promise.all([1, 2].map((n) => gravar(id, aberto, [secao('S1', `S1.${n}`)], { edicaoUid: randomUUID() })));
    assert.deepEqual(r.map((x) => x.status).sort(), [200, 409]);
  });

  it('a mesma janela continua quando a resposta anterior se perdeu', async () => {
    const id = await criar();
    const aberto = await abrir(id);
    const edicaoUid = randomUUID();
    assert.equal((await gravar(id, aberto, [secao('S1')], { edicaoUid })).status, 200);
    assert.equal((await gravar(id, aberto, [secao('S1', 'S1.1')], { edicaoUid })).status, 200);
  });

  it('o aplicativo antigo, que não manda a versão, é avisado para atualizar', async () => {
    const id = await criar();
    const r = await gravar(id, await abrir(id), [], { versaoBase: undefined });
    assert.equal(r.status, 409);
    assert.match(r.dados.erro, /Atualize a página/);
  });

  it('o id de um checklist excluído não volta, nem quando sai com o painel', async () => {
    const id = await criar();
    await admin.ok('DELETE', `/api/admin/formularios/${id}`);
    assert.notEqual(await criar(), id);

    const novo = async () =>
      (await admin.ok('POST', '/api/admin/paineis', { nome: 'Painel Repetido', descricao: '', responsaveis: [ADMIN.email] })) as { id: number };
    const ids = async (painel: number) =>
      (await amb.sql('SELECT id FROM formularios WHERE painelId = ?', painel)).map((l) => l.id as string);
    const p1 = await novo();
    const [antes] = await ids(p1.id);
    await admin.ok('DELETE', `/api/admin/paineis/${p1.id}`);
    const p2 = await novo();
    const [slug] = await amb.sql('SELECT slug FROM paineis WHERE id = ?', p2.id);
    assert.equal(slug.slug, 'painel-repetido', 'o painel recriado tem o mesmo slug');
    assert.ok(antes && !(await ids(p2.id)).includes(antes));
  });
});

describe('ids usados antes deste controle', () => {
  it('vêm dos projetos, envios e solicitações, uma vez só', async () => {
    process.env.DATABASE_URL = 'pglite:memoria';
    const { banco } = await import('../src/banco.js');
    const { obterParaEdicao, registrarIdsUsados } = await import('../src/formularios.js');
    const { formularioEmBranco } = await import('../../compartilhado/formulario.js');
    const u = (await banco
      .prepare("INSERT INTO usuarios (email, nome, senha, criadoEm) VALUES ('m@x', 'M', 'x', 1) RETURNING id")
      .get())!.id;
    const p = (await banco
      .prepare("INSERT INTO paineis (slug, nome, ordem, criadoEm) VALUES ('p', 'P', 0, 1) RETURNING id")
      .get())!.id;
    const definicao = {
      ...formularioEmBranco({ id: 'p-montagem', nome: 'Lista', linhaProduto: 'P', tipo: 'montagem' }),
      secoes: [secao('S1', 'S1.1')],
    };
    await banco
      .prepare('INSERT INTO formularios (id, painelId, ordem, definicao, atualizadoEm) VALUES (?, ?, 0, ?, 1)')
      .run('p-montagem', p, JSON.stringify(definicao));
    const documento = {
      preenchimentos: [
        { formId: 'p-montagem', respostas: { 'S1.1': {}, 'S1.4': {}, 'S9.999999': {}, lixo: {} } },
        { formId: 'p-antigo', respostas: { 'S1.1': {} } },
      ],
      midias: [{ formId: 'p-montagem', etapaId: 'S3.2' }],
    };
    await banco
      .prepare(
        "INSERT INTO sync_projetos (usuarioId, painelId, projetoUid, versao, documento, enviadoEm, alteradoEm) VALUES (?, ?, 'u', 1, ?, 1, 1)",
      )
      .run(u, p, JSON.stringify(documento));
    await banco
      .prepare(
        `INSERT INTO certificacoes (uid, usuarioId, painelId, formId, estado, dados, preenchimento, midias, historico, versao, criadoEm, atualizadoEm)
         VALUES ('c', ?, ?, 'p-montagem', 'enviada', '{}', '{"respostas":{"S1.6":{}}}', '[]', '[]', 1, 1, 1)`,
      )
      .run(u, p);

    await registrarIdsUsados();
    const esperado = ['S1', 'S1.1', 'S1.4', 'S1.6', 'S3', 'S3.2'];
    assert.deepEqual((await obterParaEdicao('p-montagem'))!.idsUsados.sort(), esperado);
    assert.deepEqual((await banco.prepare('SELECT id FROM formularios_excluidos').all()).map((l) => l.id), ['p-antigo']);

    await banco.prepare("UPDATE formularios SET idsUsados = '[]'").run();
    await registrarIdsUsados();
    assert.deepEqual((await obterParaEdicao('p-montagem'))!.idsUsados.sort(), ['S1', 'S1.1'], 'não roda de novo');
  });
});
