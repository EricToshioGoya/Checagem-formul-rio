import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Cliente, entrarComoAdmin, novoMontador, subirServidor, type Ambiente } from './apoio.js';

/**
 * Identificadores inválidos no caminho (`/api/.../abc`, `1.5`, número enorme).
 *
 * O SQLite comparava qualquer valor e simplesmente não achava a linha (404).
 * O Postgres recusa "NaN" ou "1.5" numa coluna BIGINT com erro de sintaxe, e
 * esse erro virava 500. Toda rota com `:param` precisa responder 4xx.
 */

/** Rotas com `:param`, de qualquer método, lidas do próprio código do servidor. */
function rotasComParametro(): Array<{ metodo: string; caminho: string }> {
  const pasta = join(import.meta.dirname, '..', 'src');
  const rotas = new Map<string, { metodo: string; caminho: string }>();
  for (const arquivo of readdirSync(pasta).filter((n) => n.endsWith('.ts'))) {
    const texto = readFileSync(join(pasta, arquivo), 'utf8');
    for (const m of texto.matchAll(/'(GET|POST|PUT|PATCH|DELETE) (\/api\/[^']*:[^']*)'/g)) {
      rotas.set(`${m[1]} ${m[2]}`, { metodo: m[1], caminho: m[2] });
    }
  }
  return [...rotas.values()];
}

const INVALIDOS = ['abc', '1.5', '99999999999999999999', '-1'];

describe('identificadores inválidos no caminho não derrubam o servidor', () => {
  let amb: Ambiente;
  let admin: Cliente;
  let montador: Cliente;

  before(async () => {
    amb = await subirServidor();
    admin = await entrarComoAdmin(amb.url);
    montador = await novoMontador(amb.url, admin, 'carlos@parceiro.local', 'Carlos Silva');
  });

  after(async () => {
    await amb?.encerrar();
  });

  it('nenhuma rota com parâmetro responde 500', async () => {
    const rotas = rotasComParametro();
    assert.ok(rotas.length > 10, 'as rotas com parâmetro deviam ter sido encontradas');
    const falhas: string[] = [];
    for (const { metodo, caminho } of rotas) {
      for (const valor of INVALIDOS) {
        const url = caminho.replace(/:[A-Za-z]+/g, valor);
        for (const [quem, cliente] of [['admin', admin], ['montador', montador]] as const) {
          const comCorpo = metodo !== 'GET' && metodo !== 'DELETE';
          // Só o status importa: rotas de arquivo nem sempre respondem JSON.
          const r = await fetch(amb.url + url, {
            method: metodo,
            headers: {
              Authorization: `Bearer ${cliente.token}`,
              ...(comCorpo ? { 'Content-Type': 'application/json' } : {}),
            },
            body: comCorpo ? '{}' : undefined,
          });
          const texto = await r.text();
          if (r.status >= 500) falhas.push(`${quem} ${metodo} ${url} → ${r.status} ${texto.slice(0, 200)}`);
        }
      }
    }
    assert.deepEqual(falhas, [], `\n${falhas.join('\n')}`);
  });

  it('filtro de painel inválido na consulta não derruba as listas', async () => {
    for (const rota of ['/api/admin/acessos', '/api/admin/verificacoes', '/api/admin/certificacoes', '/api/admin/documentos']) {
      const r = await admin.pedir('GET', `${rota}?painel=1.5`);
      assert.ok(r.status < 500, `${rota}?painel=1.5 → ${r.status} ${JSON.stringify(r.dados)}`);
    }
  });
});
