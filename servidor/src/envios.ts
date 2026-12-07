import { armazenamento } from './armazenamento.js';
import { uidValido } from './midias.js';
import { ErroHttp, exigirSessao, type Contexto } from './rotas.js';
import { TAMANHO_MAXIMO_CERTIFICADO } from './certificacoes.js';
import { TAMANHO_MAXIMO_PDF_EMITIDO } from './rotasPdfs.js';

/**
 * Envio direto de arquivos grandes. No Vercel o corpo de uma requisição à API
 * passa de 4,5 MB e é recusado; então o aparelho sobe o arquivo direto ao
 * armazenamento (Blob) com um token de curta duração, e depois chama a rota de
 * sempre sem corpo, com `X-Envio: <uuid>`. O servidor lê o envio e aplica as
 * mesmas conferências de um upload comum — assinatura, SHA-256, limites, banco.
 *
 * O envio fica em `envios/<id da conta>/<uuid>`: a conta que o referencia é a
 * da sessão, então ninguém usa o envio de outra pessoa.
 */

type Manipulador = (ctx: Contexto) => unknown;

/** O maior arquivo aceito por qualquer rota, com folga para o cabeçalho. */
const TAMANHO_MAXIMO_ENVIO = Math.max(TAMANHO_MAXIMO_PDF_EMITIDO, TAMANHO_MAXIMO_CERTIFICADO) + 1024;
/** O token vale uma hora: tempo de sobra para um vídeo em rede móvel. */
const VALIDADE_TOKEN_MS = 60 * 60 * 1000;

/** O envio direto só existe com o Blob; em disco (desenvolvimento) o aparelho manda o corpo. */
const envioDiretoDisponivel = () => Boolean(process.env.BLOB_READ_WRITE_TOKEN);

/**
 * Conteúdo do envio `id` da conta `usuarioId`, para a rota que o referencia.
 * `limite` é o tamanho máximo daquela rota.
 */
export async function lerEnvio(usuarioId: number, id: string, limite: number): Promise<Buffer> {
  if (!uidValido(id)) throw new ErroHttp(400, 'Identificador de envio inválido.');
  const dados = await (await armazenamento()).lerEnvio(`${usuarioId}/${id.toLowerCase()}`);
  if (!dados) {
    throw new ErroHttp(404, 'O arquivo enviado não foi encontrado (ou expirou). Envie de novo.', 'envio-ausente');
  }
  if (dados.length > limite) throw new ErroHttp(413, 'Conteúdo grande demais para enviar de uma vez.');
  return dados;
}

/** Depois de a rota aceitar o arquivo, o temporário não serve mais. */
export async function apagarEnvio(usuarioId: number, id: string): Promise<void> {
  await (await armazenamento()).apagarEnvio(`${usuarioId}/${id.toLowerCase()}`);
}

export const rotasEnvios: Record<string, Manipulador> = {
  /** O aparelho pergunta antes de tentar o envio direto. */
  'GET /api/envios/direto': (ctx) => {
    exigirSessao(ctx);
    return { disponivel: envioDiretoDisponivel() };
  },

  /**
   * Responde ao `upload()` do `@vercel/blob/client` com o token do envio. O
   * caminho é fixado aqui: `envios/<id da conta>/<uuid>`.
   */
  'POST /api/envios/token': async (ctx) => {
    const eu = exigirSessao(ctx);
    if (!envioDiretoDisponivel()) {
      throw new ErroHttp(501, 'O envio direto não está disponível neste servidor.', 'envio-direto-indisponivel');
    }
    const corpo = ctx.corpo as { type?: unknown; payload?: { pathname?: unknown } } | null;
    const pathname = corpo?.payload?.pathname;
    const [pasta, dono, uuid, resto] = typeof pathname === 'string' ? pathname.split('/') : [];
    if (
      corpo?.type !== 'blob.generate-client-token' ||
      pasta !== 'envios' ||
      dono !== String(eu.id) ||
      !uuid ||
      !uidValido(uuid) ||
      resto !== undefined
    ) {
      throw new ErroHttp(400, 'Caminho de envio inválido.');
    }
    const { generateClientTokenFromReadWriteToken } = await import('@vercel/blob/client');
    const clientToken = await generateClientTokenFromReadWriteToken({
      token: process.env.BLOB_READ_WRITE_TOKEN!,
      pathname: `envios/${eu.id}/${uuid.toLowerCase()}`,
      maximumSizeInBytes: TAMANHO_MAXIMO_ENVIO,
      allowOverwrite: false,
      addRandomSuffix: false,
      validUntil: Date.now() + VALIDADE_TOKEN_MS,
    });
    return { type: 'blob.generate-client-token', clientToken };
  },
};
