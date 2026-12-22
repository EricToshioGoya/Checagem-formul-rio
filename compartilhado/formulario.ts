import { z } from 'zod';
import type { TipoChecklist } from './tiposChecklist.js';

/**
 * Contrato do formulário, compartilhado entre o cliente e o servidor.
 *
 * A definição nasce na aba de administração, é gravada no servidor e é lida
 * pelo aparelho do montador. Como as duas pontas validam o mesmo JSON, o
 * schema mora aqui em vez de ter uma cópia de cada lado — cópias divergem, e
 * uma divergência aqui é um formulário que grava mas não abre.
 */

export const tiposResposta = [
  'check',
  'check_com_foto',
  'foto',
  'numero',
  'texto',
  'selecao',
  'anexo_pdf',
  'grade_numerica',
] as const;

export type TipoResposta = (typeof tiposResposta)[number];

/** Nome de cada tipo para quem monta o checklist. */
export const ROTULOS_TIPO_RESPOSTA: Record<TipoResposta, string> = {
  check: 'Apenas conferir',
  check_com_foto: 'Conferir e foto ou vídeo',
  foto: 'Somente foto ou vídeo',
  numero: 'Valor numérico',
  texto: 'Texto livre',
  selecao: 'Escolha entre opções',
  anexo_pdf: 'Anexar PDF',
  grade_numerica: 'Grade de medições',
};

/** O que cada tipo exige do montador, dito para quem monta o checklist. */
export const DESCRICOES_TIPO_RESPOSTA: Record<TipoResposta, string> = {
  check: 'O montador só marca "verificado". Sem foto.',
  check_com_foto:
    'O montador marca "verificado" e pode anexar fotos, vídeos e PDFs. Com "Foto obrigatória" ou "Vídeo obrigatório", a etapa só conta com pelo menos um arquivo de cada exigido (PDF não substitui foto nem vídeo).',
  foto: 'O montador só anexa arquivos (foto, vídeo ou PDF) — pelo menos um. Sem ele, a etapa fica pendente.',
  numero: 'O montador digita o valor medido, na unidade abaixo.',
  texto: 'O montador escreve a resposta.',
  selecao: 'O montador escolhe uma das opções abaixo.',
  anexo_pdf: 'O montador anexa o PDF (laudo, relatório); também pode anexar fotos e vídeos.',
  grade_numerica: 'O montador preenche uma tabela de medições.',
};

/** Tipos que o construtor mostra como as caixas de check, foto e vídeo obrigatórios. */
export const TIPOS_COM_EXIGENCIAS: readonly TipoResposta[] = ['check', 'check_com_foto', 'foto'];

/**
 * Caminho de conteúdo de apoio, sempre relativo à própria aplicação.
 *
 * Um JSON importado pela administração podia apontar para outro domínio, e a
 * aplicação buscava o arquivo: a operação deixava de ser offline, o endereço e
 * o horário de cada consulta vazavam para um terceiro, e a instrução visual da
 * etapa passava a ser servida por quem controlasse aquele domínio.
 */
const caminhoRelativo = z
  .string()
  .min(1)
  .refine((s) => !/^[a-z][a-z0-9+.-]*:/i.test(s), {
    message: 'informe um caminho dentro da aplicação, sem "https:" nem outro esquema',
  })
  .refine((s) => !s.startsWith('//'), {
    message: 'informe um caminho dentro da aplicação, sem "//" no início',
  })
  .refine((s) => !s.split('/').includes('..'), {
    message: 'o caminho não pode subir de diretório com ".."',
  });

export const midiaApoioSchema = z.object({
  tipo: z.enum(['imagem', 'video', 'pdf']),
  src: caminhoRelativo,
  legenda: z.string().optional(),
});

export const tiposCampo = [
  'texto',
  'numero',
  'selecao',
  'data',
  'email',
  'telefone',
] as const;

export type TipoCampo = (typeof tiposCampo)[number];

export const campoCabecalhoSchema = z.object({
  id: z.string().min(1),
  rotulo: z.string().min(1),
  tipo: z.enum(tiposCampo),
  unidade: z.string().optional(),
  opcoes: z.array(z.string()).optional(),
  ajuda: z.string().optional(),
  /** Campo sem valor bloqueia o avanço da solicitação de certificação. */
  obrigatorio: z.boolean().optional().default(false),
});

export const tabelaReferenciaSchema = z.object({
  colunas: z.array(z.string()).min(1),
  linhas: z.array(z.array(z.string())),
  titulo: z.string().optional(),
});

/** Configuração do tipo `grade_numerica` (ensaios de R3 e R5 da rotina BT). */
export const gradeSchema = z.object({
  linhas: z.array(z.object({ id: z.string().min(1), rotulo: z.string().min(1) })).min(1),
  colunas: z
    .array(
      z.object({
        id: z.string().min(1),
        rotulo: z.string().min(1),
        unidade: z.string().optional(),
      }),
    )
    .min(1),
});

/**
 * Condição de exibição de uma etapa, avaliada contra a resposta de outra.
 * Etapa sem `exibirSe` é sempre exibida — o comportamento dos formulários
 * já publicados não muda.
 */
export const condicaoSchema = z.object({
  etapaId: z.string().min(1),
  igualA: z.array(z.string().min(1)).min(1),
});

/**
 * Código que o montador vê (S1, S1.1…). O `id` é a chave estável das respostas
 * e fotos já gravadas e nunca muda; o código é só o rótulo e pode ser trocado
 * à vontade. Vazio ou ausente, vale o próprio `id`.
 */
const codigoSchema = z.string().max(20).optional();

export const etapaSchema = z.object({
  id: z.string().min(1),
  codigo: codigoSchema,
  descricao: z.string().min(1),
  detalhes: z.array(z.string()).optional(),
  /**
   * Texto integral da coluna "Descrição" do protocolo, um parágrafo por item.
   * Aparece só na ajuda (?); o cartão da etapa segue com o resumo acima.
   */
  descricaoCompleta: z.array(z.string()).optional(),
  tipoResposta: z.enum(tiposResposta),
  observacao: z.boolean().optional().default(true),
  ativa: z.boolean().optional().default(true),
  unidade: z.string().optional(),
  opcoes: z.array(z.string()).optional(),
  grade: gradeSchema.optional(),
  exibirSe: condicaoSchema.optional(),
  /**
   * Exige pelo menos uma foto anexada para a etapa contar como respondida.
   * Ausente, vale o comportamento original: a marcação basta.
   */
  fotoObrigatoria: z.boolean().optional().default(false),
  /** Exige pelo menos um vídeo anexado, do mesmo jeito que `fotoObrigatoria`. */
  videoObrigatorio: z.boolean().optional().default(false),
  midiaApoio: z.array(midiaApoioSchema).optional().default([]),
  tabelaReferencia: tabelaReferenciaSchema.optional(),
  referencia: z.string().optional(),
  /** Marca conteúdo que ainda precisa ser conferido contra o documento original. */
  pendenteTranscricao: z.boolean().optional(),
});

/**
 * Seção sem etapas é válida: é o estado de uma seção recém-criada na aba de
 * administração, antes de quem monta escrever o primeiro check.
 */
export const secaoSchema = z.object({
  id: z.string().min(1),
  codigo: codigoSchema,
  titulo: z.string().min(1),
  descricao: z.string().optional(),
  etapas: z.array(etapaSchema).default([]),
});

/**
 * Formulário sem seções também é válido: é exatamente o que nasce junto com
 * um painel novo, para ser construído do zero.
 */
export const definicaoFormularioSchema = z.object({
  id: z.string().min(1),
  nome: z.string().min(1),
  linhaProduto: z.string().min(1),
  tipo: z.string().min(1),
  revisao: z.string().min(1),
  dataRevisao: z.string().min(1),
  emitidoPor: z.string().optional().default(''),
  /**
   * "Contém certificado?": o montador preenche o checklist na TAG do projeto,
   * como os outros; o PDF dele vai para a aba Certificados e, aprovado, o
   * certificado sai do modelo abaixo com um código único.
   */
  emiteCertificado: z.boolean().optional().default(false),
  /** Modelo em PDF do certificado, enviado pela administração. */
  modeloCertificado: z
    .object({
      uid: z.string().min(1),
      nomeArquivo: z.string().min(1),
      tamanho: z.number().optional(),
      paginas: z.number().optional(),
    })
    .optional(),
  cabecalho: z.array(campoCabecalhoSchema).default([]),
  secoes: z.array(secaoSchema).default([]),
});

/**
 * Como o formulário aparece nas listas. Cada formulário pertence a um painel:
 * as etapas de um SEN Plus não valem para um MNS, então o vínculo é único e
 * mora na própria linha do formulário, não numa lista à parte.
 */
export const entradaCatalogoSchema = z.object({
  id: z.string().min(1),
  nome: z.string().min(1),
  tipo: z.string().min(1),
  linhaProduto: z.string().min(1),
  painelSlug: z.string().min(1),
  ativo: z.boolean().optional().default(true),
  /** Contém certificado: o PDF do checklist vai para a aba Certificados. */
  emiteCertificado: z.boolean().optional().default(false),
  /** O modelo em PDF do certificado já foi enviado. */
  temModeloCertificado: z.boolean().optional().default(false),
  /** Etapas ativas; zero significa checklist ainda em construção. */
  etapas: z.number().optional().default(0),
  atualizadoEm: z.number().optional().default(0),
  /** Revisão em uso pelos montadores; nula enquanto não houver publicação. Só na administração. */
  revisao: z.string().nullish(),
  /** O construtor tem alterações que os montadores ainda não recebem. Só na administração. */
  pendente: z.boolean().optional(),
});

export type Condicao = z.output<typeof condicaoSchema>;
export type MidiaApoio = z.output<typeof midiaApoioSchema>;
export type CampoCabecalho = z.output<typeof campoCabecalhoSchema>;
export type TabelaReferencia = z.output<typeof tabelaReferenciaSchema>;
export type ConfigGrade = z.output<typeof gradeSchema>;
export type Etapa = z.output<typeof etapaSchema>;
export type Secao = z.output<typeof secaoSchema>;
export type DefinicaoFormulario = z.output<typeof definicaoFormularioSchema>;
export type EntradaCatalogo = z.output<typeof entradaCatalogoSchema>;

/** Converte um erro do Zod em texto legível para a aba de administração. */
export function descreverErro(erro: z.ZodError): string {
  return erro.issues
    .map((i) => {
      const caminho = i.path.length ? i.path.join(' › ') : 'raiz';
      return `• ${caminho}: ${i.message}`;
    })
    .join('\n');
}

/** Código exibido de uma seção ou etapa: o escolhido na administração ou, sem ele, o id. */
export function codigoDe(item: { id?: string; codigo?: string }): string {
  return item.codigo?.trim() || item.id || '';
}

export function validarDefinicao(bruto: unknown): DefinicaoFormulario {
  const analise = definicaoFormularioSchema.safeParse(bruto);
  if (!analise.success) throw new Error(descreverErro(analise.error));
  return analise.data;
}

/** Sufixo numérico de "S3" ou de "S3.7"; 0 quando o id não segue o padrão. */
function sufixo(id: string): number {
  const n = Number(id.split('.').pop()?.replace(/^\D+/, ''));
  return Number.isFinite(n) ? n : 0;
}

/** Ids de todas as seções e etapas da definição. */
export function idsDaDefinicao(definicao: Pick<DefinicaoFormulario, 'secoes'>): string[] {
  return definicao.secoes.flatMap((s) => [s.id, ...s.etapas.map((e) => e.id)]);
}

/**
 * Próximo id livre de seção: o maior que o checklist já teve, mais um. Os
 * excluídos (`usados`) também contam — as respostas gravadas se ligam ao id, e
 * reaproveitá-lo mostraria a resposta antiga na seção nova.
 */
export function proximoIdSecao(secoes: readonly Secao[], usados: Iterable<string> = []): string {
  let maior = secoes.reduce((m, s) => Math.max(m, sufixo(s.id)), 0);
  for (const id of usados) if (/^S\d+$/.test(id)) maior = Math.max(maior, sufixo(id));
  return `S${maior + 1}`;
}

/** Próximo id livre de etapa dentro da seção, pela mesma regra. */
export function proximoIdEtapa(secao: Secao, usados: Iterable<string> = []): string {
  const prefixo = `${secao.id}.`;
  let maior = secao.etapas.reduce((m, e) => Math.max(m, sufixo(e.id)), 0);
  for (const id of usados) {
    if (id.startsWith(prefixo) && /^\d+$/.test(id.slice(prefixo.length))) maior = Math.max(maior, sufixo(id));
  }
  return `${prefixo}${maior + 1}`;
}

export function novaEtapa(secao: Secao, usados: Iterable<string> = []): Etapa {
  return {
    id: proximoIdEtapa(secao, usados),
    descricao: 'Nova verificação',
    tipoResposta: 'check_com_foto',
    observacao: true,
    ativa: true,
    fotoObrigatoria: false,
    videoObrigatorio: false,
    midiaApoio: [],
  };
}

export function novaSecao(secoes: readonly Secao[], usados: Iterable<string> = []): Secao {
  return { id: proximoIdSecao(secoes, usados), titulo: 'Nova seção', etapas: [] };
}

/** O formulário que nasce junto com um painel, pronto para ser construído. */
export function formularioEmBranco(entrada: {
  id: string;
  nome: string;
  linhaProduto: string;
  tipo: TipoChecklist;
}): DefinicaoFormulario {
  return {
    id: entrada.id,
    nome: entrada.nome,
    linhaProduto: entrada.linhaProduto,
    tipo: entrada.tipo,
    revisao: 'rev00',
    dataRevisao: new Date().toISOString().slice(0, 10),
    emitidoPor: '',
    emiteCertificado: false,
    cabecalho: [],
    secoes: [],
  };
}

/** Etapas ativas do formulário — o que a tela de preenchimento vai exigir. */
export function contarEtapasAtivas(definicao: DefinicaoFormulario): number {
  return definicao.secoes.reduce(
    (total, s) => total + s.etapas.filter((e) => e.ativa !== false).length,
    0,
  );
}
