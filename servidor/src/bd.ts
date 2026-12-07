import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdirSync } from 'node:fs';
import { ESQUEMA } from './esquema.js';

/**
 * Acesso ao Postgres, com a mesma forma que o servidor já usava
 * (`prepare(sql).get/all/run`), só que assíncrona.
 *
 * Dois motores, escolhidos por `DATABASE_URL`:
 *  - `postgres://…`  → Neon, em produção (driver serverless, WebSocket);
 *  - `pglite:<pasta>` ou `pglite:memoria` (padrão) → Postgres embutido no
 *    processo, para desenvolvimento e testes: nenhum serviço para subir.
 *
 * O SQL escrito aqui usa `?` como marcador e identificadores em camelCase
 * sem aspas. O Postgres os põe em minúsculas; `traduzir` troca os marcadores
 * por `$n` e `normalizar` devolve às linhas os nomes em camelCase.
 */

export interface Linha {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  [coluna: string]: any;
}
export type Parametro = string | number | bigint | null;
export interface ResultadoEscrita {
  /** Linhas afetadas (INSERT, UPDATE ou DELETE). */
  changes: number;
}

interface Motor {
  consultar(sql: string, params: Parametro[]): Promise<{ rows: Linha[]; rowCount: number }>;
  executar(sql: string): Promise<void>;
  /** Roda `corpo` com uma conexão exclusiva, dentro de BEGIN/COMMIT. */
  transacao<T>(corpo: (c: Conexao) => Promise<T>): Promise<T>;
  automatico: boolean;
}
interface Conexao {
  consultar(sql: string, params: Parametro[]): Promise<{ rows: Linha[]; rowCount: number }>;
}

// ------------------------------------------------------------ tradução

/** Nomes em camelCase conhecidos: minúsculo → original. */
const nomes = new Map<string, string>();

function aprenderNomes(texto: string): void {
  for (const m of texto.matchAll(/\b[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)+\b/g)) {
    nomes.set(m[0].toLowerCase(), m[0]);
  }
}
aprenderNomes(ESQUEMA);

/** `?` → `$n`, fora de literais entre aspas simples; `INSERT OR IGNORE` vira `ON CONFLICT DO NOTHING`; `instr` vira `strpos`. */
function traduzir(sql: string): string {
  aprenderNomes(sql);
  let ignorar = false;
  if (/^\s*INSERT\s+OR\s+IGNORE\s+INTO/i.test(sql)) {
    sql = sql.replace(/INSERT\s+OR\s+IGNORE\s+INTO/i, 'INSERT INTO');
    ignorar = true;
  }
  sql = sql.replace(/\binstr\(/gi, 'strpos(');
  let saida = '';
  let n = 0;
  let emTexto = false;
  for (const c of sql) {
    if (c === "'") emTexto = !emTexto;
    saida += c === '?' && !emTexto ? `$${++n}` : c;
  }
  return ignorar ? `${saida.trimEnd().replace(/;$/, '')} ON CONFLICT DO NOTHING` : saida;
}

function normalizar(linhas: Linha[]): Linha[] {
  return linhas.map((l) => {
    const r: Linha = {};
    for (const k of Object.keys(l)) r[nomes.get(k) ?? k] = l[k];
    return r;
  });
}

/** Número que nenhuma coluna aceita (fração ou fora do BIGINT): a requisição responde 400. */
export class ErroParametro extends Error {}

/**
 * Todas as colunas numéricas do esquema são inteiras, e o Postgres recusa a
 * consulta inteira (erro 22P02, que virava 500) diante de "NaN" ou "1.5".
 *  - NaN e infinito (`Number('abc')` de um id inválido na URL) vão como NULL,
 *    como o SQLite fazia: a consulta não acha nada e a rota responde 404.
 *  - Fração ou inteiro grande demais é recusado. Nunca vira NULL em silêncio:
 *    um prazo calculado com fração viraria "sem prazo".
 */
function limpar(params: unknown[]): Parametro[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'number' && !Number.isSafeInteger(p)) {
      if (!Number.isFinite(p)) return null;
      throw new ErroParametro(`Número inválido para o banco: ${p}`);
    }
    return p as Parametro;
  });
}

/** Erro de chave única do Postgres (23505): outro pedido gravou o mesmo valor antes. */
export function violaUnicidade(erro: unknown): boolean {
  return typeof erro === 'object' && erro !== null && (erro as { code?: unknown }).code === '23505';
}

// ------------------------------------------------------------ motores

const inteiro = (v: string) => Number(v);

async function abrirPglite(destino: string): Promise<Motor> {
  // Só desenvolvimento e testes usam o PGlite: em produção ele nem é carregado.
  const { PGlite } = await import('@electric-sql/pglite');
  const pasta = destino === 'memoria' || destino === '' ? undefined : destino;
  if (pasta) mkdirSync(pasta, { recursive: true });
  const db = new PGlite(pasta, { parsers: { 20: inteiro, 1700: inteiro } });
  await db.waitReady;

  // Uma conexão só: as transações se enfileiram, e uma consulta avulsa espera
  // a transação aberta terminar, em vez de entrar no meio dela.
  let fila: Promise<unknown> = Promise.resolve();
  const exclusivo = <T>(trabalho: () => Promise<T>): Promise<T> => {
    const esta = fila.then(trabalho, trabalho);
    fila = esta.catch(() => undefined);
    return esta;
  };
  const consultar = async (sql: string, params: Parametro[]) => {
    const r = await db.query<Linha>(sql, params as unknown[]);
    // O PGlite não aceita trocar o parser de `numeric` (SUM de inteiros): converte aqui.
    for (const f of r.fields) {
      if (f.dataTypeID !== 1700) continue;
      for (const linha of r.rows) if (typeof linha[f.name] === 'string') linha[f.name] = Number(linha[f.name]);
    }
    return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
  };
  return {
    automatico: true,
    consultar: (sql, params) => exclusivo(() => consultar(sql, params)),
    executar: (sql) => exclusivo(async () => void (await db.exec(sql))),
    transacao: (corpo) =>
      exclusivo(async () => {
        await db.exec('BEGIN');
        try {
          const r = await corpo({ consultar });
          await db.exec('COMMIT');
          return r;
        } catch (erro) {
          await db.exec('ROLLBACK');
          throw erro;
        }
      }),
  };
}

async function abrirNeon(url: string): Promise<Motor> {
  const { Pool, types } = await import('@neondatabase/serverless');
  types.setTypeParser(20, inteiro);
  types.setTypeParser(1700, inteiro);
  const pool = new Pool({ connectionString: url, max: 5, idleTimeoutMillis: 5_000 });
  // O Neon encerra conexões ociosas quando o banco dorme. Sem este ouvinte, o
  // erro de uma conexão parada no pool derruba o processo inteiro.
  pool.on('error', (erro: Error) => console.error('Conexão ociosa do banco caiu', erro.message));
  // No Vercel, mantém a função viva até as conexões ociosas saírem do pool,
  // em vez de congelá-las abertas (voltariam mortas na próxima requisição).
  if (process.env.VERCEL) {
    const { attachDatabasePool } = await import('@vercel/functions');
    attachDatabasePool(pool);
  }
  return {
    automatico: false,
    consultar: async (sql, params) => {
      const r = await pool.query(sql, params);
      return { rows: r.rows as Linha[], rowCount: r.rowCount ?? r.rows.length };
    },
    executar: async (sql) => void (await pool.query(sql)),
    transacao: async (corpo) => {
      const cliente = await pool.connect();
      try {
        await cliente.query('BEGIN');
        const r = await corpo({
          consultar: async (sql, params) => {
            const x = await cliente.query(sql, params);
            return { rows: x.rows as Linha[], rowCount: x.rowCount ?? x.rows.length };
          },
        });
        await cliente.query('COMMIT');
        return r;
      } catch (erro) {
        await cliente.query('ROLLBACK').catch(() => undefined);
        throw erro;
      } finally {
        cliente.release();
      }
    },
  };
}

let motorPronto: Promise<Motor> | null = null;

function motor(): Promise<Motor> {
  motorPronto ??= (async () => {
    const url = process.env.DATABASE_URL?.trim() ?? 'pglite:memoria';
    const m = url.startsWith('pglite:')
      ? await abrirPglite(url.slice('pglite:'.length))
      : await abrirNeon(url);
    // Em dev e nos testes o esquema se aplica sozinho. Em produção ele vem do
    // `npm run migrar`: rodar DDL a cada partida a frio seria lento e disputaria
    // com outras instâncias.
    if (m.automatico || process.env.MIGRAR_AO_INICIAR === '1') await m.executar(ESQUEMA);
    return m;
  })();
  return motorPronto;
}

// ------------------------------------------------------------ transação

/** A conexão da transação em curso, para quem chama sem saber que há uma. */
const transacaoAtual = new AsyncLocalStorage<Conexao>();

async function consultar(sql: string, params: unknown[]) {
  const dentro = transacaoAtual.getStore();
  const r = dentro ? await dentro.consultar(sql, limpar(params)) : await (await motor()).consultar(sql, limpar(params));
  return { rows: normalizar(r.rows), rowCount: r.rowCount };
}

/**
 * Roda `corpo` numa transação. Tudo o que ele consultar por `banco` entra nela;
 * erro desfaz tudo. Chamada dentro de outra transação entra na que já existe.
 */
export async function emTransacao<T>(corpo: () => Promise<T>): Promise<T> {
  if (transacaoAtual.getStore()) return corpo();
  return (await motor()).transacao((c) => transacaoAtual.run(c, corpo));
}

/**
 * Roda `trabalho` fora de qualquer transação. Para tarefas de fundo
 * (temporizador, `waitUntil`): o contexto assíncrono as acompanha, e sem isto
 * elas usariam a conexão de uma transação que já terminou.
 */
export function foraDaTransacao<T>(trabalho: () => T): T {
  return transacaoAtual.exit(trabalho);
}

// ------------------------------------------------------------ interface

export interface Comando {
  get(...params: unknown[]): Promise<Linha | undefined>;
  all(...params: unknown[]): Promise<Linha[]>;
  run(...params: unknown[]): Promise<ResultadoEscrita>;
}

export const bd = {
  prepare(sql: string): Comando {
    const pronto = traduzir(sql);
    return {
      get: async (...p) => (await consultar(pronto, p)).rows[0],
      all: async (...p) => (await consultar(pronto, p)).rows,
      run: async (...p) => ({ changes: (await consultar(pronto, p)).rowCount }),
    };
  },
  /** Vários comandos de uma vez, sem parâmetros (DDL). */
  async exec(sql: string): Promise<void> {
    const dentro = transacaoAtual.getStore();
    if (dentro) await dentro.consultar(sql, []);
    else await (await motor()).executar(sql);
  },
};

/** Para os testes e para o `npm run migrar`: aplica o esquema explicitamente. */
export async function aplicarEsquema(): Promise<void> {
  await (await motor()).executar(ESQUEMA);
}
