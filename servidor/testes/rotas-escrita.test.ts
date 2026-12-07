import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import {
  ADMIN,
  Cliente,
  entrarComoAdmin,
  jpegFalso,
  novoMontador,
  novoUid,
  painelPorSlug,
  primeiraEtapa,
  subirServidor,
  type Ambiente,
  type PainelDeTeste,
} from './apoio.js';

/**
 * Rotas de escrita que nenhum outro teste chegava a executar até o fim: o SQL
 * delas nunca tinha rodado no Postgres. Cada passo exige sucesso e confere o
 * efeito no banco.
 */

describe('rotas de escrita da administração e do montador', () => {
  let amb: Ambiente;
  let admin: Cliente;
  let montador: Cliente;
  let gancho: Server;
  const avisosRecebidos: string[] = [];

  before(async () => {
    gancho = createServer((req, res) => {
      let corpo = '';
      req.on('data', (c) => (corpo += c));
      req.on('end', () => {
        avisosRecebidos.push((JSON.parse(corpo) as { assunto: string }).assunto);
        res.writeHead(200).end('ok');
      });
    });
    await new Promise<void>((r) => gancho.listen(0, '127.0.0.1', r));
    amb = await subirServidor({
      // Como no Vercel: o processo em UTC.
      TZ: 'UTC',
      AVISO_WEBHOOK_URL: `http://127.0.0.1:${(gancho.address() as AddressInfo).port}/gancho`,
      AVISO_WEBHOOK_FORMATO: 'json',
    });
    admin = await entrarComoAdmin(amb.url);
    montador = await novoMontador(amb.url, admin, 'carlos@parceiro.local', 'Carlos Silva');
  });

  after(async () => {
    await amb?.encerrar();
    gancho?.close();
  });

  it('painel novo, tipo de checklist criado, renomeado e excluído', async () => {
    const painel = await admin.ok('POST', '/api/admin/paineis', {
      nome: 'Painel de Teste',
      descricao: 'Criado pelo teste',
      responsaveis: [ADMIN.email],
    });
    assert.ok(Number.isInteger(painel.id));

    const { tipo } = await admin.ok('POST', '/api/admin/tipos-checklist', { rotulo: 'Comissionamento' });
    assert.equal(tipo.id, 'comissionamento');
    // Regra de negócio responde 400, e não 500 (a rejeição escapava do try).
    const repetido = await admin.pedir('POST', '/api/admin/tipos-checklist', { rotulo: 'comissionamento' });
    assert.equal(repetido.status, 400, JSON.stringify(repetido.dados));
    assert.match(repetido.dados.erro, /Já existe um tipo/);

    await admin.ok('PUT', `/api/admin/tipos-checklist/${tipo.id}`, { rotulo: 'Comissionamento final' });

    const { formulario } = await admin.ok('POST', `/api/admin/paineis/${painel.id}/formularios`, { tipo: tipo.id });
    const { definicao } = await admin.ok('GET', `/api/admin/formularios/${formulario.id}`);
    assert.equal(definicao.tipo, tipo.id);
    assert.equal(definicao.nome, 'Checklist de Comissionamento final — Painel de Teste');

    const emUso = await admin.pedir('DELETE', `/api/admin/tipos-checklist/${tipo.id}`);
    assert.equal(emUso.status, 400, JSON.stringify(emUso.dados));

    await admin.ok('DELETE', `/api/admin/paineis/${painel.id}`);
    const [{ n }] = await amb.sql('SELECT COUNT(*) AS n FROM formularios WHERE painelId = ?', painel.id);
    assert.equal(Number(n), 0, 'os checklists do painel saem em cascata');
    await admin.ok('DELETE', `/api/admin/tipos-checklist/${tipo.id}`);
    assert.equal((await amb.sql('SELECT id FROM tipos_checklist WHERE id = ?', tipo.id)).length, 0);
  });

  it('pedido para ser administrador: pedir, aprovar e retirar o papel', async () => {
    const r = await montador.ok('POST', '/api/pedidos-admin', { email: 'carlos@parceiro.local', senha: 'senha-do-montador' });
    assert.equal(r.pedidoAdmin, 'pendente');
    const { pedidos } = await admin.ok('GET', '/api/admin/administradores');
    const pedido = (pedidos as Array<{ id: number; usuario: { email: string } }>).find((p) => p.usuario.email === 'carlos@parceiro.local');
    assert.ok(pedido, 'o pedido devia aparecer na lista');

    await admin.ok('POST', `/api/admin/pedidos-admin/${pedido.id}/decisao`, { aprovar: true });
    const [promovido] = await amb.sql('SELECT papel FROM usuarios WHERE id = ?', montador.usuario!.id);
    assert.equal(promovido.papel, 'admin');

    await admin.ok('DELETE', `/api/admin/administradores/${montador.usuario!.id}`);
    const [rebaixado] = await amb.sql('SELECT papel FROM usuarios WHERE id = ?', montador.usuario!.id);
    assert.equal(rebaixado.papel, 'montador');
  });

  it('acesso: prazo em fração de hora, consulta por conta, revogar e excluir', async () => {
    const [acesso] = await amb.sql(
      "SELECT id FROM solicitacoes WHERE usuarioId = ? AND status = 'aprovada' ORDER BY id LIMIT 1",
      montador.usuario!.id,
    );
    const antes = Date.now();
    const r = await admin.ok('PUT', `/api/admin/acessos/${acesso.id}`, { validade: { tipo: 'horas', horas: 0.1 } });
    // 0,1 h não dá número inteiro de milissegundos sem arredondar: o prazo tem de ficar gravado.
    const [gravado] = await amb.sql('SELECT expiraEm FROM solicitacoes WHERE id = ?', acesso.id);
    assert.ok(Number(gravado.expiraEm) >= antes + 359_000, `prazo gravado: ${gravado.expiraEm}`);
    assert.equal(Number(gravado.expiraEm), r.expiraEm);

    // Prazo com data marcada: o histórico mostra a hora de Brasília, mesmo com o servidor em UTC (Vercel).
    await admin.ok('PUT', `/api/admin/acessos/${acesso.id}`, { validade: { tipo: 'ate', ate: Date.UTC(2030, 0, 15, 15, 30) } });
    const [registro] = await amb.sql(
      "SELECT detalhe FROM auditoria WHERE alvoTipo = 'acesso' AND detalhe LIKE '%2030%' ORDER BY id DESC LIMIT 1",
    );
    assert.ok(registro, 'o histórico devia registrar o novo prazo');
    assert.match(String(registro.detalhe), /15\/01\/2030,? 12:30/);

    const porConta = await admin.ok('GET', `/api/admin/usuarios/${montador.usuario!.id}/acessos`);
    assert.ok(JSON.stringify(porConta).includes(String(acesso.id)));

    await admin.ok('POST', `/api/admin/acessos/${acesso.id}/revogar`, {});
    const [revogado] = await amb.sql('SELECT status FROM solicitacoes WHERE id = ?', acesso.id);
    assert.equal(revogado.status, 'revogada');

    await admin.ok('DELETE', `/api/admin/acessos/${acesso.id}`);
    assert.equal((await amb.sql('SELECT id FROM solicitacoes WHERE id = ?', acesso.id)).length, 0);
  });

  describe('projeto sincronizado', () => {
    let painel: PainelDeTeste;
    const projetoUid = novoUid();
    const foto = novoUid();
    const bytes = jpegFalso('foto do projeto');

    before(async () => {
      painel = await painelPorSlug(montador, 'system-pro-e-power');
    });

    it('sobe, lê de volta, aparece no andamento e é excluído', async () => {
      const formId = painel.formularios[0].id;
      const etapa = primeiraEtapa(painel.formularios[0].definicao);
      const tag = novoUid();
      const agora = Date.now();
      const documento = {
        projeto: { empresa: 'Parceiro X', nomeProjeto: 'Linha 9', operador: 'Carlos', painelSlug: painel.slug, criadoEm: agora, atualizadoEm: agora },
        tags: [{ uid: tag, nome: 'QGBT-09', ordem: 0, formIds: [formId] }],
        preenchimentos: [
          { tagUid: tag, formId, formRevisao: 'rev00', cabecalho: {}, respostas: { [etapa]: { valor: true } }, atualizadoEm: agora },
        ],
        midias: [
          { uid: foto, tagUid: tag, formId, etapaId: etapa, mime: 'image/jpeg', largura: 10, altura: 10, tamanho: bytes.length, criadoEm: agora, ordem: 0 },
        ],
      };
      const sync = await montador.ok('PUT', `/api/sync/projetos/${projetoUid}`, { versaoBase: 0, painelId: painel.id, documento });
      assert.deepEqual(sync.faltando, [foto]);
      assert.equal((await montador.enviarArquivo(`/api/sync/midias/${foto}?projeto=${projetoUid}`, bytes, 'image/jpeg')).status, 200);

      const lido = await montador.ok('GET', `/api/sync/projetos/${projetoUid}`);
      assert.equal(JSON.stringify(lido).includes('Linha 9'), true);
      const baixada = await montador.baixar(`/api/sync/midias/${foto}`);
      assert.equal(baixada.status, 200);
      assert.ok(baixada.bytes.equals(bytes));

      const andamento = await admin.ok('GET', `/api/andamento/${montador.usuario!.id}/${projetoUid}`);
      assert.equal(andamento.tags[0].nome, 'QGBT-09');
      assert.ok(andamento.tags[0].checklists[0].tipo, 'o rótulo do tipo vem preenchido');

      await montador.ok('DELETE', `/api/sync/projetos/${projetoUid}`);
      assert.equal((await montador.pedir('GET', `/api/sync/projetos/${projetoUid}`)).status, 404);
    });
  });

  it('imagem de apoio: a administração envia, o montador baixa', async () => {
    const uid = novoUid();
    const bytes = jpegFalso('imagem de apoio');
    const r = await admin.enviarArquivo(`/api/admin/apoio/${uid}`, bytes, 'image/jpeg');
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    const baixada = await montador.baixar(`/api/apoio/${uid}`);
    assert.equal(baixada.status, 200);
    assert.ok(baixada.bytes.equals(bytes));
  });

  it('aviso de teste chega ao webhook na mesma requisição', async () => {
    await admin.ok('POST', '/api/admin/sistema/aviso-teste', {});
    assert.ok(avisosRecebidos.includes('Aviso de teste — Verificação de Montagem'), JSON.stringify(avisosRecebidos));
    const [{ n }] = await amb.sql('SELECT COUNT(*) AS n FROM avisos WHERE enviadoEm IS NULL');
    assert.equal(Number(n), 0);
  });

  it('conta: desativar, reativar e prévia da exclusão', async () => {
    const id = montador.usuario!.id;
    await admin.ok('POST', `/api/admin/contas/${id}/desativar`, {});
    assert.equal(Number((await amb.sql('SELECT ativo FROM usuarios WHERE id = ?', id))[0].ativo), 0);
    await admin.ok('POST', `/api/admin/contas/${id}/reativar`, {});
    assert.equal(Number((await amb.sql('SELECT ativo FROM usuarios WHERE id = ?', id))[0].ativo), 1);
    const previa = await admin.ok('GET', `/api/admin/contas/${id}/exclusao`);
    assert.ok(previa && typeof previa === 'object');
  });

  it('sair encerra a sessão', async () => {
    const c = new Cliente(amb.url);
    const s = await c.ok('POST', '/api/sessao', { email: 'carlos@parceiro.local', senha: 'senha-do-montador', perfil: 'montador' });
    c.token = s.token;
    await c.ok('DELETE', '/api/sessao');
    assert.equal((await c.pedir('GET', '/api/sessao')).status, 401);
  });
});
