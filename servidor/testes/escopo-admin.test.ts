import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { ADMIN, Cliente, entrarComoAdmin, novoMontador, novoUid, subirServidor, type Ambiente } from './apoio.js';

/**
 * Cada administrador só alcança os painéis de que é responsável. Dois
 * administradores, um painel de cada um, e os mesmos registros nos dois.
 */

/** Rotas em que o painel decide quem entra. Rota nova cai aqui ou em GLOBAIS. */
const POR_PAINEL = [
  'GET /api/admin/resumo',
  'GET /api/admin/paineis',
  'PUT /api/admin/paineis/:id',
  'DELETE /api/admin/paineis/:id',
  'GET /api/admin/acessos',
  'POST /api/admin/acessos',
  'PUT /api/admin/acessos/:id',
  'POST /api/admin/acessos/:id/revogar',
  'DELETE /api/admin/acessos/:id',
  'GET /api/admin/usuarios/:id/acessos',
  'GET /api/admin/formularios/:id',
  'POST /api/admin/paineis/:id/formularios',
  'PUT /api/admin/formularios/:id',
  'POST /api/admin/formularios/:id/publicacao',
  'DELETE /api/admin/formularios/:id',
  'GET /api/admin/verificacoes',
  'GET /api/admin/verificacoes/:id',
  'POST /api/admin/verificacoes/:id/decisao',
  'GET /api/admin/midias/:uid',
  'GET /api/admin/certificacoes',
  'GET /api/admin/certificacoes/:id',
  'PUT /api/admin/certificacoes/:id/aprovacao',
  'PUT /api/admin/certificacoes/:id/certificado',
  'POST /api/admin/certificacoes/:id/devolver',
  'GET /api/admin/certificados',
  'GET /api/admin/certificados/:uid/arquivo',
  'GET /api/admin/documentos',
  'GET /api/admin/pdfs',
  'GET /api/admin/pdfs/:uid/arquivo',
  'GET /api/andamento',
  'GET /api/andamento/:usuarioId/:projetoUid',
];
const GLOBAIS = [
  'GET /api/admin/administradores',
  'POST /api/admin/pedidos-admin/:id/decisao',
  'PUT /api/admin/administradores/:id/paineis',
  'DELETE /api/admin/administradores/:id',
  'POST /api/admin/paineis',
  'POST /api/admin/tipos-checklist',
  'PUT /api/admin/tipos-checklist/:id',
  'DELETE /api/admin/tipos-checklist/:id',
  'GET /api/admin/contas',
  'GET /api/admin/contas/:id/exclusao',
  'POST /api/admin/contas/:id/desativar',
  'POST /api/admin/contas/:id/reativar',
  'DELETE /api/admin/contas/:id',
  'GET /api/admin/auditoria',
  'GET /api/admin/sistema',
  'POST /api/admin/sistema/aviso-teste',
  // Arquivos em branco enviados ao montar um checklist, ainda sem painel.
  'PUT /api/admin/apoio/:uid',
  'PUT /api/admin/modelos-certificado/:uid',
  'GET /api/admin/modelos-certificado/:uid',
];

interface Registros {
  painel: { id: number; nome: string; slug: string };
  acesso: number;
  encerrado: number;
  formulario: string;
  verificacao: number;
  certificado: number;
  certificacao: number;
  projeto: string;
  pdf: string;
  anexo: string;
  foto: string;
  fotoSync: string;
}

describe('cada administrador só alcança os seus painéis', () => {
  let amb: Ambiente;
  let ana: Cliente;
  let bia: Cliente;
  let montador: Cliente;
  let outro: Cliente;
  let deAna: Registros;
  let deBia: Registros;

  const definir = (quem: Cliente, painelIds: number[]) =>
    ana.ok('PUT', `/api/admin/administradores/${quem.usuario!.id}/paineis`, { painelIds });

  async function semear(painel: Registros['painel'], n: number): Promise<Registros> {
    const agora = Date.now();
    const m = montador.usuario!;
    const inserir = async (tabela: string, valores: Record<string, unknown>, retorno = 'uid') => {
      const colunas = Object.keys(valores);
      const [l] = await amb.sql(
        `INSERT INTO ${tabela} (${colunas.join(', ')}) VALUES (${colunas.map(() => '?').join(', ')}) RETURNING ${retorno}`,
        ...Object.values(valores),
      );
      return l[retorno];
    };
    const documento = JSON.stringify({ tags: [], preenchimentos: [], midias: [] });
    const pdf = novoUid();
    const anexo = novoUid();
    const [foto, fotoSync, projeto] = [novoUid(), novoUid(), novoUid()];
    await inserir('pdfs_emitidos', {
      uid: pdf, usuarioId: m.id, painelId: painel.id, painelNome: painel.nome, empresa: 'Empresa', nomeProjeto: `Obra ${painel.slug}`,
      titulo: 'PDF', nomeArquivo: 'a.pdf', emitidoEm: agora, recebidoEm: agora, tamanho: 10, sha256: 'x', busca: 'obra',
    });
    const envio = (categoria: string) =>
      inserir('verificacoes', {
        uid: novoUid(), usuarioId: m.id, montadorNome: m.nome, montadorEmail: m.email, painelId: painel.id, painelNome: painel.nome,
        projetoUid: projeto, projetoChave: `${projeto}-${categoria}`, empresa: 'Empresa', nomeProjeto: `Obra ${painel.slug}`, tipo: 'montagem',
        tipoRotulo: 'Montagem', versao: 1, estado: 'aguardando', pdfUid: pdf, documento, tags: '["T1"]', geradoEm: agora, criadoEm: agora,
        enviadoEm: agora, busca: 'obra', categoria,
      }, 'id');
    const verificacao = Number(await envio('verificacao'));
    const certificado = Number(await envio('certificado'));
    await inserir('sync_projetos', { usuarioId: m.id, painelId: painel.id, projetoUid: projeto, versao: 1, documento, enviadoEm: agora, alteradoEm: agora }, 'id');
    const [form] = await amb.sql('SELECT id FROM formularios WHERE painelId = ? ORDER BY ordem LIMIT 1', painel.id);
    const certificacao = Number(await inserir('certificacoes', {
      uid: novoUid(), usuarioId: m.id, painelId: painel.id, formId: form.id, estado: 'enviada', dados: '{}', preenchimento: '{"respostas":{}}',
      midias: '[]', historico: '[]', versao: 1, criadoEm: agora, atualizadoEm: agora,
    }, 'id'));
    await inserir('certificados', {
      numero: `N-${n}`, certificacaoId: certificacao, painelSlug: painel.slug, nomePainel: painel.nome, projeto: 'P', tagPainel: 'T1', clienteFinal: 'C',
      montador: 'M', correnteNominal: '1', correnteCurtoCircuito: '1', responsavel: 'R', emitidoEm: agora,
    }, 'numero');
    await inserir('certificados_anexos', {
      uid: anexo, certificacaoId: certificacao, certificacaoUid: 'c', numero: `N-${n}`, painelId: painel.id, painelNome: painel.nome, projeto: 'P',
      tagPainel: 'T1', clienteFinal: 'C', empresa: 'E', montadorNome: 'M', nomeArquivo: 'c.pdf', mime: 'application/pdf', tamanho: 10, sha256: 'x',
      anexadoPorNome: 'A', anexadoEm: agora, busca: 'obra',
    });
    await inserir('midias_protegidas', { origem: 'verificacao', origemId: verificacao, uid: foto, mime: 'image/jpeg', etapaId: 'e1' });
    await inserir('sync_midias', { uid: fotoSync, usuarioId: m.id, painelId: painel.id, mime: 'image/jpeg', tamanho: 10, recebidoEm: agora });
    const [acesso] = await amb.sql('SELECT id FROM solicitacoes WHERE painelId = ? AND usuarioId = ?', painel.id, m.id);
    const encerrado = await inserir('solicitacoes', { painelId: painel.id, usuarioId: outro.usuario!.id, status: 'recusada', criadoEm: agora, decididoEm: agora }, 'id');
    return {
      painel, acesso: Number(acesso.id), encerrado: Number(encerrado), formulario: String(form.id), verificacao, certificado, certificacao,
      projeto, pdf, anexo, foto, fotoSync,
    };
  }

  before(async () => {
    // Porta fechada: os e-mails ficam na fila, onde o teste lê os destinos.
    amb = await subirServidor({ SMTP_HOST: '127.0.0.1', SMTP_PORTA: '1' });
    ana = await entrarComoAdmin(amb.url);
    montador = await novoMontador(amb.url, ana, 'carlos@parceiro.local', 'Carlos Silva');
    outro = new Cliente(amb.url);
    const o = await outro.ok('POST', '/api/cadastro', { email: 'davi@parceiro.local', senha: 'senha-do-montador', nome: 'Davi Reis' });
    outro.token = o.token;
    outro.usuario = o.usuario;

    bia = new Cliente(amb.url);
    const conta = { email: 'bia@teste.local', senha: 'senha-da-bia', nome: 'Bia Lima', perfil: 'admin' };
    await bia.ok('POST', '/api/cadastro', conta);
    const { pedidos, paineis } = await ana.ok('GET', '/api/admin/administradores');
    await ana.ok('POST', `/api/admin/pedidos-admin/${pedidos[0].id}/decisao`, { aprovar: true });
    const s = await bia.ok('POST', '/api/sessao', conta);
    bia.token = s.token;
    bia.usuario = s.usuario;

    const lista = (await ana.ok('GET', '/api/admin/paineis')).paineis as Array<Registros['painel'] & { formularios: unknown[] }>;
    const [a, b] = lista.filter((p) => p.formularios.length > 0);
    assert.ok(a && b);
    deAna = await semear(a, 1);
    deBia = await semear(b, 2);
    await definir(bia, [b.id]);
    await definir(ana, (paineis as Array<{ id: number }>).map((p) => p.id).filter((id) => id !== b.id));
  });

  after(() => amb?.encerrar());

  it('toda rota da administração está classificada', () => {
    const pasta = join(import.meta.dirname, '..', 'src');
    const rotas = readdirSync(pasta)
      .filter((n) => n.endsWith('.ts') && n !== 'aplicacao.ts')
      .flatMap((n) => [...readFileSync(join(pasta, n), 'utf8').matchAll(/^ {2}'([A-Z]+ \/api\/(?:admin\/|andamento)[^']*)'/gm)].map((m) => m[1]));
    assert.deepEqual(rotas.sort(), [...POR_PAINEL, ...GLOBAIS].sort());
  });

  it('as listas e os contadores trazem só os próprios painéis', async () => {
    for (const [quem, meu, alheio] of [[bia, deBia, deAna], [ana, deAna, deBia]] as const) {
      const { paineis } = await quem.ok('GET', '/api/admin/paineis');
      const ids = (paineis as Array<{ id: number }>).map((p) => p.id);
      assert.ok(ids.includes(meu.painel.id) && !ids.includes(alheio.painel.id));

      for (const rota of [
        '/api/admin/acessos', '/api/admin/verificacoes', '/api/admin/verificacoes?categoria=certificado', '/api/admin/certificacoes',
        '/api/admin/certificados', '/api/admin/certificados?busca=t1', '/api/admin/documentos', '/api/admin/documentos?busca=obra',
        '/api/admin/pdfs', '/api/andamento',
      ]) {
        const texto = JSON.stringify(await quem.ok('GET', rota));
        assert.ok(texto.includes(`"${meu.painel.nome}"`), `${rota} devia trazer ${meu.painel.nome}`);
        assert.ok(!texto.includes(`"${alheio.painel.nome}"`), `${rota} não devia trazer ${alheio.painel.nome}`);
      }
      const { acessos } = await quem.ok('GET', `/api/admin/usuarios/${montador.usuario!.id}/acessos`);
      assert.ok(!(acessos as Array<{ painelId: number }>).some((a) => a.painelId === alheio.painel.id));
    }

    // Filtrar pelo painel de outro não abre nada.
    assert.equal((await bia.ok('GET', `/api/admin/acessos?painel=${deAna.painel.id}`)).total, 0);
    assert.equal((await bia.ok('GET', `/api/andamento?painel=${deAna.painel.id}`)).total, 0);

    const resumo = await bia.ok('GET', '/api/admin/resumo');
    assert.deepEqual(resumo, {
      paineis: 1, pedidosAdmin: 0, acessosPendentes: 0, verificacoesPendentes: 1, certificadosPendentes: 1, certificacoesPendentes: 1,
    });
    const { contagem } = await bia.ok('GET', '/api/admin/acessos');
    assert.deepEqual({ ativos: contagem.ativos, encerrados: contagem.encerrados }, { ativos: 1, encerrados: 1 });
  });

  /** Uma chamada de cada rota com alvo, sobre os registros de um painel. */
  const chamadas = (r: Registros): Array<[string, string, unknown?]> => [
    ['GET', `/api/admin/formularios/${r.formulario}`],
    ['GET', `/api/admin/verificacoes/${r.verificacao}`],
    ['GET', `/api/admin/verificacoes/${r.certificado}`],
    ['GET', `/api/admin/midias/${r.foto}`],
    ['GET', `/api/admin/midias/${r.fotoSync}`],
    ['GET', `/api/admin/certificacoes/${r.certificacao}`],
    ['GET', `/api/admin/certificados/${r.anexo}/arquivo`],
    ['GET', `/api/admin/pdfs/${r.pdf}/arquivo`],
    ['GET', `/api/andamento/${montador.usuario!.id}/${r.projeto}`],
    ['PUT', `/api/admin/paineis/${r.painel.id}`, { nome: 'Tomado', responsaveis: [ADMIN.email, 'bia@teste.local'] }],
    ['POST', '/api/admin/acessos', { usuarioId: outro.usuario!.id, painelIds: [r.painel.id], validade: { tipo: 'indeterminado' } }],
    ['PUT', `/api/admin/acessos/${r.acesso}`, { validade: { tipo: 'horas', horas: 1 } }],
    ['POST', `/api/admin/acessos/${r.acesso}/revogar`, {}],
    ['DELETE', `/api/admin/acessos/${r.encerrado}`],
    ['POST', `/api/admin/paineis/${r.painel.id}/formularios`, { tipo: 'montagem' }],
    ['PUT', `/api/admin/formularios/${r.formulario}`, { nome: 'Tomado', ativo: false, definicao: {} }],
    ['POST', `/api/admin/formularios/${r.formulario}/publicacao`, { motivo: 'Tomado', versaoBase: 1 }],
    ['DELETE', `/api/admin/formularios/${r.formulario}`],
    ['POST', `/api/admin/verificacoes/${r.verificacao}/decisao`, { decisao: 'aprovada', comentario: '', itens: [] }],
    ['PUT', `/api/admin/certificacoes/${r.certificacao}/aprovacao`, {}],
    ['PUT', `/api/admin/certificacoes/${r.certificacao}/certificado`, {}],
    ['POST', `/api/admin/certificacoes/${r.certificacao}/devolver`, { apontamentos: 'Corrigir.', itens: [], versao: 1 }],
    ['DELETE', `/api/admin/paineis/${r.painel.id}`],
  ];

  it('nada do painel de outro abre, muda ou baixa', async () => {
    const retrato = async () =>
      JSON.stringify(
        await Promise.all(
          ['paineis', 'painel_responsaveis', 'solicitacoes', 'formularios', 'verificacoes', 'certificacoes', 'auditoria'].map((t) =>
            amb.sql(`SELECT * FROM ${t} ORDER BY 1, 2`),
          ),
        ),
      );
    const antes = await retrato();
    for (const [quem, alheio] of [[bia, deAna], [ana, deBia]] as const) {
      for (const [metodo, rota, corpo] of chamadas(alheio)) {
        const r = await quem.pedir(metodo, rota, corpo);
        assert.equal(r.status, 403, `${metodo} ${rota}: ${JSON.stringify(r.dados)}`);
        assert.equal(r.dados.codigo, 'painel-de-outro', `${metodo} ${rota}`);
      }
    }
    // Um painel de outro no meio da lista recusa a liberação inteira.
    const misto = await bia.pedir('POST', '/api/admin/acessos', {
      usuarioId: outro.usuario!.id, painelIds: [deBia.painel.id, deAna.painel.id], validade: { tipo: 'indeterminado' },
    });
    assert.equal(misto.status, 403);
    assert.equal(await retrato(), antes, 'nenhuma recusa pode deixar efeito no banco');
  });

  it('o responsável continua abrindo tudo do próprio painel', async () => {
    for (const [metodo, rota] of chamadas(deBia).filter(([m]) => m === 'GET')) {
      const r = await bia.baixar(rota);
      assert.notEqual(r.status, 403, `${metodo} ${rota}`);
      // Os arquivos semeados não existem no disco; o resto tem de abrir.
      if (!/midias|arquivo/.test(rota)) assert.equal(r.status, 200, `${metodo} ${rota}`);
    }
    await bia.ok('PUT', `/api/admin/acessos/${deBia.acesso}`, { validade: { tipo: 'horas', horas: 1 } });
  });

  it('o aviso de pedido de acesso vai só aos responsáveis do painel', async () => {
    await amb.sql('DELETE FROM avisos');
    await amb.sql('DELETE FROM solicitacoes WHERE usuarioId = ?', outro.usuario!.id);
    await outro.ok('POST', `/api/paineis/${deBia.painel.id}/solicitacoes`, {});
    const destinos = async () => (await amb.sql("SELECT destino FROM avisos WHERE canal = 'email' ORDER BY destino")).map((l) => l.destino);
    assert.deepEqual(await destinos(), ['bia@teste.local']);

    await amb.sql('DELETE FROM avisos');
    await outro.ok('POST', `/api/paineis/${deAna.painel.id}/solicitacoes`, {});
    assert.deepEqual(await destinos(), [ADMIN.email]);
  });

  it('painel sem responsável ativo e registro de painel excluído ficam visíveis a todos', async () => {
    await amb.sql('DELETE FROM painel_responsaveis WHERE painelId = ?', deAna.painel.id);
    await bia.ok('GET', `/api/admin/verificacoes/${deAna.verificacao}`);
    await amb.sql('DELETE FROM avisos');
    await amb.sql('DELETE FROM solicitacoes WHERE usuarioId = ?', outro.usuario!.id);
    await outro.ok('POST', `/api/paineis/${deAna.painel.id}/solicitacoes`, {});
    assert.equal((await amb.sql("SELECT 1 FROM avisos WHERE canal = 'email'")).length, 2, 'sem responsável, avisa todos');

    await amb.sql('INSERT INTO painel_responsaveis (painelId, email) VALUES (?, ?)', deAna.painel.id, ADMIN.email);
    assert.equal((await bia.pedir('GET', `/api/admin/verificacoes/${deAna.verificacao}`)).status, 403);

    await ana.ok('DELETE', `/api/admin/paineis/${deAna.painel.id}`);
    await bia.ok('GET', `/api/admin/verificacoes/${deAna.verificacao}`);
    for (const rota of ['/api/admin/documentos', '/api/admin/certificados', '/api/admin/pdfs']) {
      assert.ok(JSON.stringify(await bia.ok('GET', rota)).includes(`"${deAna.painel.nome}"`), rota);
    }
  });

  it('atribuir ou retirar o painel vale na hora; sem painel, as listas ficam vazias', async () => {
    const { paineis } = await ana.ok('GET', '/api/admin/administradores');
    await definir(ana, (paineis as Array<{ id: number }>).map((p) => p.id));
    await ana.ok('GET', `/api/admin/verificacoes/${deBia.verificacao}`);
    await definir(bia, []);
    assert.equal((await bia.ok('GET', '/api/admin/resumo')).paineis, 0);
    assert.equal((await bia.ok('GET', '/api/admin/paineis')).paineis.length, 0);
    assert.equal((await bia.ok('GET', '/api/andamento')).total, 0);
    assert.equal((await bia.ok('GET', '/api/admin/acessos')).total, 0);
    assert.equal((await bia.pedir('GET', `/api/admin/verificacoes/${deBia.verificacao}`)).status, 403);
  });
});
