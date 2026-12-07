import assert from 'node:assert/strict';
import { existsSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Cliente, entrarComoAdmin, novoMontador, novoUid, pdfFalso, sha256, subirServidor, type Ambiente } from './apoio.js';

/**
 * Envio direto de arquivo grande: o aparelho sobe o arquivo ao armazenamento e
 * chama a rota de sempre, sem corpo, com `X-Envio`. Aqui o armazenamento é o
 * disco (o Blob só existe no Vercel); o que se prova é a rota: dono do envio,
 * conferências, limpeza e erros.
 */

const SEGREDO = 'segredo-de-teste-com-mais-de-trinta-e-dois-caracteres';

describe('envio direto de arquivos grandes', () => {
  let amb: Ambiente;
  let admin: Cliente;
  let montador: Cliente;

  before(async () => {
    amb = await subirServidor({ CRON_SECRET: SEGREDO });
    admin = await entrarComoAdmin(amb.url);
    montador = await novoMontador(amb.url, admin, 'carlos@parceiro.local', 'Carlos Silva');
  });

  after(async () => {
    await amb?.encerrar();
  });

  /** Põe o arquivo onde o armazenamento em disco guarda os envios da conta. */
  function depositar(donoId: number, id: string, conteudo: Buffer): string {
    const pasta = join(amb.dados, 'envios');
    mkdirSync(pasta, { recursive: true });
    const caminho = join(pasta, `${donoId}-${id}`);
    writeFileSync(caminho, conteudo);
    return caminho;
  }

  /** PUT de um PDF arquivado sem corpo, citando o envio. */
  async function enviarPorEnvio(cliente: Cliente, uid: string, envio: string, conteudo: Buffer, hash = sha256(conteudo)) {
    const consulta = new URLSearchParams({
      empresa: 'Painéis Ação Ltda',
      projeto: 'Linha 3',
      titulo: 'Verificação de Montagem',
      nomeArquivo: 'PAINEIS-ACAO_LINHA-3_MONTAGEM.pdf',
      emitidoEm: String(Date.now()),
      sha256: hash,
    });
    const r = await fetch(`${amb.url}/api/pdfs/${uid}?${consulta}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${cliente.token}`, 'Content-Type': 'application/pdf', 'X-Envio': envio },
    });
    return { status: r.status, dados: (await r.json()) as Record<string, any> };
  }

  it('sem o Blob configurado, o envio direto informa que não está disponível', async () => {
    assert.deepEqual(await montador.ok('GET', '/api/envios/direto'), { disponivel: false });
    const r = await montador.pedir('POST', '/api/envios/token', {
      type: 'blob.generate-client-token',
      payload: { pathname: `envios/${montador.usuario!.id}/${novoUid()}` },
    });
    assert.equal(r.status, 501);
    assert.equal(r.dados.codigo, 'envio-direto-indisponivel');
  });

  it('exige sessão para o token e para consultar a disponibilidade', async () => {
    const anonimo = new Cliente(amb.url);
    assert.equal((await anonimo.pedir('GET', '/api/envios/direto')).status, 401);
    assert.equal((await anonimo.pedir('POST', '/api/envios/token', {})).status, 401);
  });

  it('aceita o arquivo citado por X-Envio, confere o SHA-256 e apaga o temporário', async () => {
    const conteudo = pdfFalso('arquivo grande ' + 'x'.repeat(2000));
    const envio = novoUid();
    const caminho = depositar(montador.usuario!.id, envio, conteudo);
    const uid = novoUid();
    const r = await enviarPorEnvio(montador, uid, envio, conteudo);
    assert.equal(r.status, 200, JSON.stringify(r.dados));
    assert.equal(existsSync(caminho), false, 'o temporário deve sumir depois do aceite');
    assert.equal(existsSync(join(amb.dados, 'midias', uid)), true, 'o arquivo definitivo deve existir');
  });

  it('a rota continua recusando hash errado e mantém o envio para nova tentativa', async () => {
    const conteudo = pdfFalso('outro arquivo ' + 'y'.repeat(2000));
    const envio = novoUid();
    const caminho = depositar(montador.usuario!.id, envio, conteudo);
    const r = await enviarPorEnvio(montador, novoUid(), envio, conteudo, sha256(Buffer.from('diferente')));
    assert.equal(r.status, 422);
    assert.equal(r.dados.codigo, 'hash-divergente');
    assert.equal(existsSync(caminho), true, 'recusado: o envio fica para tentar de novo');
  });

  it('não usa o envio de outra conta', async () => {
    const conteudo = pdfFalso('do admin ' + 'z'.repeat(2000));
    const envio = novoUid();
    depositar(admin.usuario!.id, envio, conteudo);
    const r = await enviarPorEnvio(montador, novoUid(), envio, conteudo);
    assert.equal(r.status, 404);
    assert.equal(r.dados.codigo, 'envio-ausente');
  });

  it('recusa envio inexistente e identificador malformado', async () => {
    const conteudo = pdfFalso('nada');
    assert.equal((await enviarPorEnvio(montador, novoUid(), novoUid(), conteudo)).status, 404);
    assert.equal((await enviarPorEnvio(montador, novoUid(), 'nao-e-um-uuid', conteudo)).status, 400);
  });

  it('o cron diário apaga envios com mais de um dia e mantém os recentes', async () => {
    const velho = depositar(montador.usuario!.id, novoUid(), Buffer.from('velho'));
    const recente = depositar(montador.usuario!.id, novoUid(), Buffer.from('recente'));
    const doisDiasAtras = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    utimesSync(velho, doisDiasAtras, doisDiasAtras);
    const r = await fetch(`${amb.url}/api/cron/diario`, { headers: { Authorization: `Bearer ${SEGREDO}` } });
    assert.equal(r.status, 200);
    assert.equal(existsSync(velho), false);
    assert.equal(existsSync(recente), true);
  });
});

describe('token do envio direto (com o Blob configurado)', () => {
  let amb: Ambiente;
  let montador: Cliente;
  const UUID = '11111111-2222-3333-4444-555555555555';

  // Token falso: a assinatura do token de cliente é local, não toca a rede.
  before(async () => {
    amb = await subirServidor({ BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_testestore_abcdefghijklmnop' });
    const admin = await entrarComoAdmin(amb.url);
    montador = await novoMontador(amb.url, admin, 'carlos@parceiro.local', 'Carlos Silva');
  });

  after(async () => {
    await amb?.encerrar();
  });

  const pedirToken = (pathname: unknown, type = 'blob.generate-client-token') =>
    montador.pedir('POST', '/api/envios/token', { type, payload: { pathname, clientPayload: null, multipart: false } });

  it('informa que o envio direto está disponível', async () => {
    assert.deepEqual(await montador.ok('GET', '/api/envios/direto'), { disponivel: true });
  });

  it('emite o token no formato que o SDK espera, preso ao caminho da própria conta', async () => {
    const r = await pedirToken(`envios/${montador.usuario!.id}/${UUID}`);
    assert.equal(r.status, 200);
    assert.equal(r.dados.type, 'blob.generate-client-token');
    const { getPayloadFromClientToken } = await import('@vercel/blob/client');
    const p = getPayloadFromClientToken(r.dados.clientToken);
    assert.equal(p.pathname, `envios/${montador.usuario!.id}/${UUID}`);
    assert.equal(p.allowOverwrite, false);
    assert.equal(p.addRandomSuffix, false);
    assert.equal(p.maximumSizeInBytes, 100 * 1024 * 1024 + 1024);
    const minutos = (p.validUntil - Date.now()) / 60_000;
    assert.ok(minutos > 55 && minutos <= 60, `validade inesperada: ${minutos} min`);
  });

  it('recusa caminho de outra conta, fora de envios/, com subpasta ou id inválido', async () => {
    const outro = montador.usuario!.id + 1;
    for (const pathname of [
      `envios/${outro}/${UUID}`,
      `midias/${UUID}`,
      `envios/${montador.usuario!.id}/${UUID}/extra`,
      `envios/${montador.usuario!.id}/nao-e-uuid`,
      `envios/${montador.usuario!.id}`,
      42,
    ]) {
      assert.equal((await pedirToken(pathname)).status, 400, `deveria recusar ${String(pathname)}`);
    }
    assert.equal((await pedirToken(`envios/${montador.usuario!.id}/${UUID}`, 'blob.upload-completed')).status, 400);
  });
});
