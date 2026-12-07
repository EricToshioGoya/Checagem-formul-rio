import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';

/**
 * Fila de avisos e erros do Postgres, testados no próprio processo (PGlite em
 * memória), sem servidor HTTP no meio.
 *
 *  - No Vercel várias instâncias processam a fila ao mesmo tempo: cada aviso
 *    sai uma vez só, e um aviso criado durante uma passada em curso não espera
 *    a próxima (que lá é o cron do dia seguinte).
 *  - O e-mail repetido no cadastro é reconhecido pelo código do Postgres, e
 *    não pelo texto do erro do SQLite.
 */

process.env.DATABASE_URL = 'pglite:memoria';
process.env.AVISO_WEBHOOK_FORMATO = 'json';
delete process.env.SMTP_HOST;
delete process.env.VERCEL;

/** Webhook de mentira: guarda os assuntos e segura a primeira resposta. */
let recebidos: string[] = [];
let segurarPrimeiro: (() => void) | null = null;
let servidor: Server;

describe('fila de avisos no Postgres', () => {
  let avisos: typeof import('../src/avisos.js');
  let bd: typeof import('../src/bd.js');

  before(async () => {
    servidor = createServer((req, res) => {
      let corpo = '';
      req.on('data', (c) => (corpo += c));
      req.on('end', () => {
        recebidos.push((JSON.parse(corpo) as { assunto: string }).assunto);
        const responder = () => res.writeHead(200).end('ok');
        if (segurarPrimeiro === null) responder();
        else {
          const liberar = segurarPrimeiro;
          segurarPrimeiro = null;
          // Responde só quando o teste mandar: a passada fica "em curso".
          void new Promise<void>((r) => (liberarPrimeiro = r)).then(() => {
            responder();
            liberar();
          });
        }
      });
    });
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
    process.env.AVISO_WEBHOOK_URL = `http://127.0.0.1:${(servidor.address() as AddressInfo).port}/gancho`;
    bd = await import('../src/bd.js');
    avisos = await import('../src/avisos.js');
    await bd.aplicarEsquema();
  });

  after(() => servidor?.close());

  let liberarPrimeiro: () => void = () => undefined;

  const enfileirar = (assunto: string) =>
    bd.bd
      .prepare('INSERT INTO avisos (canal, destino, assunto, texto, criadoEm, proximaEm) VALUES (?, ?, ?, ?, ?, ?)')
      .run('webhook', 'webhook', assunto, 'texto', Date.now(), Date.now());

  it('duas passadas ao mesmo tempo enviam cada aviso uma vez só', async () => {
    recebidos = [];
    for (let i = 0; i < 25; i++) await enfileirar(`aviso ${i}`);
    await Promise.all([avisos.processarFila(), avisos.processarFila(), avisos.processarFila()]);
    assert.equal(recebidos.length, 25, `recebidos: ${recebidos.length}`);
    assert.equal(new Set(recebidos).size, 25, 'algum aviso saiu em dobro');
    const [{ n }] = await bd.bd.prepare('SELECT COUNT(*) AS n FROM avisos WHERE enviadoEm IS NULL').all();
    assert.equal(Number(n), 0);
  });

  it('aviso criado durante uma passada em curso sai sem esperar a próxima', async () => {
    recebidos = [];
    let primeiroTerminou = false;
    segurarPrimeiro = () => (primeiroTerminou = true);
    await enfileirar('primeiro');
    const passadaLenta = avisos.processarFila();
    // Espera o primeiro chegar ao webhook (a passada está parada nele).
    while (recebidos.length === 0) await new Promise((r) => setTimeout(r, 10));

    await enfileirar('segundo');
    await avisos.processarFila();
    assert.ok(recebidos.includes('segundo'), 'o segundo aviso ficou parado na fila');
    assert.equal(primeiroTerminou, false, 'o segundo devia sair com o primeiro ainda em curso');

    liberarPrimeiro();
    await passadaLenta;
    assert.deepEqual([...recebidos].sort(), ['primeiro', 'segundo']);
  });

  it('erro de chave única é reconhecido pelo código do Postgres', async () => {
    const inserir = bd.bd.prepare('INSERT INTO usuarios (email, nome, senha, criadoEm, papel) VALUES (?, ?, ?, ?, ?)');
    await inserir.run('dup@teste.local', 'A', 'x', Date.now(), 'montador');
    const erro = await inserir.run('dup@teste.local', 'B', 'x', Date.now(), 'montador').then(
      () => null,
      (e: unknown) => e,
    );
    assert.ok(erro, 'a segunda gravação devia falhar');
    assert.equal(bd.violaUnicidade(erro), true);
    assert.equal(bd.violaUnicidade(new Error('UNIQUE constraint failed')), false);
  });

  it('NaN de um id inválido não acha nada; fração e número enorme são recusados, nunca viram NULL', async () => {
    const buscar = bd.bd.prepare('SELECT id FROM usuarios WHERE id = ?');
    for (const id of [Number('abc'), Infinity]) {
      assert.equal(await buscar.get(id), undefined, `id ${id}`);
    }
    for (const id of [1.5, 1e20]) {
      await assert.rejects(buscar.get(id), bd.ErroParametro, `id ${id}`);
    }
  });

  it('tarefa de fundo agendada numa transação não usa a conexão dela', async () => {
    recebidos = [];
    await bd.emTransacao(async () => {
      await enfileirar('de dentro da transação');
      avisos.agendarEnvio(0);
    });
    const limite = Date.now() + 5_000;
    while (!recebidos.includes('de dentro da transação') && Date.now() < limite) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.deepEqual(recebidos, ['de dentro da transação']);
  });
});
