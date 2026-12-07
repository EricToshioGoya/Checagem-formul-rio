// Primeiro de tudo: os módulos abaixo leem `process.env` ao carregar.
import './ambiente.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { sessaoDoToken, tokenDoCabecalho } from './auth.js';
import { ErroParametro } from './bd.js';
import { CONFIAR_PROXY, HTTPS_ATIVO, enderecoDoCliente } from './configuracao.js';
import { POLITICA_SEGURANCA, servirArquivo } from './estaticos.js';
import { abrirMidia } from './midias.js';
import { ErroHttp, RespostaArquivo, rotas as rotasBase, type Contexto } from './rotas.js';
import { rotasGestao } from './rotasGestao.js';
import { rotasSync } from './rotasSync.js';
import { TAMANHO_MAXIMO_VIDEO } from '../../compartilhado/midias.js';
import { rotasApoio, TAMANHO_MAXIMO_APOIO } from './rotasApoio.js';
import { rotasCertificacoes, TAMANHO_MAXIMO_CERTIFICADO } from './certificacoes.js';
import { rotasPdfs, TAMANHO_MAXIMO_PDF_EMITIDO } from './rotasPdfs.js';
import { rotasDocumentos } from './rotasDocumentos.js';
import { rotasVerificacoes } from './verificacoes.js';
import { rotasCertificadosChecklist, TAMANHO_MAXIMO_MODELO } from './certificadosChecklist.js';
import { rotasCron } from './rotasCron.js';
import { apagarEnvio, lerEnvio, rotasEnvios } from './envios.js';

/**
 * Tratador das requisições, sem subir servidor nem iniciar tarefas: quem usa
 * decide como o expõe. `index.ts` o liga a um `node:http` (desenvolvimento,
 * testes e servidor próprio); `api/[...rota].ts` o entrega ao Vercel.
 */


const rotas = {
  ...rotasBase,
  ...rotasCron,
  ...rotasEnvios,
  ...rotasGestao,
  ...rotasSync,
  ...rotasApoio,
  ...rotasCertificacoes,
  ...rotasPdfs,
  ...rotasVerificacoes,
  ...rotasCertificadosChecklist,
  ...rotasDocumentos,
};

/**
 * 1 MB para JSON. O de 64 KB não comportava um checklist grande: a partir de
 * umas cem etapas, gravar falhava — e a tela dizia "sem conexão".
 */
const LIMITE_JSON = 1024 * 1024;
/** Rotas com limite próprio: o projeto sincronizado e o arquivo de uma foto, PDF ou vídeo. */
const LIMITES: Record<string, number> = {
  'PUT /api/sync/projetos/:uid': 8 * 1024 * 1024,
  'PUT /api/sync/midias/:uid': TAMANHO_MAXIMO_VIDEO + 1024,
  'PUT /api/admin/apoio/:uid': TAMANHO_MAXIMO_APOIO + 1024,
  'PUT /api/pdfs/:uid': TAMANHO_MAXIMO_PDF_EMITIDO + 1024,
  'PUT /api/verificacoes/:uid/midias/:midia': TAMANHO_MAXIMO_VIDEO + 1024,
  'PUT /api/admin/certificacoes/:id/aprovacao': TAMANHO_MAXIMO_CERTIFICADO + 1024,
  'PUT /api/admin/certificacoes/:id/certificado': TAMANHO_MAXIMO_CERTIFICADO + 1024,
  'PUT /api/admin/modelos-certificado/:uid': TAMANHO_MAXIMO_MODELO + 1024,
  // O retrato de um envio para aprovação carrega as respostas de todas as TAGs.
  'POST /api/verificacoes': 8 * 1024 * 1024,
};
/** Rotas que recebem arquivo, e não JSON. */
const ROTAS_ARQUIVO = new Set([
  'PUT /api/sync/midias/:uid',
  'PUT /api/admin/apoio/:uid',
  'PUT /api/pdfs/:uid',
  'PUT /api/verificacoes/:uid/midias/:midia',
  'PUT /api/admin/certificacoes/:id/aprovacao',
  'PUT /api/admin/certificacoes/:id/certificado',
  'PUT /api/admin/modelos-certificado/:uid',
]);

/**
 * `decodeURIComponent` lança erro com "%" malformado. Fora do `try` do
 * servidor, um único endereço como `/api/paineis/%E0%A4%A` derrubava o
 * processo inteiro.
 */
function decodificar(parte: string): string {
  try {
    return decodeURIComponent(parte);
  } catch {
    throw new ErroHttp(400, 'Endereço inválido.');
  }
}

/** Casa "POST /api/paineis/7/solicitacoes" com "POST /api/paineis/:id/solicitacoes". */
function casar(metodo: string, caminho: string) {
  const partesUrl = caminho.split('/').filter(Boolean);

  for (const chave of Object.keys(rotas)) {
    const [metodoRota, padrao] = chave.split(' ');
    if (metodoRota !== metodo) continue;

    const partesPadrao = padrao.split('/').filter(Boolean);
    if (partesPadrao.length !== partesUrl.length) continue;

    const params: Record<string, string> = {};
    let bate = true;
    for (let i = 0; i < partesPadrao.length; i++) {
      const p = partesPadrao[i];
      if (p.startsWith(':')) params[p.slice(1)] = decodificar(partesUrl[i]);
      else if (p !== partesUrl[i]) {
        bate = false;
        break;
      }
    }
    if (bate) return { chave, manipulador: rotas[chave], params };
  }
  return null;
}

function lerBytes(req: IncomingMessage, limite: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const partes: Buffer[] = [];
    let total = 0;
    let excedeu = false;
    req.on('data', (parte: Buffer) => {
      if (excedeu) return;
      total += parte.length;
      if (total > limite) {
        // O resto do corpo é lido e descartado, sem guardar. Derrubar a conexão
        // aqui impedia a resposta 413 de chegar, e a tela dizia "sem conexão".
        excedeu = true;
        partes.length = 0;
        reject(new ErroHttp(413, 'Conteúdo grande demais para enviar de uma vez.'));
        return;
      }
      partes.push(parte);
    });
    req.on('end', () => {
      if (!excedeu) resolve(Buffer.concat(partes));
    });
    req.on('error', reject);
  });
}

async function lerJson(req: IncomingMessage, limite: number): Promise<unknown> {
  const bruto = (await lerBytes(req, limite)).toString('utf8').trim();
  if (!bruto) return {};
  try {
    return JSON.parse(bruto);
  } catch {
    throw new ErroHttp(400, 'Corpo não é JSON válido.');
  }
}

/** Cabeçalhos de segurança de toda resposta; HSTS só quando a conexão é HTTPS. */
function cabecalhosSeguranca(req: IncomingMessage): Record<string, string> {
  const cabecalhos: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    'X-Frame-Options': 'DENY',
  };
  const viaProxyHttps = CONFIAR_PROXY > 0 && req.headers['x-forwarded-proto'] === 'https';
  if (HTTPS_ATIVO || viaProxyHttps) {
    cabecalhos['Strict-Transport-Security'] = 'max-age=15552000';
  }
  return cabecalhos;
}

function responder(req: IncomingMessage, res: ServerResponse, status: number, dados: unknown): void {
  const corpo = JSON.stringify(dados);
  res.writeHead(status, {
    ...cabecalhosSeguranca(req),
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(corpo),
    'Cache-Control': 'no-store',
  });
  res.end(corpo);
}

async function responderArquivo(req: IncomingMessage, res: ServerResponse, arquivo: RespostaArquivo): Promise<void> {
  const aberto = await abrirMidia(arquivo.uid);
  if (!aberto) throw new ErroHttp(404, 'Arquivo não encontrado.');
  res.writeHead(200, {
    ...cabecalhosSeguranca(req),
    'Content-Type': arquivo.mime,
    'Content-Length': aberto.tamanho,
    // A mídia nunca muda depois de gravada: o `uid` é o nome dela.
    'Cache-Control': 'private, max-age=31536000, immutable',
  });
  aberto.stream.pipe(res);
}

// Tudo dentro do `try`, inclusive ler o endereço e escolher a rota: qualquer
// erro que escapasse daqui virava rejeição não tratada, e o Node encerra o
// processo — uma requisição malformada derrubava o servidor para todos.
export async function atender(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    const metodo = req.method ?? 'GET';
    const endereco = new URL(req.url ?? '/', 'http://local');
    const caminho = endereco.pathname;

    // O Vite faz proxy de /api em desenvolvimento, e em produção a aplicação e
    // a API ficam na mesma origem — então não há CORS a liberar aqui. Um
    // `Access-Control-Allow-Origin: *` numa API com sessão seria um furo.
    if (metodo === 'OPTIONS') {
      res.writeHead(204).end();
      return;
    }

    if (!caminho.startsWith('/api/')) {
      // O aplicativo compilado, com a política de segurança que só ele precisa.
      const cabecalhos = {
        ...cabecalhosSeguranca(req),
        'Content-Security-Policy': POLITICA_SEGURANCA,
        'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
      };
      if ((metodo === 'GET' || metodo === 'HEAD') && servirArquivo(decodificar(caminho), res, cabecalhos)) {
        return;
      }
      responder(req, res, 404, { erro: 'Página não encontrada.' });
      return;
    }

    const rota = casar(metodo, caminho);
    if (!rota) {
      responder(req, res, 404, { erro: 'Rota não encontrada.' });
      return;
    }

    const token = tokenDoCabecalho(req.headers.authorization);
    const sessao = await sessaoDoToken(token);
    const limite = LIMITES[rota.chave] ?? LIMITE_JSON;
    const recebeArquivo = ROTAS_ARQUIVO.has(rota.chave);
    // Arquivo grande: o aparelho já o subiu ao armazenamento e só cita o envio.
    const cabecalhoEnvio = req.headers['x-envio'];
    const envioId = recebeArquivo && typeof cabecalhoEnvio === 'string' && cabecalhoEnvio ? cabecalhoEnvio : null;
    if (envioId && !sessao) throw new ErroHttp(401, 'Faça login para continuar.');
    const temCorpo = metodo !== 'GET' && metodo !== 'DELETE';
    const ctx: Contexto = {
      token,
      usuario: sessao?.usuario ?? null,
      perfil: sessao?.perfil ?? null,
      ip: enderecoDoCliente(req.headers['x-forwarded-for'], req.socket.remoteAddress ?? ''),
      corpo: temCorpo && !recebeArquivo ? await lerJson(req, limite) : {},
      corpoBruto: !(temCorpo && recebeArquivo)
        ? undefined
        : envioId
          ? await lerEnvio(sessao!.usuario.id, envioId, limite)
          : await lerBytes(req, limite),
      tipoConteudo: req.headers['content-type'],
      params: rota.params,
      consulta: endereco.searchParams,
    };
    const resultado = await rota.manipulador(ctx);
    // O envio direto só se apaga depois de a rota aceitá-lo; se ela recusou,
    // o aparelho pode tentar de novo com o mesmo arquivo.
    if (envioId && sessao) await apagarEnvio(sessao.usuario.id, envioId).catch(() => undefined);
    if (resultado instanceof RespostaArquivo) await responderArquivo(req, res, resultado);
    else responder(req, res, 200, resultado);
  } catch (erro) {
    if (res.headersSent) {
      res.end();
      return;
    }
    if (erro instanceof ErroHttp) {
      // `codigo` deixa a tela reagir ao motivo (ex.: conta sem papel de
      // administrador) sem depender do texto da mensagem.
      responder(req, res, erro.status, { erro: erro.message, codigo: erro.codigo });
      return;
    }
    if (erro instanceof ErroParametro) {
      responder(req, res, 400, { erro: 'Identificador inválido.' });
      return;
    }
    if (erro instanceof TypeError && erro.message.includes('Invalid URL')) {
      responder(req, res, 400, { erro: 'Endereço inválido.' });
      return;
    }
    console.error('Falha ao tratar a requisição', erro);
    responder(req, res, 500, { erro: 'Falha interna do servidor.' });
  }
}
