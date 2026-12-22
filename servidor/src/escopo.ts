import { banco, type Usuario } from './banco.js';
import { ErroHttp } from './erroHttp.js';

/**
 * O que cada administrador alcança: só os painéis de que é responsável.
 *
 * Dois casos ficam visíveis a todos, para nada se perder: o painel sem nenhum
 * administrador ativo como responsável e o registro de um painel já excluído
 * (`painelId` nulo).
 */

type Admin = Pick<Usuario, 'email'>;

/** Administrador ativo entre os responsáveis do painel `p`. */
const RESPONSAVEL_ATIVO = `SELECT 1 FROM painel_responsaveis r JOIN usuarios u ON u.email = r.email
  WHERE r.painelId = p.id AND u.papel = 'admin' AND u.ativo = 1`;

export async function paineisDoAdmin(eu: Admin): Promise<Set<number>> {
  const linhas = (await banco
    .prepare(
      `SELECT p.id FROM paineis p
        WHERE EXISTS (SELECT 1 FROM painel_responsaveis m WHERE m.painelId = p.id AND m.email = ?)
           OR NOT EXISTS (${RESPONSAVEL_ATIVO})`,
    )
    .all(eu.email)) as Array<{ id: number }>;
  return new Set(linhas.map((l) => Number(l.id)));
}

/** Condição SQL: a coluna é de um painel do administrador, ou de painel excluído. */
export function noEscopo(paineis: ReadonlySet<number>, coluna: string): string {
  // São ids lidos do banco: entram direto no texto, sem mexer na ordem dos parâmetros.
  return paineis.size ? `(${coluna} IS NULL OR ${coluna} IN (${[...paineis].join(', ')}))` : `${coluna} IS NULL`;
}

/** Recusa o que é de painel de outro administrador. Nulo é painel já excluído. */
export async function exigirPainelDoAdmin(eu: Admin, ...painelIds: Array<number | null>): Promise<void> {
  const meus = await paineisDoAdmin(eu);
  if (painelIds.some((id) => id !== null && !meus.has(Number(id)))) {
    throw new ErroHttp(
      403,
      'Este painel é de outro administrador. Para administrá-lo, peça para ser responsável por ele na aba Administradores.',
      'painel-de-outro',
    );
  }
}

/** Quem recebe os avisos do painel: os responsáveis ativos ou, sem nenhum, todos os administradores. */
export async function emailsDosResponsaveis(painelId: number | null): Promise<string[]> {
  const admins = (await banco
    .prepare(
      `SELECT u.email, EXISTS (SELECT 1 FROM painel_responsaveis r WHERE r.email = u.email AND r.painelId = ?) AS responsavel
         FROM usuarios u WHERE u.papel = 'admin' AND u.ativo = 1`,
    )
    .all(painelId)) as Array<{ email: string; responsavel: boolean }>;
  const responsaveis = admins.filter((a) => a.responsavel);
  return (responsaveis.length ? responsaveis : admins).map((a) => a.email);
}
