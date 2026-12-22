import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { ADMIN, Cliente, entrarComoAdmin, subirServidor, type Ambiente } from './apoio.js';

/** Painéis de cada administrador, definidos na aba Administradores. */
describe('painéis de que cada administrador é responsável', () => {
  let amb: Ambiente;
  let admin: Cliente;
  let outro: Cliente;
  let paineis: Array<{ id: number; nome: string }>;

  const EMAIL = 'beatriz@teste.local';
  const lerAdmin = async (email: string) => {
    const r = await admin.ok('GET', '/api/admin/administradores');
    return (r.administradores as Array<{ id: number; email: string; painelIds: number[] }>).find((a) => a.email === email)!;
  };
  const definir = (id: number, painelIds: unknown, quem = admin) =>
    quem.pedir('PUT', `/api/admin/administradores/${id}/paineis`, { painelIds });

  before(async () => {
    amb = await subirServidor();
    admin = await entrarComoAdmin(amb.url);
    outro = new Cliente(amb.url);
    const conta = { email: EMAIL, senha: 'senha-da-beatriz', nome: 'Beatriz Lima' };
    await outro.ok('POST', '/api/cadastro', { ...conta, perfil: 'admin' });
    const { pedidos } = await admin.ok('GET', '/api/admin/administradores');
    await admin.ok('POST', `/api/admin/pedidos-admin/${pedidos[0].id}/decisao`, { aprovar: true });
    const s = await outro.ok('POST', '/api/sessao', { ...conta, perfil: 'admin' });
    outro.token = s.token;
    outro.usuario = s.usuario;
    paineis = (await admin.ok('GET', '/api/admin/administradores')).paineis;
  });

  after(() => amb?.encerrar());

  it('atribui, mostra nas duas telas e registra no histórico', async () => {
    assert.deepEqual((await lerAdmin(EMAIL)).painelIds, []);
    const [a, b] = paineis;
    assert.equal((await definir(outro.usuario!.id, [a.id, b.id, a.id])).status, 200);
    assert.deepEqual((await lerAdmin(EMAIL)).painelIds, [a.id, b.id]);

    const lista = (await admin.ok('GET', '/api/admin/paineis')).paineis as Array<{ id: number; responsaveis: string[] }>;
    assert.deepEqual(lista.find((p) => p.id === a.id)!.responsaveis, [ADMIN.email, EMAIL]);

    // Gravar o que já valia não cria linha no histórico.
    assert.equal((await definir(outro.usuario!.id, [a.id, b.id])).status, 200);
    const { registros } = await admin.ok('GET', '/api/admin/auditoria?tipo=contas');
    const linhas = (registros as Array<{ acao: string; detalhe: string }>).filter((r) => /alterou os painéis/.test(r.acao));
    assert.equal(linhas.length, 1);
    assert.equal(linhas[0].detalhe, `passa a ser responsável por: ${a.nome}, ${b.nome}`);
  });

  it('qualquer administrador altera, inclusive os próprios painéis', async () => {
    const c = paineis[2];
    const meus = (await lerAdmin(EMAIL)).painelIds;
    assert.equal((await definir(outro.usuario!.id, [...meus, c.id], outro)).status, 200);
    assert.ok((await lerAdmin(EMAIL)).painelIds.includes(c.id));
    assert.equal((await definir(outro.usuario!.id, meus, outro)).status, 200);
  });

  it('não deixa painel sem responsável, e nada muda na recusa', async () => {
    const antes = (await lerAdmin(ADMIN.email)).painelIds;
    const r = await definir(admin.usuario!.id, []);
    assert.equal(r.status, 409);
    assert.equal(r.dados.codigo, 'unico-responsavel');
    assert.match(r.dados.erro, new RegExp(paineis[2].nome));
    assert.doesNotMatch(r.dados.erro, new RegExp(`${paineis[0].nome}[,.]`), 'o painel com outro responsável não entra na lista');
    assert.deepEqual((await lerAdmin(ADMIN.email)).painelIds, antes);
  });

  it('recusa entrada inválida, painel e conta que não servem, e quem não é administrador', async () => {
    const id = outro.usuario!.id;
    assert.equal((await definir(id, 'todos')).status, 400);
    assert.equal((await definir(id, [1.5])).status, 400);
    assert.equal((await definir(id, [999999])).status, 404);
    assert.equal((await definir(999999, [])).status, 404);

    const montador = new Cliente(amb.url);
    const m = await montador.ok('POST', '/api/cadastro', { email: 'm@teste.local', senha: 'senha-do-montador', nome: 'Montador' });
    montador.token = m.token;
    assert.equal((await definir(m.usuario.id, [paineis[0].id])).status, 404, 'montador não é responsável');
    assert.equal((await definir(id, [], montador)).status, 403);
  });

  it('único responsável não é removido, desativado nem excluído antes de haver outro', async () => {
    const id = outro.usuario!.id;
    const [a] = paineis;
    const doAdmin = (await lerAdmin(ADMIN.email)).painelIds;
    await definir(admin.usuario!.id, doAdmin.filter((p) => p !== a.id));

    for (const [metodo, rota] of [
      ['DELETE', `/api/admin/administradores/${id}`],
      ['POST', `/api/admin/contas/${id}/desativar`],
      ['DELETE', `/api/admin/contas/${id}`],
    ]) {
      const r = await admin.pedir(metodo, rota, metodo === 'POST' ? {} : undefined);
      assert.equal(r.status, 409, `${metodo} ${rota}`);
      assert.match(r.dados.erro, new RegExp(a.nome));
    }

    await admin.ok('PUT', `/api/admin/administradores/${admin.usuario!.id}/paineis`, { painelIds: doAdmin });
    await admin.ok('POST', `/api/admin/contas/${id}/desativar`, {});

    // Desativada, não vale como responsável nem recebe painel novo.
    assert.equal((await definir(admin.usuario!.id, [])).status, 409);
    assert.equal((await definir(id, paineis.map((p) => p.id))).status, 400);
    await admin.ok('DELETE', `/api/admin/contas/${id}`);
  });

  it('duas retiradas ao mesmo tempo nunca deixam o painel descoberto', async () => {
    const novo = new Cliente(amb.url);
    const conta = { email: 'caio@teste.local', senha: 'senha-do-caio', nome: 'Caio Reis' };
    await novo.ok('POST', '/api/cadastro', { ...conta, perfil: 'admin' });
    const { pedidos } = await admin.ok('GET', '/api/admin/administradores');
    await admin.ok('POST', `/api/admin/pedidos-admin/${pedidos[0].id}/decisao`, { aprovar: true });
    const { id } = await lerAdmin(conta.email);
    const todos = paineis.map((p) => p.id);
    await admin.ok('PUT', `/api/admin/administradores/${id}/paineis`, { painelIds: todos });

    const r = await Promise.all([definir(id, []), definir(admin.usuario!.id, [])]);
    assert.deepEqual(r.map((x) => x.status).sort(), [200, 409]);
  });
});
