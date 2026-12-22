import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { banco, emTransacao } from './banco.js';
import {
  validarDefinicao,
  type DefinicaoFormulario,
  type Etapa,
} from '../../compartilhado/formulario.js';

/**
 * Atualizações de checklists que já estão no banco.
 *
 * A semente só entra no banco vazio; depois disso o checklist vive no banco e
 * é editado pela administração. Quando o protocolo ganha conteúdo novo, a
 * atualização é **mesclada** na linha existente, uma vez só:
 * - as etapas do protocolo recebem texto, tabela e imagens novos, pelo `id`;
 * - as etapas novas do protocolo entram na posição do documento;
 * - o que a administração criou (etapas, mídias enviadas, tipo de resposta,
 *   obrigatoriedade de foto) fica como está, e as respostas gravadas — que se
 *   ligam ao `id` — não mudam.
 */

const PASTA_SEMENTE = process.env.FORMS_SEMENTE ?? 'servidor/sementes/forms';

/** Campos de conteúdo que vêm do protocolo; os de comportamento ficam com o banco. */
const CAMPOS_DO_PROTOCOLO = [
  'codigo',
  'descricao',
  'detalhes',
  'referencia',
  'descricaoCompleta',
  'tabelaReferencia',
] as const;

export interface Atualizacao {
  /** Chave gravada em `migracoes_dados`: a atualização roda uma vez. */
  id: string;
  arquivo: string;
  /** Etapas que não existiam antes; as demais ausentes foram removidas pela administração. */
  etapasNovas: readonly string[];
  /** Prefixo das imagens publicadas com o aplicativo, trocadas pelas da semente. */
  prefixoMidia: string;
}

export const ATUALIZACOES: readonly Atualizacao[] = [
  {
    id: 'sen-plus-montagem-rev00-protocolo-completo',
    arquivo: 'sen-plus-montagem.json',
    etapasNovas: ['S1.8', 'S4.5'],
    prefixoMidia: '/media/sen-plus/',
  },
];

function atualizarEtapa(atual: Etapa, nova: Etapa, prefixoMidia: string): Etapa {
  const resultado: Etapa = { ...atual };
  for (const campo of CAMPOS_DO_PROTOCOLO) {
    if (nova[campo] !== undefined) (resultado as Record<string, unknown>)[campo] = nova[campo];
  }
  // Mídia enviada pela administração (/api/apoio/…) fica; a publicada com o
  // aplicativo é a da semente.
  const enviadas = (atual.midiaApoio ?? []).filter((m) => !m.src.startsWith(prefixoMidia));
  resultado.midiaApoio = [...(nova.midiaApoio ?? []), ...enviadas];
  delete resultado.pendenteTranscricao;
  return resultado;
}

/** Mescla a semente na definição do banco. Função pura, para teste. */
export function mesclarDefinicao(
  atual: DefinicaoFormulario,
  semente: DefinicaoFormulario,
  atualizacao: Pick<Atualizacao, 'etapasNovas' | 'prefixoMidia'>,
): DefinicaoFormulario {
  const idsCabecalho = new Set(atual.cabecalho.map((c) => c.id));
  const cabecalho = [...atual.cabecalho, ...semente.cabecalho.filter((c) => !idsCabecalho.has(c.id))];

  const secoes = atual.secoes.map((s) => ({ ...s, etapas: [...s.etapas] }));
  for (const secaoNova of semente.secoes) {
    let secao = secoes.find((s) => s.id === secaoNova.id);
    if (!secao) {
      // Seção inteira nova no protocolo: entra só com as etapas novas.
      const etapas = secaoNova.etapas.filter((e) => atualizacao.etapasNovas.includes(e.id));
      if (etapas.length === 0) continue;
      secao = { ...secaoNova, etapas: [] };
      secoes.push(secao);
    }
    // Posição da última etapa do protocolo já vista nesta seção: a nova entra logo depois.
    let ultima = -1;
    for (const nova of secaoNova.etapas) {
      const i = secao.etapas.findIndex((e) => e.id === nova.id);
      if (i >= 0) {
        secao.etapas[i] = atualizarEtapa(secao.etapas[i], nova, atualizacao.prefixoMidia);
        ultima = i;
      } else if (atualizacao.etapasNovas.includes(nova.id)) {
        secao.etapas.splice(ultima + 1, 0, nova);
        ultima += 1;
      }
    }
  }

  return validarDefinicao({ ...atual, cabecalho, secoes });
}

/**
 * Aplica as atualizações pendentes. Idempotente: cada uma grava a sua chave e
 * não roda de novo, para não desfazer edições feitas depois pela administração.
 */
export async function aplicarAtualizacoesFormularios(): Promise<void> {
  for (const atualizacao of ATUALIZACOES) {
    const feita = await banco
      .prepare('SELECT 1 FROM migracoes_dados WHERE id = ?')
      .get(atualizacao.id);
    if (feita) continue;

    const caminho = join(PASTA_SEMENTE, atualizacao.arquivo);
    if (!existsSync(caminho)) {
      console.warn(`Atualização "${atualizacao.id}": semente ${caminho} ausente; adiada.`);
      continue;
    }
    const semente = validarDefinicao(JSON.parse(readFileSync(caminho, 'utf8')));

    await emTransacao(async () => {
      // O checklist semeado e as cópias dele em outros painéis (`<id>-<slug>`).
      const linhas = (await banco
        .prepare('SELECT id, definicao FROM formularios WHERE id = ? OR id LIKE ?')
        .all(semente.id, `${semente.id}-%`)) as Array<{ id: string; definicao: string }>;
      const agora = Date.now();
      for (const linha of linhas) {
        const atual = validarDefinicao(JSON.parse(linha.definicao));
        const mesclada = mesclarDefinicao(atual, { ...semente, id: atual.id }, atualizacao);
        await banco
          .prepare('UPDATE formularios SET definicao = ?, atualizadoEm = ?, versao = versao + 1, edicaoUid = NULL WHERE id = ?')
          .run(JSON.stringify(mesclada), agora, linha.id);
      }
      await banco
        .prepare('INSERT INTO migracoes_dados (id, aplicadaEm) VALUES (?, ?)')
        .run(atualizacao.id, agora);
      console.log(`Atualização "${atualizacao.id}": ${linhas.length} checklist(s) atualizado(s).`);
    });
  }
}
