import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Cliente, entrarComoAdmin, novoMontador, subirServidor, type Ambiente } from './apoio.js';

/**
 * Fumaça das telas: toda rota GET sem parâmetro no caminho, com dados de
 * verdade no banco (pedido pendente, acesso com prazo, acesso sem prazo).
 *
 * Nasceu de um erro que só o Postgres acusa: SQL herdado do SQLite que usa o
 * apelido de uma coluna dentro de uma expressão do ORDER BY. A consulta só
 * roda quando há linhas, então os testes com banco vazio não a pegavam.
 */

/** Rotas GET sem `:param`, lidas do próprio código do servidor. */
function rotasGetSemParametro(): string[] {
  const pasta = join(import.meta.dirname, '..', 'src');
  const rotas = new Set<string>();
  for (const arquivo of readdirSync(pasta).filter((n) => n.endsWith('.ts'))) {
    for (const m of readFileSync(join(pasta, arquivo), 'utf8').matchAll(/'GET (\/api\/[^':]*)'/g)) rotas.add(m[1]);
  }
  rotas.delete('/api/cron/diario'); // exige o segredo do cron, coberto em outro teste
  return [...rotas].sort();
}

/** Variações de consulta das listas: filtros e busca exercitam outros ramos do SQL. */
const VARIACOES: Record<string, string[]> = {
  '/api/admin/acessos': ['', '?filtro=ativos', '?filtro=vencendo', '?filtro=pendentes', '?filtro=encerrados', '?busca=a', '?painel=1'],
  '/api/admin/contas': ['', '?filtro=ativas', '?filtro=desativadas', '?filtro=admins', '?busca=a'],
  '/api/admin/auditoria': ['', '?tipo=acessos', '?tipo=contas', '?busca=a'],
  '/api/admin/certificacoes': ['', '?estado=enviada', '?estado=aprovada', '?estado=emitida'],
  '/api/admin/verificacoes': ['', '?estado=todas', '?estado=aprovada'],
  '/api/admin/pdfs': ['', '?busca=linha'],
  '/api/admin/documentos': ['', '?busca=linha'],
  '/api/admin/certificados': ['', '?busca=a'],
};

describe('fumaça das rotas de leitura com dados no banco', () => {
  let amb: Ambiente;
  let admin: Cliente;
  let montador: Cliente;

  before(async () => {
    amb = await subirServidor();
    admin = await entrarComoAdmin(amb.url);
    // Acesso sem prazo (peso 2).
    montador = await novoMontador(amb.url, admin, 'carlos@parceiro.local', 'Carlos Silva');
    const { paineis } = await admin.ok('GET', '/api/admin/paineis');
    const ids = (paineis as Array<{ id: number }>).map((p) => p.id);

    // Acesso com prazo (peso 1): o ramo que quebrava no Postgres.
    const temporario = new Cliente(amb.url);
    const t = await temporario.ok('POST', '/api/cadastro', { email: 'ana@parceiro.local', senha: 'senha-do-montador', nome: 'Ana Souza' });
    await admin.ok('POST', '/api/admin/acessos', { usuarioId: t.usuario.id, painelIds: ids, validade: { tipo: 'horas', horas: 24 } });

    // Pedido pendente (peso 0).
    const pendente = new Cliente(amb.url);
    const p = await pendente.ok('POST', '/api/cadastro', { email: 'bia@parceiro.local', senha: 'senha-do-montador', nome: 'Bia Lima' });
    pendente.token = p.token;
    await pendente.ok('POST', `/api/paineis/${ids[0]}/solicitacoes`, { mensagem: 'Preciso para a linha 3.' });
  });

  after(async () => {
    await amb?.encerrar();
  });

  it('a lista de acessos traz as três contas, na ordem pendente → com prazo → sem prazo', async () => {
    const r = await admin.ok('GET', '/api/admin/acessos?pagina=1&porPagina=25');
    const emails = JSON.stringify(r);
    for (const email of ['bia@parceiro.local', 'ana@parceiro.local', 'carlos@parceiro.local']) {
      assert.ok(emails.includes(email), `faltou ${email} na lista`);
    }
    const posicao = (e: string) => emails.indexOf(e);
    assert.ok(posicao('bia@parceiro.local') < posicao('ana@parceiro.local'), 'pendente vem antes do acesso com prazo');
    assert.ok(posicao('ana@parceiro.local') < posicao('carlos@parceiro.local'), 'acesso com prazo vem antes do sem prazo');
  });

  it('nenhuma rota GET responde 500, para administrador e montador', async () => {
    const falhas: string[] = [];
    for (const rota of rotasGetSemParametro()) {
      for (const consulta of VARIACOES[rota] ?? ['']) {
        for (const [quem, cliente] of [['admin', admin], ['montador', montador]] as const) {
          const r = await cliente.pedir('GET', rota + consulta);
          if (r.status >= 500) falhas.push(`${quem} GET ${rota}${consulta} → ${r.status} ${JSON.stringify(r.dados)}`);
        }
      }
    }
    assert.deepEqual(falhas, [], `\n${falhas.join('\n')}\n${amb.saida().split('\n').filter((l) => /error|erro/i.test(l)).slice(-10).join('\n')}`);
  });
});
