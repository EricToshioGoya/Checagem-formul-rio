import { banco } from './banco.js';
import { hashDe, tamanhoMidia } from './midias.js';
import { ErroHttp } from './rotas.js';

/**
 * Regras comuns aos documentos guardados (PDFs, certificados e fotos citadas
 * num documento): o conteúdo só é aceito se conferir com o SHA-256 calculado
 * no aparelho.
 */

const SHA256 = /^[0-9a-f]{64}$/;

/** Sem acento e em minúsculas: "São João" e "sao joao" se encontram. */
export function paraBusca(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Confere o SHA-256 que o aparelho calculou com o do conteúdo recebido e
 * devolve o hash real. Um arquivo truncado pela rede nunca é aceito. Sem o
 * hash informado (aplicativo anterior), aceita e só calcula.
 */
export function conferirHashRecebido(informado: string | null | undefined, dados: Buffer): string {
  const real = hashDe(dados);
  const esperado = informado?.trim().toLowerCase();
  if (esperado) {
    if (!SHA256.test(esperado)) throw new ErroHttp(400, 'SHA-256 informado inválido.');
    if (esperado !== real) {
      throw new ErroHttp(
        422,
        'O arquivo chegou diferente do original (transferência incompleta). Ele será reenviado.',
        'hash-divergente',
      );
    }
  }
  return real;
}

/**
 * Confere que o documento guardado existe, com o tamanho registrado, e devolve
 * o `uid` para a resposta. Arquivo ausente ou de outro tamanho é registrado
 * para a tela Sistema e recusado.
 */
export async function documentoGuardado(uid: string, tamanho: number): Promise<string> {
  if ((await tamanhoMidia(uid)) === tamanho) return uid;
  await banco
    .prepare(
      `INSERT INTO integridade_arquivos (uid, situacao, verificadoEm, detalhe) VALUES (?, 'ausente', ?, ?)
       ON CONFLICT (uid) DO UPDATE SET situacao = excluded.situacao, verificadoEm = excluded.verificadoEm,
         detalhe = excluded.detalhe`,
    )
    .run(uid, Date.now(), 'Ausente no armazenamento.');
  console.error(`ALERTA: documento ${uid} ausente.`);
  throw new ErroHttp(
    503,
    'O arquivo está indisponível no momento. O problema ficou registrado no painel Sistema da administração.',
  );
}
