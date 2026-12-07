import { createHash } from 'node:crypto';
import { banco } from './banco.js';
import { armazenamento } from './armazenamento.js';
import { ErroHttp } from './erroHttp.js';

/**
 * Fotos e anexos sincronizados ficam fora do banco, um arquivo por mídia, com
 * o `uid` como nome (ver `armazenamento.ts`: disco em desenvolvimento, Vercel
 * Blob em produção): centenas de fotos por painel tornariam o banco enorme.
 *
 * Excluir não apaga na hora: o arquivo vai para a lixeira e some depois de
 * 30 dias. Uma remoção por engano tem esse prazo para ser desfeita.
 *
 * Documentos (PDFs arquivados, certificados anexados e as fotos citadas num
 * envio para aprovação ou numa certificação aprovada) nunca vão para a
 * lixeira: ver `documentosEntre`.
 */

const DIAS_NA_LIXEIRA = 30;

export const UID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uidValido(uid: string): boolean {
  return UID.test(uid);
}

/** `uid` em minúsculas, validado: impede qualquer `..` no nome do arquivo. */
function chave(uid: string): string {
  if (!uidValido(uid)) throw new Error('Identificador de mídia inválido.');
  return uid.toLowerCase();
}

export function hashDe(dados: Buffer): string {
  return createHash('sha256').update(dados).digest('hex');
}

/** O arquivo existe no armazenamento? */
export async function existeMidia(uid: string): Promise<boolean> {
  return (await (await armazenamento()).tamanho(chave(uid))) !== null;
}

/** Tamanho em bytes, ou `null` se o arquivo não existe. */
export async function tamanhoMidia(uid: string): Promise<number | null> {
  return (await armazenamento()).tamanho(chave(uid));
}

/** Conteúdo inteiro, ou `null` se o arquivo não existe. */
export async function lerMidia(uid: string): Promise<Buffer | null> {
  return (await armazenamento()).ler(chave(uid));
}

/** Fluxo para a resposta HTTP, ou `null` se o arquivo não existe. */
export async function abrirMidia(uid: string) {
  return (await armazenamento()).abrir(chave(uid));
}

/** SHA-256 e tamanho do arquivo guardado, ou `null` se ele não existe. */
export async function hashEtamanhoDaMidia(uid: string): Promise<{ sha256: string; tamanho: number } | null> {
  const dados = await lerMidia(uid);
  return dados ? { sha256: hashDe(dados), tamanho: dados.length } : null;
}

/**
 * Grava a mídia por inteiro: nunca fica uma foto pela metade. Um documento já
 * guardado (PDF, certificado, foto de um envio) nunca é sobrescrito: com o
 * mesmo conteúdo, a gravação é dispensada; com outro, é recusada.
 */
export async function gravarMidia(uid: string, dados: Buffer): Promise<void> {
  const nome = chave(uid);
  const atual = await lerMidia(nome);
  if (atual && (await documentosEntre([nome])).size) {
    if (hashDe(atual) === hashDe(dados)) return;
    throw new ErroHttp(409, 'Identificador já usado por um documento guardado.', 'documento-guardado');
  }
  await (await armazenamento()).gravar(nome, dados);
}

/**
 * Dentre os `uid`s, os que são documento ou foto citada num documento: estes
 * nunca vão para a lixeira nem saem do espelho do backup.
 */
export async function documentosEntre(uids: Iterable<string>): Promise<Set<string>> {
  const protegidos = new Set<string>();
  const consulta = banco.prepare(
    `SELECT 1 FROM pdfs_emitidos WHERE uid = ?
     UNION ALL SELECT 1 FROM certificados_anexos WHERE uid = ?
     UNION ALL SELECT 1 FROM modelos_certificado WHERE uid = ?
     UNION ALL SELECT 1 FROM midias_protegidas WHERE uid = ? AND situacao = 'recebida'
     LIMIT 1`,
  );
  for (const bruto of uids) {
    const uid = bruto.toLowerCase();
    if ((await consulta.get(uid, uid, uid, uid))) protegidos.add(uid);
  }
  return protegidos;
}

export async function moverParaLixeira(uids: Iterable<string>): Promise<void> {
  const lista = [...uids].filter(uidValido);
  if (!lista.length) return;
  const protegidos = await documentosEntre(lista);
  const deposito = await armazenamento();
  for (const uid of lista) {
    // Foto citada num documento: o registro de sincronização sai, o arquivo fica.
    if (protegidos.has(uid.toLowerCase())) continue;
    await deposito.paraLixeira(uid.toLowerCase());
  }
}

/**
 * Remove os registros e devolve os `uid`s. Os arquivos vão para a lixeira com
 * `moverParaLixeira`, chamado só depois da transação confirmada: mover arquivo
 * não se desfaz, e um erro no meio deixaria registro sem foto.
 */
export async function removerRegistrosDeMidias(filtro: { usuarioId?: number; painelId?: number }): Promise<string[]> {
  const condicoes: string[] = [];
  const valores: number[] = [];
  if (filtro.usuarioId !== undefined) {
    condicoes.push('usuarioId = ?');
    valores.push(filtro.usuarioId);
  }
  if (filtro.painelId !== undefined) {
    condicoes.push('painelId = ?');
    valores.push(filtro.painelId);
  }
  if (!condicoes.length) return [];
  const onde = condicoes.join(' AND ');
  const uids = (
    (await banco.prepare(`SELECT uid FROM sync_midias WHERE ${onde}`).all(...valores)) as Array<{ uid: string }>
  ).map((m) => m.uid);
  await banco.prepare(`DELETE FROM sync_midias WHERE ${onde}`).run(...valores);
  return uids;
}

/** Todos os `uid`s que o banco conhece — o que não estiver aqui é sobra. */
export async function uidsConhecidos(): Promise<Set<string>> {
  return new Set(
    (
      (await banco
                  .prepare(
                    `SELECT uid FROM sync_midias
           UNION SELECT uid FROM apoio_midias
           UNION SELECT uid FROM pdfs_emitidos
           UNION SELECT uid FROM certificados_anexos
           UNION SELECT uid FROM modelos_certificado
           UNION SELECT uid FROM midias_protegidas WHERE situacao = 'recebida'`,
                  )
                  .all()) as Array<{ uid: string }>
    ).map((m) => m.uid.toLowerCase()),
  );
}

/**
 * Faxina diária: arquivos sem registro vão para a lixeira (sobras de exclusões
 * feitas direto no banco), e o que está na lixeira há mais de 30 dias some.
 */
export async function faxinarMidias(): Promise<void> {
  const deposito = await armazenamento();
  const conhecidas = await uidsConhecidos();
  const orfas = (await deposito.listar()).filter((nome) => uidValido(nome) && !conhecidas.has(nome.toLowerCase()));
  await moverParaLixeira(orfas);
  await deposito.limparParciais();
  await deposito.limparLixeira(Date.now() - DIAS_NA_LIXEIRA * 86_400_000);
}
