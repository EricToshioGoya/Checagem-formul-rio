import {
  PADRAO_ID_TIPO,
  registrarTiposChecklist,
  slugDoTipo,
  TIPO_CHECKLIST_PADRAO,
  TIPOS_CHECKLIST,
  type TipoChecklistApi,
} from '../../compartilhado/tiposChecklist.js';
import { banco } from './banco.js';

/**
 * Tipos de checklist cadastrados: montagem e rotina de fábrica, mais os que a
 * administração cria com o nome que quiser ("Comissionamento", "Inspeção
 * final"…). Valem para todos os painéis.
 */

export interface TipoChecklistAdmin extends TipoChecklistApi {
  /** Quantos checklists usam o tipo; com algum, o tipo não pode ser excluído. */
  checklists: number;
  /** O tipo padrão (montagem) não pode ser excluído: o painel novo nasce com ele. */
  padrao: boolean;
}

export async function listarTipos(): Promise<TipoChecklistApi[]> {
  return (await banco
      .prepare('SELECT id, rotulo FROM tipos_checklist ORDER BY ordem, criadoEm, id')
      .all()) as unknown as TipoChecklistApi[];
}

/**
 * Atualiza a tabela de rótulos de `infoDoTipo`, usada no andamento e nos nomes.
 * No Vercel cada instância começa vazia e não vê a edição feita em outra:
 * quem usa `infoDoTipo` chama isto antes.
 */
export async function carregarTiposChecklist(): Promise<void> {
  registrarTiposChecklist(await listarTipos());
}
const sincronizarRegistro = carregarTiposChecklist;

async function usosPorTipo(): Promise<Map<string, number>> {
  const linhas = (await banco
      .prepare(
        `SELECT (definicao::jsonb ->> 'tipo') AS tipo, COUNT(*) AS n
         FROM formularios GROUP BY tipo`,
      )
      .all()) as Array<{ tipo: string; n: number }>;
  return new Map(linhas.map((l) => [String(l.tipo), Number(l.n)]));
}

export async function listarTiposAdmin(): Promise<TipoChecklistAdmin[]> {
  const usos = await usosPorTipo();
  return (await listarTipos()).map((t) => ({
    ...t,
    checklists: usos.get(t.id) ?? 0,
    padrao: t.id === TIPO_CHECKLIST_PADRAO,
  }));
}

export async function obterTipo(id: string): Promise<TipoChecklistApi | null> {
  return (
    ((await banco.prepare('SELECT id, rotulo FROM tipos_checklist WHERE id = ?').get(id)) as
      | TipoChecklistApi
      | undefined) ?? null
  );
}

async function rotuloEmUso(rotulo: string, excetoId?: string): Promise<boolean> {
  const linha = (await banco
      .prepare('SELECT id FROM tipos_checklist WHERE lower(rotulo) = lower(?)')
      .get(rotulo)) as { id: string } | undefined;
  return linha !== undefined && linha.id !== excetoId;
}

export class ErroTipo extends Error {}

/** Cria o tipo a partir do nome; o id sai do nome e não muda mais. */
export async function criarTipo(rotulo: string): Promise<TipoChecklistApi> {
  if ((await rotuloEmUso(rotulo))) throw new ErroTipo(`Já existe um tipo chamado "${rotulo}".`);
  const base = slugDoTipo(rotulo) || 'tipo';
  let id = base;
  let n = 2;
  while ((await obterTipo(id))) id = `${base}-${n++}`;
  const { proxima } = (await banco
      .prepare('SELECT COALESCE(MAX(ordem), -1) + 1 AS proxima FROM tipos_checklist')
      .get()) as { proxima: number };
  await banco
        .prepare('INSERT INTO tipos_checklist (id, rotulo, ordem, criadoEm) VALUES (?, ?, ?, ?)')
        .run(id, rotulo, Number(proxima), Date.now());
  await sincronizarRegistro();
  return { id, rotulo };
}

export async function renomearTipo(id: string, rotulo: string): Promise<TipoChecklistApi> {
  if (!(await obterTipo(id))) throw new ErroTipo('Tipo de checklist não encontrado.');
  if ((await rotuloEmUso(rotulo, id))) throw new ErroTipo(`Já existe um tipo chamado "${rotulo}".`);
  await banco.prepare('UPDATE tipos_checklist SET rotulo = ? WHERE id = ?').run(rotulo, id);
  await sincronizarRegistro();
  return { id, rotulo };
}

export async function excluirTipo(id: string): Promise<void> {
  if (id === TIPO_CHECKLIST_PADRAO) {
    throw new ErroTipo('O tipo padrão não pode ser excluído: todo painel novo nasce com ele.');
  }
  if (!(await obterTipo(id))) throw new ErroTipo('Tipo de checklist não encontrado.');
  const usos = (await usosPorTipo()).get(id) ?? 0;
  if (usos > 0) {
    throw new ErroTipo(
      `O tipo está em uso por ${usos} checklist(s). Exclua ou troque esses checklists antes.`,
    );
  }
  await banco.prepare('DELETE FROM tipos_checklist WHERE id = ?').run(id);
  await sincronizarRegistro();
}

/**
 * Garante os tipos de fábrica e um registro para todo tipo já gravado num
 * checklist (bases de antes da tabela, sementes) — nenhum checklist fica com
 * um tipo que a administração não enxerga. Roda a cada subida.
 */
export async function semearTipos(): Promise<void> {
  const agora = Date.now();
  const inserir = banco.prepare(
    'INSERT OR IGNORE INTO tipos_checklist (id, rotulo, ordem, criadoEm) VALUES (?, ?, ?, ?)',
  );
  for (const [i, t] of TIPOS_CHECKLIST.entries()) {
    if (!(await obterTipo(t.id))) await inserir.run(t.id, t.rotulo, i, agora);
  }
  for (const tipo of (await usosPorTipo()).keys()) {
    if (!tipo || (await obterTipo(tipo)) || !PADRAO_ID_TIPO.test(tipo)) continue;
    const rotulo = tipo.charAt(0).toUpperCase() + tipo.slice(1).replace(/-/g, ' ');
    const { proxima } = (await banco
          .prepare('SELECT COALESCE(MAX(ordem), -1) + 1 AS proxima FROM tipos_checklist')
          .get()) as { proxima: number };
    await inserir.run(tipo, (await rotuloEmUso(rotulo)) ? tipo : rotulo, Number(proxima), agora);
  }
  await sincronizarRegistro();
}
