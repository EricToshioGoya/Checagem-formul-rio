import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { ADMIN, Cliente, entrarComoAdmin, subirServidor, type Ambiente } from './apoio.js';

/**
 * Pontos que mudaram para rodar no Vercel: o freio de tentativas de login
 * fica no banco (instâncias diferentes dividem a contagem) e a manutenção
 * diária entra por uma rota de cron protegida por segredo.
 */

const SEGREDO = 'segredo-de-teste-com-mais-de-trinta-e-dois-caracteres';

describe('freio de login no banco e rota de cron', () => {
  let amb: Ambiente;
  let c: Cliente;

  before(async () => {
    amb = await subirServidor({ CRON_SECRET: SEGREDO });
    await entrarComoAdmin(amb.url);
    c = new Cliente(amb.url);
  });

  after(async () => {
    await amb?.encerrar();
  });

  const entrar = (senha: string) =>
    c.pedir('POST', '/api/sessao', { email: ADMIN.email, senha, perfil: 'admin' });

  it('bloqueia na 6ª senha errada, mesmo com a senha certa depois', async () => {
    for (let i = 0; i < 5; i++) assert.equal((await entrar('senha-errada-123')).status, 401);
    const r = await entrar(ADMIN.senha);
    assert.equal(r.status, 429);
    assert.equal(r.dados.codigo, 'bloqueado');
  });

  it('a contagem fica na tabela, não na memória', async () => {
    const [linha] = await amb.sql('SELECT n FROM tentativas_login');
    assert.equal(Number(linha.n), 5);
  });

  it('zera quando a janela passa e o acesso volta', async () => {
    await amb.sql('UPDATE tentativas_login SET ate = 1');
    assert.equal((await entrar(ADMIN.senha)).status, 200);
    assert.equal((await amb.sql('SELECT n FROM tentativas_login')).length, 0);
  });

  it('o cron recusa chamada sem segredo ou com segredo errado', async () => {
    const sem = await fetch(`${amb.url}/api/cron/diario`);
    assert.equal(sem.status, 401);
    const errado = await fetch(`${amb.url}/api/cron/diario`, { headers: { Authorization: 'Bearer outro-segredo' } });
    assert.equal(errado.status, 401);
  });

  it('o cron com o segredo certo faz a faxina e apaga tentativas vencidas', async () => {
    await amb.sql("INSERT INTO tentativas_login (chave, n, ate) VALUES ('velha|1.1.1.1', 3, 1)");
    const r = await fetch(`${amb.url}/api/cron/diario`, { headers: { Authorization: `Bearer ${SEGREDO}` } });
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true });
    assert.equal((await amb.sql("SELECT 1 FROM tentativas_login WHERE chave = 'velha|1.1.1.1'")).length, 0);
  });
});

describe('cron sem CRON_SECRET configurado', () => {
  let amb: Ambiente;
  before(async () => {
    amb = await subirServidor({ CRON_SECRET: '' });
  });
  after(async () => {
    await amb?.encerrar();
  });

  it('nunca executa', async () => {
    const r = await fetch(`${amb.url}/api/cron/diario`, { headers: { Authorization: 'Bearer ' } });
    assert.equal(r.status, 401);
  });
});
