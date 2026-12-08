import type { TipoChecklist } from '../../../compartilhado/tiposChecklist';
import type { DocumentoProjeto } from '../sync/sincronizacao';
import type {
  DefinicaoFormulario,
  MapaRespostas,
  ValoresCabecalho,
} from '../forms/tipos';

export interface Projeto {
  id?: number;
  empresa: string;
  nomeProjeto: string;
  operador: string;
  /** Modelado desde a v1 para a futura integração SAP/ERP. */
  numeroPedido?: string;
  /**
   * Painel do servidor a que este projeto corresponde. Ausente nos projetos
   * criados localmente antes do login existir.
   */
  painelId?: number;
  /**
   * `slug` do painel (`sen-plus`, `mns`…). Guardado junto do id para que a
   * tela saiba quais formulários valem sem consultar o servidor — é o que
   * mantém o preenchimento funcionando offline.
   */
  painelSlug?: string;
  /**
   * Dono da cópia local. Separa os dados de quem divide o mesmo aparelho.
   * Ausente nos projetos anteriores ao login — esses aparecem para todos,
   * e é o comportamento pretendido: não há a quem atribuí-los.
   */
  usuarioId?: number;
  criadoEm: number;
  atualizadoEm: number;
  /**
   * `atualizadoEm` do que foi enviado ao servidor por último. Projeto com
   * `atualizadoEm` maior tem alteração ainda só neste aparelho.
   */
  sincronizadoEm?: number;
  /** Versão do servidor de que esta cópia partiu. */
  versaoServidor?: number;
  /**
   * Identificador que vale em todo aparelho e no servidor. Um painel pode ter
   * vários projetos da mesma conta, então o par (conta, painel) não basta.
   */
  uid?: string;
}

export interface Tag {
  id?: number;
  projetoId: number;
  nome: string;
  ordem: number;
  /**
   * Identificador que vale em todo aparelho. O `id` é só deste aparelho; para
   * a mesma TAG ser reconhecida no servidor e em outro aparelho, é o `uid`.
   */
  uid?: string;
  /**
   * Checklists escolhidos para esta TAG. Ausente nas TAGs anteriores à
   * escolha: essas seguem com todos os checklists do painel.
   */
  formIds?: string[];
}

export interface Preenchimento {
  id?: number;
  /** Preenchimento do fluxo de verificação (projeto → TAG → formulário). */
  tagId?: number;
  /**
   * Preenchimento do fluxo de certificação: uma solicitação, um checklist.
   * Fica só no aparelho — a sincronização trata apenas os de TAG.
   */
  solicitacaoId?: number;
  formId: string;
  /** Revisão da definição usada — impressa no PDF. */
  formRevisao: string;
  cabecalho: ValoresCabecalho;
  respostas: MapaRespostas;
  atualizadoEm: number;
}

export interface Midia {
  id?: number;
  preenchimentoId: number;
  etapaId: string;
  blob: Blob;
  mime: string;
  largura: number;
  altura: number;
  tamanho: number;
  nomeOriginal?: string;
  criadoEm: number;
  ordem: number;
  /** Identificador que vale em todo aparelho e é o nome do arquivo no servidor. */
  uid?: string;
  /**
   * O servidor já conhece esta mídia: este aparelho a enviou, ou ela veio de
   * lá. Só uma mídia assim sai do aparelho quando o documento do servidor
   * deixa de citá-la (outro aparelho a removeu). A que nunca subiu é nova e
   * fica, para ser enviada.
   */
  sincronizada?: boolean;
}

/**
 * Checklist baixado do servidor e guardado no aparelho.
 *
 * O servidor é a fonte da verdade — é lá que a administração monta o
 * checklist. Esta cópia existe para o montador continuar preenchendo dentro
 * do galpão, sem rede: a tela de preenchimento lê sempre daqui, e a sincronia
 * acontece quando há conexão.
 */
export interface FormularioCache {
  id: string;
  painelSlug: string;
  nome: string;
  tipo: TipoChecklist;
  linhaProduto: string;
  ativo: boolean;
  /**
   * Preenchido numa solicitação de certificação, e não num projeto. Ausente
   * nas cópias baixadas antes desta marca existir: vale a da definição.
   */
  emiteCertificado?: boolean;
  /** Etapas ativas; zero significa checklist ainda em construção. */
  etapas: number;
  /** Carimbo do servidor: muda quando a administração grava o checklist. */
  atualizadoEm: number;
  definicao: DefinicaoFormulario;
  /** Quando este aparelho baixou — para mostrar a idade da cópia offline. */
  sincronizadoEm: number;
}

/**
 * Ciclo de vida da solicitação de certificação.
 *
 * rascunho → enviada → aprovada → emitida
 *                   ↘ devolvida → enviada (correção e reenvio)
 */
export type EstadoSolicitacao =
  | 'rascunho'
  | 'enviada'
  | 'devolvida'
  | 'aprovada'
  | 'emitida';

/** `campoId` → valor informado nos dados da solicitação. */
export type DadosSolicitacao = Record<string, string>;

export interface EventoSolicitacao {
  estado: EstadoSolicitacao;
  em: number;
  por: string;
  observacao?: string;
}

export interface Solicitacao {
  id?: number;
  /** Identificador que vale em todo aparelho e no servidor. */
  uid?: string;
  /** Versão da cópia no servidor; zero ou ausente é "nunca enviada". */
  versaoServidor?: number;
  /** `slug` do painel (`system-pro-e-energy`, `system-pro-e-power`, `safr`). */
  tipoPainel: string;
  /** Id do checklist usado — o primeiro checklist ativo do painel. */
  formId: string;
  /** Conta que abriu a solicitação. Separa os dados de quem divide o aparelho. */
  usuarioId?: number;
  estado: EstadoSolicitacao;
  dados: DadosSolicitacao;
  /** Apontamentos da última devolução, exibidos ao montador. */
  apontamentos?: string;
  /** Etapas marcadas como não conformes na última devolução. */
  itens?: ItemNaoConforme[];
  /** Certificados anexados pela administração na aprovação. */
  anexos?: AnexoCertificado[];
  historico: EventoSolicitacao[];
  /** Atribuído na aprovação e imutável a partir dali. */
  numeroCertificado?: string;
  aprovadoEm?: number;
  aprovadoPor?: string;
  criadoEm: number;
  atualizadoEm: number;
}

/**
 * Registro da emissão, exigido para rastreamento. Guarda uma cópia dos dados
 * no momento da aprovação: alterar a solicitação depois não reescreve o
 * certificado já emitido.
 */
export interface Certificado {
  id?: number;
  numero: string;
  solicitacaoId: number;
  tipoPainel: string;
  nomePainel: string;
  projeto: string;
  tagPainel: string;
  clienteFinal: string;
  montador: string;
  correnteNominal: string;
  correnteCurtoCircuito: string;
  responsavel: string;
  emitidoEm: number;
}

/** Contador do número sequencial global dos certificados. */
export interface Contador {
  id: string;
  proximo: number;
}

/**
 * Imagem de apoio de uma etapa, baixada do servidor e guardada no aparelho:
 * o montador abre o checklist sem rede e ainda vê a referência.
 */
export interface ImagemApoioCache {
  /** Endereço como está no checklist (`/api/apoio/<uid>`). */
  src: string;
  blob: Blob;
  baixadoEm: number;
}

/**
 * PDF de checklist emitido que ainda não chegou ao arquivo do servidor, onde
 * fica como documentação de garantia. A geração funciona offline: o PDF
 * espera aqui e segue na próxima sincronização.
 */
export interface PdfPendente {
  id?: number;
  /** Identidade do PDF no servidor: reenviar depois de uma queda não duplica. */
  uid: string;
  /** Conta que emitiu: num aparelho compartilhado, só ela envia este PDF. */
  usuarioId: number;
  empresa: string;
  nomeProjeto: string;
  /** Tipo de verificação ou nome do checklist, como no título do PDF. */
  titulo: string;
  painelSlug?: string;
  nomeArquivo: string;
  /** Instante de emissão impresso no PDF. */
  emitidoEm: number;
  /** Número de identificação impresso no PDF; ausente nos PDFs da fila de antes dele. */
  codigo?: string;
  blob: Blob;
  criadoEm: number;
  /** O servidor recusou o arquivo (ex.: grande demais); não se tenta de novo sozinho. */
  recusa?: string;
  /**
   * PDF do projeto (um tipo de verificação): depois de guardado, segue para a
   * aprovação da administração com o retrato das respostas daquele tipo.
   */
  aprovacao?: AprovacaoPendente;
  /** O PDF já está no arquivo do servidor; falta concluir a aprovação. */
  pdfEnviado?: boolean;
}

/** Envio para aprovação à espera de conexão: o retrato tirado na geração do PDF. */
export interface AprovacaoPendente {
  /** Identidade do envio no servidor: reenviar depois de uma queda não duplica. */
  uid: string;
  painelId: number;
  projetoUid: string;
  /** Tipo de verificação do PDF. */
  tipo: string;
  /** Respostas, TAGs e lista das fotos deste tipo no momento da geração. */
  documento: DocumentoProjeto;
  /** PDF de um checklist que contém certificado: vai para a aba Certificados. */
  certificado?: { tagUid: string; formId: string };
}

/** Etapa marcada como não conforme pela administração. */
export interface ItemNaoConforme {
  tagUid: string | null;
  tagNome: string;
  formId: string;
  formNome: string;
  /** Id da etapa, ou `__cabecalho__` para os dados do painel. */
  etapaId: string;
  etapaCodigo: string;
  etapaDescricao: string;
  motivo: string;
}

/** Certificado anexado pela administração na aprovação de uma certificação. */
export interface AnexoCertificado {
  uid: string;
  nomeArquivo: string;
  mime: string;
  tamanho: number;
  anexadoEm: number;
  anexadoPor: string;
}
