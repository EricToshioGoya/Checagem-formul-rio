import {
  closeSync,
  createReadStream,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { ARQUIVO_BANCO } from './banco.js';

/**
 * Onde os arquivos (fotos, PDFs, certificados, modelos) são guardados. Um
 * arquivo por `uid`; o tipo e o dono ficam no banco.
 *
 * Dois motores, escolhidos pelo ambiente:
 *  - `BLOB_READ_WRITE_TOKEN` definido → Vercel Blob (produção), acesso privado;
 *  - senão → pasta em disco (desenvolvimento e testes).
 *
 * Excluir não apaga na hora: o arquivo vai para a "lixeira" e some depois de
 * 30 dias. Quem decide o que pode ir para a lixeira é `midias.ts`.
 */

export interface Aberto {
  tamanho: number;
  stream: Readable;
}

export interface Armazenamento {
  /** Grava (ou sobrescreve) o arquivo inteiro. */
  gravar(uid: string, dados: Buffer): Promise<void>;
  /** Tamanho em bytes, ou `null` se o arquivo não existe. */
  tamanho(uid: string): Promise<number | null>;
  /** Conteúdo inteiro, ou `null` se não existe. */
  ler(uid: string): Promise<Buffer | null>;
  /** Fluxo para a resposta HTTP, ou `null` se não existe. */
  abrir(uid: string): Promise<Aberto | null>;
  /** Move para a lixeira; arquivo inexistente é ignorado. */
  paraLixeira(uid: string): Promise<void>;
  /** `uid`s (minúsculos) dos arquivos fora da lixeira. */
  listar(): Promise<string[]>;
  /** Apaga da lixeira o que entrou antes de `antesDe` (ms). */
  limparLixeira(antesDe: number): Promise<void>;
  /** Restos de gravações interrompidas (só no disco). */
  limparParciais(): Promise<void>;

  // Envios: arquivos grandes que o aparelho sobe direto ao armazenamento (o
  // corpo de uma requisição ao servidor passa de 4,5 MB no Vercel) e depois
  // referencia por `X-Envio`. A `chave` é `<id da conta>/<uuid>`.
  /** Conteúdo de um envio, ou `null` se não existe. */
  lerEnvio(chave: string): Promise<Buffer | null>;
  apagarEnvio(chave: string): Promise<void>;
  /** Apaga os envios que chegaram antes de `antesDe` (ms) e não foram usados. */
  limparEnvios(antesDe: number): Promise<void>;
}

// ---------------------------------------------------------------- disco

export const PASTA_MIDIAS = process.env.MIDIAS_PASTA ?? join(dirname(ARQUIVO_BANCO), 'midias');
export const PASTA_LIXEIRA = join(dirname(PASTA_MIDIAS), 'midias-excluidas');
export const PASTA_ENVIOS = join(dirname(PASTA_MIDIAS), 'envios');
/** Um arquivo por envio, direto na pasta: a barra da chave vira hífen. */
const arquivoDoEnvio = (chave: string) => join(PASTA_ENVIOS, chave.replace('/', '-'));

/**
 * Grava a entrada de diretório no disco. Sem isso, uma queda de energia logo
 * depois do rename pode fazer o arquivo "sumir" com o conteúdo já gravado. O
 * Windows não abre pasta para isso; o NTFS registra o rename no próprio journal.
 */
function sincronizarPasta(pasta: string): void {
  if (process.platform === 'win32') return;
  try {
    const fd = openSync(pasta, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Sistema de arquivos sem suporte: o rename já é atômico.
  }
}

/**
 * Grava num arquivo temporário, força a gravação no disco (fsync) e só então
 * renomeia: quem lê vê o arquivo antigo inteiro ou o novo inteiro.
 */
function gravarArquivoSeguro(destino: string, dados: Buffer): void {
  mkdirSync(dirname(destino), { recursive: true });
  const temporario = `${destino}.parcial`;
  const fd = openSync(temporario, 'w');
  try {
    let escrito = 0;
    while (escrito < dados.length) {
      escrito += writeSync(fd, dados, escrito, dados.length - escrito);
    }
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(temporario, destino);
  sincronizarPasta(dirname(destino));
}

const noDisco: Armazenamento = {
  async gravar(uid, dados) {
    gravarArquivoSeguro(join(PASTA_MIDIAS, uid), dados);
  },
  async tamanho(uid) {
    const caminho = join(PASTA_MIDIAS, uid);
    return existsSync(caminho) ? statSync(caminho).size : null;
  },
  async ler(uid) {
    const caminho = join(PASTA_MIDIAS, uid);
    return existsSync(caminho) ? readFileSync(caminho) : null;
  },
  async abrir(uid) {
    const caminho = join(PASTA_MIDIAS, uid);
    if (!existsSync(caminho)) return null;
    return { tamanho: statSync(caminho).size, stream: createReadStream(caminho) };
  },
  async paraLixeira(uid) {
    const origem = join(PASTA_MIDIAS, uid);
    if (!existsSync(origem)) return;
    mkdirSync(PASTA_LIXEIRA, { recursive: true });
    const destino = join(PASTA_LIXEIRA, uid);
    renameSync(origem, destino);
    // A data do arquivo marca a entrada na lixeira; é por ela que se apaga.
    const agora = new Date();
    utimesSync(destino, agora, agora);
  },
  async listar() {
    if (!existsSync(PASTA_MIDIAS)) return [];
    return readdirSync(PASTA_MIDIAS).filter((n) => !n.endsWith('.parcial'));
  },
  async limparLixeira(antesDe) {
    if (!existsSync(PASTA_LIXEIRA)) return;
    for (const nome of readdirSync(PASTA_LIXEIRA)) {
      const caminho = join(PASTA_LIXEIRA, nome);
      if (statSync(caminho).mtimeMs < antesDe) rmSync(caminho, { force: true });
    }
  },
  async limparParciais() {
    if (!existsSync(PASTA_MIDIAS)) return;
    for (const nome of readdirSync(PASTA_MIDIAS)) {
      if (nome.endsWith('.parcial')) rmSync(join(PASTA_MIDIAS, nome), { force: true });
    }
  },
  async lerEnvio(chave) {
    const caminho = arquivoDoEnvio(chave);
    return existsSync(caminho) ? readFileSync(caminho) : null;
  },
  async apagarEnvio(chave) {
    rmSync(arquivoDoEnvio(chave), { force: true });
  },
  async limparEnvios(antesDe) {
    if (!existsSync(PASTA_ENVIOS)) return;
    for (const nome of readdirSync(PASTA_ENVIOS)) {
      const caminho = join(PASTA_ENVIOS, nome);
      if (statSync(caminho).mtimeMs < antesDe) rmSync(caminho, { force: true });
    }
  },
};

// ----------------------------------------------------------------- blob

const PREFIXO = 'midias/';
const PREFIXO_LIXEIRA = 'midias-excluidas/';
const PREFIXO_ENVIOS = 'envios/';

async function noBlob(): Promise<Armazenamento> {
  const blob = await import('@vercel/blob');
  const opcoes = { access: 'private' as const, addRandomSuffix: false, allowOverwrite: true };

  const tamanho = async (uid: string): Promise<number | null> => {
    try {
      return (await blob.head(PREFIXO + uid)).size;
    } catch (erro) {
      if (erro instanceof blob.BlobNotFoundError) return null;
      throw erro;
    }
  };
  const abrirCaminho = async (caminho: string): Promise<Aberto | null> => {
    const r = await blob.get(caminho, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return { tamanho: r.blob.size, stream: Readable.fromWeb(r.stream as import('node:stream/web').ReadableStream) };
  };
  const abrir = (uid: string) => abrirCaminho(PREFIXO + uid);
  const juntar = async (aberto: Aberto): Promise<Buffer> => {
    const partes: Buffer[] = [];
    for await (const parte of aberto.stream) partes.push(Buffer.from(parte as Uint8Array));
    return Buffer.concat(partes);
  };
  /** Percorre todas as páginas de uma listagem por prefixo. */
  const listarPrefixo = async (prefix: string) => {
    const todos: Array<{ url: string; pathname: string; uploadedAt: Date }> = [];
    let cursor: string | undefined;
    do {
      const pagina = await blob.list({ prefix, cursor, limit: 1000 });
      todos.push(...pagina.blobs);
      cursor = pagina.hasMore ? pagina.cursor : undefined;
    } while (cursor);
    return todos;
  };

  return {
    async gravar(uid, dados) {
      await blob.put(PREFIXO + uid, dados, { ...opcoes, contentType: 'application/octet-stream' });
    },
    tamanho,
    async ler(uid) {
      const aberto = await abrir(uid);
      return aberto ? juntar(aberto) : null;
    },
    abrir,
    async paraLixeira(uid) {
      if ((await tamanho(uid)) === null) return;
      await blob.copy(PREFIXO + uid, PREFIXO_LIXEIRA + uid, opcoes);
      await blob.del(PREFIXO + uid);
    },
    async listar() {
      return (await listarPrefixo(PREFIXO)).map((b) => b.pathname.slice(PREFIXO.length).toLowerCase());
    },
    async limparLixeira(antesDe) {
      const velhos = (await listarPrefixo(PREFIXO_LIXEIRA)).filter((b) => b.uploadedAt.getTime() < antesDe);
      if (velhos.length) await blob.del(velhos.map((b) => b.url));
    },
    async limparParciais() {
      // O Blob só publica o arquivo quando a gravação termina: não há parciais.
    },
    async lerEnvio(chave) {
      const aberto = await abrirCaminho(PREFIXO_ENVIOS + chave);
      return aberto ? juntar(aberto) : null;
    },
    async apagarEnvio(chave) {
      await blob.del(PREFIXO_ENVIOS + chave);
    },
    async limparEnvios(antesDe) {
      const velhos = (await listarPrefixo(PREFIXO_ENVIOS)).filter((b) => b.uploadedAt.getTime() < antesDe);
      if (velhos.length) await blob.del(velhos.map((b) => b.url));
    },
  };
}

// ----------------------------------------------------------------- uso

let escolhido: Promise<Armazenamento> | null = null;

/** O motor em uso. Escolhido uma vez, na primeira chamada. */
export function armazenamento(): Promise<Armazenamento> {
  escolhido ??= process.env.BLOB_READ_WRITE_TOKEN ? noBlob() : Promise.resolve(noDisco);
  return escolhido;
}
