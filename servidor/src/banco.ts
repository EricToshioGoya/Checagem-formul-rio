import { bd, emTransacao } from './bd.js';
import { PAINEIS } from './paineis.js';

/**
 * Base central do servidor de acesso: Postgres (Neon em produção, PGlite em
 * desenvolvimento e nos testes). O esquema está em `esquema.ts`; o motor e a
 * tradução do SQL, em `bd.ts`.
 *
 * Esta base guarda apenas quem pode preencher o quê. As respostas das
 * checagens continuam no aparelho do montador (IndexedDB).
 */

/** Cada módulo consulta por aqui: `await banco.prepare(sql).get(...)`. */
export const banco = bd;
export { emTransacao };

/**
 * Caminho do banco em disco (só do modo antigo): as mídias ainda se organizam
 * ao lado dele até irem para o armazenamento em nuvem.
 */
export const ARQUIVO_BANCO = process.env.BANCO ?? 'servidor/dados/acesso.db';

export type Papel = 'montador' | 'admin';

export interface Usuario {
  id: number;
  email: string;
  nome: string;
  senha: string;
  criadoEm: number;
  papel: Papel;
  /** 1 ativa, 0 desativada pela administração. */
  ativo: number;
  desativadoEm: number | null;
  ultimoAcessoEm: number | null;
}

export interface Painel {
  id: number;
  slug: string;
  nome: string;
  descricao: string | null;
  ordem: number;
  criadoEm: number;
}

export type StatusSolicitacao = 'pendente' | 'aprovada' | 'recusada' | 'revogada';

/** O status gravado mais o que só existe na leitura: a aprovação vencida. */
export type StatusAcesso = StatusSolicitacao | 'expirada';

export interface Solicitacao {
  id: number;
  painelId: number;
  usuarioId: number;
  status: StatusSolicitacao;
  mensagem: string | null;
  criadoEm: number;
  decididoEm: number | null;
  decididoPor: number | null;
  /** Fim do acesso aprovado; nulo é acesso sem prazo. */
  expiraEm: number | null;
}

/** Situação real do acesso agora: a aprovação com prazo passado vale como expirada. */
export function statusEfetivo(
  status: StatusSolicitacao,
  expiraEm: number | null,
  agora = Date.now(),
): StatusAcesso {
  return status === 'aprovada' && expiraEm !== null && expiraEm <= agora ? 'expirada' : status;
}


/**
 * O certificado é do checklist: um painel pode ter verificações que só geram o
 * dossiê e outras que terminam em certificado. Os checklists dos painéis
 * semeados como "de certificação" recebem `emiteCertificado`, e o painel volta
 * ao valor neutro da coluna `fluxo`. Só encontra trabalho logo depois da semeadura.
 */
export async function migrarFluxoParaChecklists(): Promise<void> {
  const paineis = (await banco
    .prepare("SELECT id, nome FROM paineis WHERE fluxo = 'certificacao'")
    .all()) as Array<{ id: number; nome: string }>;
  if (paineis.length === 0) return;
  await emTransacao(async () => {
    for (const p of paineis) {
      const formularios = (await banco
        .prepare('SELECT id, definicao FROM formularios WHERE painelId = ?')
        .all(p.id)) as Array<{ id: string; definicao: string }>;
      for (const f of formularios) {
        const definicao = { ...JSON.parse(f.definicao), emiteCertificado: true };
        await banco
          .prepare('UPDATE formularios SET definicao = ?, versao = versao + 1, edicaoUid = NULL WHERE id = ?')
          .run(JSON.stringify(definicao), f.id);
      }
      await banco.prepare("UPDATE paineis SET fluxo = 'verificacao' WHERE id = ?").run(p.id);
    }
  });
  console.warn(
    `Certificado passou a ser do checklist: ${paineis.map((p) => p.nome).join(', ')} migrado(s).`,
  );
}

/**
 * Cria os painéis iniciais **apenas na primeira subida**, quando a tabela está
 * vazia. Dali em diante quem manda é a aba de administração.
 */
export async function semearPaineis(): Promise<void> {
  const { n } = (await banco.prepare('SELECT COUNT(*) AS n FROM paineis').get()) as { n: number };
  if (n > 0) return;

  const agora = Date.now();
  await emTransacao(async () => {
    for (const [i, p] of PAINEIS.entries()) {
      const novo = (await banco
        .prepare(
          `INSERT INTO paineis (slug, nome, descricao, ordem, criadoEm, fluxo, certificado, signatario)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        )
        .get(
          p.slug,
          p.nome,
          p.descricao,
          i,
          agora,
          p.fluxo,
          p.certificado ?? null,
          p.signatario ? JSON.stringify(p.signatario) : null,
        )) as { id: number };
      await banco
        .prepare('INSERT OR IGNORE INTO painel_responsaveis (painelId, email) VALUES (?, ?)')
        .run(novo.id, p.responsavelEmail.toLowerCase());
    }
  });
  console.log(`${PAINEIS.length} painéis iniciais cadastrados.`);
}

/** Remove as sessões vencidas. Chamado na subida e a cada hora. */
export async function limparSessoesVencidas(): Promise<number> {
  const r = await banco.prepare('DELETE FROM sessoes WHERE expiraEm < ?').run(Date.now());
  return r.changes;
}
