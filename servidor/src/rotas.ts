import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from 'zod';
import { plural } from '../../compartilhado/plural.js';
import {
  banco,
  emTransacao,
  statusEfetivo,
  type Painel,
  type Solicitacao,
  type StatusAcesso,
  type StatusSolicitacao,
  type Usuario,
} from './banco.js';
import {
  abrirSessao,
  conferirSenhaDaConta,
  criarHash,
  fecharSessao,
  fecharSessoesAdmin,
  type Perfil,
} from './auth.js';
import type { Signatario } from './paineis.js';
import { deveNascerAdmin, promoverAdmin, quantosAdmins } from './admin.js';
import { registrar, ultimasAlteracoes } from './auditoria.js';
import { erroUnicoResponsavel, exigirPaineisCobertosSem, travarPaineis } from './contas.js';
import { avisar } from './avisos.js';
import { emailsDosResponsaveis, exigirPainelDoAdmin, noEscopo, paineisDoAdmin } from './escopo.js';
import { violaUnicidade } from './bd.js';
import { dataHoraLocal, PASTA_APP } from './configuracao.js';
import { chaveTentativa, esperaRestante, limparFalhas, registrarFalha } from './limite.js';
import { ErroHttp } from './erroHttp.js';
import { moverParaLixeira, removerRegistrosDeMidias } from './midias.js';
import { lerPagina, padraoBusca } from './paginacao.js';
import {
  cadastrarSchema,
  decisaoSchema,
  entrarSchema,
  formularioNovoSchema,
  formularioSchema,
  liberarAcessoSchema,
  paineisDoAdminSchema,
  painelSchema,
  pedidoAdminSchema,
  prazoAcessoSchema,
  primeiroErro,
  publicacaoSchema,
  solicitarSchema,
  tipoChecklistSchema,
  HORAS_MAXIMAS,
  type validadeSchema,
} from './esquemas.js';
import {
  criarParaPainel,
  EdicaoDesatualizada,
  excluir as excluirFormulario,
  existe as formularioExiste,
  listarEntradasPorPainelId,
  listarPublicados,
  obterParaEdicao,
  obterRascunho,
  painelDoFormulario,
  publicar,
  salvarDefinicao,
} from './formularios.js';
import {
  criarTipo,
  ErroTipo,
  excluirTipo,
  listarTipos,
  listarTiposAdmin,
  obterTipo,
  renomearTipo,
} from './tiposChecklist.js';

export { ErroHttp };

export interface Contexto {
  usuario: Usuario | null;
  token: string | null;
  /** Como a sessão foi aberta; nulo sem sessão. */
  perfil: Perfil | null;
  /** Endereço de origem, para o freio de tentativas de senha. */
  ip: string;
  corpo: unknown;
  /** Corpo em bytes, nas rotas que recebem arquivo (fotos sincronizadas). */
  corpoBruto?: Buffer;
  /** `Content-Type` da requisição, nas rotas que recebem arquivo. */
  tipoConteudo?: string;
  params: Record<string, string>;
  /** Parâmetros depois do `?`: página, busca, filtros. */
  consulta: URLSearchParams;
}

/** Resposta que é um arquivo do armazenamento, e não JSON: o servidor o transmite. */
export class RespostaArquivo {
  constructor(
    readonly uid: string,
    readonly mime: string,
  ) {}
}

/** Nunca devolve o hash da senha para o cliente. */
function publico(u: Usuario) {
  return { id: u.id, email: u.email, nome: u.nome, papel: u.papel };
}

export function exigirSessao(ctx: Contexto): Usuario {
  if (!ctx.usuario) throw new ErroHttp(401, 'Faça login para continuar.');
  return ctx.usuario;
}

/**
 * Administração exige as duas coisas a cada pedido: a conta tem o papel de
 * administrador **e** a sessão foi aberta pelo "Entrar como administrador".
 * Conferir o papel aqui, e não só no login, faz a remoção valer na hora.
 */
export function exigirAdmin(ctx: Contexto): Usuario {
  const eu = exigirSessao(ctx);
  if (eu.papel !== 'admin' || ctx.perfil !== 'admin') {
    throw new ErroHttp(403, 'Esta área é só para administradores.', 'nao-admin');
  }
  return eu;
}

/**
 * Confere e-mail e senha com o freio de tentativas. Mesma mensagem para
 * e-mail inexistente e senha errada: responder "não existe conta" entrega a
 * lista de quem trabalha no cliente.
 */
async function autenticar(ctx: Contexto, email: string, senha: string): Promise<Usuario> {
  const chave = chaveTentativa(email, ctx.ip);
  const espera = await esperaRestante(chave);
  if (espera > 0) {
    const minutos = Math.ceil(espera / 60_000);
    throw new ErroHttp(
      429,
      `Muitas tentativas com senha errada. Tente de novo em ${minutos} min.`,
      'bloqueado',
    );
  }

  const usuario = (await banco.prepare('SELECT * FROM usuarios WHERE email = ?').get(email)) as
    | Usuario
    | undefined;
  if (!conferirSenhaDaConta(senha, usuario?.senha) || !usuario) {
    await registrarFalha(chave);
    throw new ErroHttp(401, 'E-mail ou senha incorretos.');
  }
  await limparFalhas(chave);
  // Só depois da senha certa: quem não sabe a senha não descobre que a conta
  // existe e está desativada.
  if (!usuario.ativo) {
    throw new ErroHttp(
      403,
      'Esta conta está desativada. Fale com a administração.',
      'conta-desativada',
    );
  }
  return usuario;
}

async function avisarPedidoAdmin(nome: string, email: string): Promise<void> {
  await avisar({
        assunto: `Pedido para ser administrador: ${nome}`,
        texto: `${nome} (${email}) criou conta e pediu para ser administrador do sistema de verificação de montagem. Confira se o e-mail é mesmo dessa pessoa antes de aprovar.`,
        emails: await emailsDosAdmins(),
        rota: '#/admin?aba=administradores',
      });
}

/** Acesso com prazo dentro desta janela conta como "vencendo". */
const JANELA_VENCENDO_MS = 48 * 3_600_000;

export async function nomeDoPainel(id: number): Promise<string> {
  return ((await banco.prepare('SELECT nome FROM paineis WHERE id = ?').get(id)) as { nome: string } | undefined)?.nome ?? `painel #${id}`;
}

/** "Nome (e-mail)" de uma conta, para o histórico. */
async function nomeDaConta(id: number): Promise<string> {
  const conta = (await banco.prepare('SELECT nome, email FROM usuarios WHERE id = ?').get(id)) as
    | { nome: string; email: string }
    | undefined;
  return conta ? `${conta.nome} (${conta.email})` : `conta #${id}`;
}

/** E-mails dos administradores ativos, para os avisos de pedido novo. */
export async function emailsDosAdmins(): Promise<string[]> {
  return (
    (await banco.prepare("SELECT email FROM usuarios WHERE papel = 'admin' AND ativo = 1").all()) as Array<{
      email: string;
    }>
  ).map((a) => a.email);
}

/** Validade em palavras, para o histórico: "por 2 dias", "até 04/10/2026 11:28". */
function descreverValidade(expiraEm: number | null, agora: number): string {
  if (expiraEm === null) return 'sem prazo';
  const horas = Math.round((expiraEm - agora) / 3_600_000);
  if (horas >= 24 && horas % 24 === 0) return `por ${plural(horas / 24, 'dia', 'dias')}`;
  const data = dataHoraLocal(expiraEm, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  return `até ${data}`;
}

type StatusPedidoAdmin = 'pendente' | 'aprovado' | 'recusado' | 'removido';

async function statusPedidoAdmin(usuarioId: number): Promise<StatusPedidoAdmin | null> {
  const linha = (await banco
      .prepare('SELECT status FROM pedidos_admin WHERE usuarioId = ?')
      .get(usuarioId)) as { status: StatusPedidoAdmin } | undefined;
  return linha?.status ?? null;
}

/** Abre (ou reabre, depois de recusado ou removido) o pedido para ser administrador. */
async function registrarPedidoAdmin(usuarioId: number): Promise<void> {
  await banco
        .prepare(
          `INSERT INTO pedidos_admin (usuarioId, status, criadoEm) VALUES (?, 'pendente', ?)
       ON CONFLICT (usuarioId) DO UPDATE SET
         status = 'pendente', criadoEm = excluded.criadoEm,
         decididoEm = NULL, decididoPor = NULL`,
        )
        .run(usuarioId, Date.now());
}

/** Como o usuário atual se relaciona com um painel. */
export type Acesso = 'dono' | StatusAcesso | 'nenhum';

/** Converte a validade escolhida no instante em que o acesso termina; nulo é sem prazo. */
function calcularExpiracao(validade: z.infer<typeof validadeSchema>, agora: number): number | null {
  if (validade.tipo === 'indeterminado') return null;
  if (validade.tipo === 'horas') return agora + Math.round(validade.horas * 60 * 60 * 1000);
  if (validade.ate <= agora) throw new ErroHttp(400, 'A data escolhida já passou.');
  // O mesmo teto da duração em horas: o ano 9999 passava como data válida.
  if (validade.ate > agora + HORAS_MAXIMAS * 60 * 60 * 1000) {
    throw new ErroHttp(400, 'Prazo longo demais — use "sem prazo".');
  }
  return validade.ate;
}

/** Modelos de certificado disponíveis (`certificados/*.json` da publicação). */
function modelosDeCertificado(): string[] {
  for (const pasta of [join(PASTA_APP, 'certificados'), join('public', 'certificados')]) {
    if (!existsSync(pasta)) continue;
    return readdirSync(pasta)
      .filter((n) => n.endsWith('.json'))
      .map((n) => n.slice(0, -5))
      .sort();
  }
  return [];
}

/** Modelo do certificado e signatário do painel, como o cliente os lê. */
function dadosDeCertificado(l: Record<string, unknown>) {
  return {
    certificado: (l.certificado as string | null) ?? null,
    signatario: l.signatario ? (JSON.parse(String(l.signatario)) as Signatario) : null,
  };
}

interface PainelComAcesso {
  id: number;
  slug: string;
  nome: string;
  descricao: string | null;
  certificado: string | null;
  signatario: Signatario | null;
  responsaveis: string[];
  meuAcesso: Acesso;
  podePreencher: boolean;
  /** Até quando o acesso aprovado vale, ou quando venceu; nulo é sem prazo. */
  acessoExpiraEm: number | null;
  /** Quantos checklists ativos o painel tem. Zero mostra o aviso no cartão. */
  formularios: number;
  /** Dos ativos, quantos emitem certificado (preenchidos numa solicitação). */
  formulariosCertificado: number;
}

/** `painelId` → e-mails dos administradores responsáveis por aquele painel. */
async function mapaResponsaveis(): Promise<Map<number, string[]>> {
  const linhas = (await banco
      .prepare('SELECT painelId, email FROM painel_responsaveis ORDER BY email')
      .all()) as Array<{ painelId: number; email: string }>;
  const mapa = new Map<number, string[]>();
  for (const l of linhas) {
    const atual = mapa.get(l.painelId);
    if (atual) atual.push(l.email);
    else mapa.set(l.painelId, [l.email]);
  }
  return mapa;
}

/**
 * Responsável por painel é sempre um administrador ativo: recusa e-mail de
 * conta que não tem o papel (ou que ainda não existe).
 */
async function exigirResponsaveisAdmin(emails: readonly string[]): Promise<void> {
  const admins = new Set(await emailsDosAdmins());
  const invalidos = emails.filter((e) => !admins.has(e));
  if (invalidos.length) {
    throw new ErroHttp(
      400,
      `Só administradores podem ser responsáveis por um painel. Não são administradores ativos: ${invalidos.join(', ')}.`,
    );
  }
}

/**
 * Confere que o usuário pode preencher o painel agora — a mesma regra para
 * baixar os checklists, sincronizar projetos e enviar solicitações. O código
 * `sem-acesso` é o que o aparelho reconhece.
 */
export async function exigirAcessoAoPainel(eu: Usuario, painelId: number): Promise<void> {
  const painel = (await listarPaineis(eu.id, eu.email)).find((p) => p.id === painelId);
  if (!painel) throw new ErroHttp(404, 'Painel não encontrado.');
  if (!painel.podePreencher) {
    throw new ErroHttp(403, 'O seu acesso a este painel não está liberado.', 'sem-acesso');
  }
}

/** Gera um `slug` estável e único a partir do nome do painel. */
async function gerarSlug(nome: string): Promise<string> {
  const base =
    nome
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'painel';

  let slug = base;
  let n = 2;
  while ((await banco.prepare('SELECT 1 FROM paineis WHERE slug = ?').get(slug))) {
    slug = `${base}-${n++}`;
  }
  return slug;
}

/**
 * Os quatro painéis com a situação do usuário em cada um.
 *
 * `podePreencher` é a resposta oficial da pergunta "esta pessoa pode registrar
 * as checagens deste painel?". A tela obedece a ela, painel por painel — uma
 * aprovação em SEN Plus não abre MNS.
 */
export async function listarPaineis(usuarioId: number, email: string): Promise<PainelComAcesso[]> {
  const linhas = (await banco
      .prepare(
        `SELECT p.id, p.slug, p.nome, p.descricao, p.certificado, p.signatario,
              s.status AS statusSolicitacao, s.expiraEm AS acessoExpiraEm,
              (SELECT COUNT(*) FROM formularios f
                WHERE f.painelId = p.id AND f.ativo = 1 AND f.revisaoAtual IS NOT NULL) AS formularios,
              (SELECT COUNT(*) FROM formularios f
                 JOIN formularios_revisoes r ON r.formId = f.id AND r.numero = f.revisaoAtual
                WHERE f.painelId = p.id AND f.ativo = 1
                  AND (r.definicao::jsonb ->> 'emiteCertificado') = 'true') AS formulariosCertificado
         FROM paineis p
         LEFT JOIN solicitacoes s ON s.painelId = p.id AND s.usuarioId = ?
        ORDER BY p.ordem, p.id`,
      )
      .all(usuarioId)) as Array<Record<string, unknown>>;

  const responsaveis = await mapaResponsaveis();
  const agora = Date.now();
  const ehAdmin =
    ((await banco.prepare('SELECT papel FROM usuarios WHERE id = ?').get(usuarioId)) as
      | { papel: string }
      | undefined)?.papel === 'admin';

  return linhas.map((l) => {
    const id = Number(l.id);
    const lista = responsaveis.get(id) ?? [];
    // Responsável é sempre administrador: quem perdeu o papel deixa de valer.
    const souResponsavel = ehAdmin && lista.includes(email);
    const expiraEm = l.acessoExpiraEm === null ? null : Number(l.acessoExpiraEm);
    const status = l.statusSolicitacao as StatusSolicitacao | null;
    const meuAcesso: Acesso = souResponsavel
      ? 'dono'
      : status
        ? statusEfetivo(status, expiraEm, agora)
        : 'nenhum';
    return {
      id,
      slug: String(l.slug),
      nome: String(l.nome),
      descricao: (l.descricao as string | null) ?? null,
      ...dadosDeCertificado(l),
      responsaveis: lista,
      meuAcesso,
      // O administrador responsável preenche o painel dele sem pedir nada a ninguém.
      podePreencher: meuAcesso === 'dono' || meuAcesso === 'aprovada',
      acessoExpiraEm: meuAcesso === 'aprovada' || meuAcesso === 'expirada' ? expiraEm : null,
      formularios: Number(l.formularios),
      formulariosCertificado: Number(l.formulariosCertificado),
    };
  });
}

type Manipulador = (ctx: Contexto) => unknown;

/** Aviso de edição simultânea: quem gravou o checklist por último. */
async function quemAlterouAntes(eu: Usuario, formId: string): Promise<string> {
  const ultima = (await banco
    .prepare(
      `SELECT autorId, autorNome FROM auditoria WHERE alvoTipo = 'checklist' AND alvoId = ? ORDER BY em DESC LIMIT 1`,
    )
    .get(formId)) as { autorId: number | null; autorNome: string } | undefined;
  if (ultima && Number(ultima.autorId) === eu.id) {
    return 'Você alterou este checklist em outra janela ou aparelho depois que esta tela foi aberta.';
  }
  return `${ultima?.autorNome ?? 'Outra pessoa'} alterou este checklist depois que esta tela foi aberta.`;
}

/** Traduz a regra de negócio dos tipos de checklist em resposta 400. */
async function comErroDeTipo<T>(corpo: () => Promise<T>): Promise<T> {
  // `await` aqui dentro: sem ele, a rejeição escapava do try e virava 500.
  try {
    return await corpo();
  } catch (erro) {
    if (erro instanceof ErroTipo) throw new ErroHttp(400, erro.message);
    throw erro;
  }
}

/**
 * Único caminho que deixa um acesso aprovado, para o "Liberar acesso" (por
 * pessoa e painel) e para o prazo de uma linha da lista: o histórico ganha o
 * mesmo verbo para a mesma situação, seja qual for o botão usado.
 *  - sem registro anterior ......... "liberou acesso"
 *  - pedido pendente ............... "aprovou o pedido de acesso"
 *  - acesso valendo ................ "alterou o prazo do acesso"
 *  - vencido, retirado ou recusado . "reativou o acesso"
 */
async function aprovarAcesso(
  painelId: number,
  usuarioId: number,
  expiraEm: number | null,
  autor: Usuario,
  agora: number,
): Promise<void> {
  const linha = (await banco
      .prepare('SELECT id, status, expiraEm FROM solicitacoes WHERE painelId = ? AND usuarioId = ?')
      .get(painelId, usuarioId)) as Pick<Solicitacao, 'id' | 'status' | 'expiraEm'> | undefined;
  const antes = linha ? statusEfetivo(linha.status, linha.expiraEm, agora) : null;

  await banco
        .prepare(
          `INSERT INTO solicitacoes
         (painelId, usuarioId, status, criadoEm, decididoEm, decididoPor, expiraEm)
       VALUES (?, ?, 'aprovada', ?, ?, ?, ?)
       ON CONFLICT (painelId, usuarioId) DO UPDATE SET
         status = 'aprovada', decididoEm = excluded.decididoEm,
         decididoPor = excluded.decididoPor, expiraEm = excluded.expiraEm`,
        )
        .run(painelId, usuarioId, agora, agora, autor.id, expiraEm);

  await registrar({
        autor,
        acao:
          antes === null
            ? 'liberou acesso'
            : antes === 'pendente'
              ? 'aprovou o pedido de acesso'
              : antes === 'aprovada'
                ? 'alterou o prazo do acesso'
                : 'reativou o acesso',
        alvoTipo: 'acesso',
        alvoId: usuarioId,
        alvo: await nomeDaConta(usuarioId),
        detalhe: `${(await nomeDoPainel(painelId))} — ${descreverValidade(expiraEm, agora)}`,
      });
}

export const rotas: Record<string, Manipulador> = {
  /**
   * Cria a conta na primeira vez que o e-mail aparece.
   *
   * Com `perfil: 'admin'`, a conta nasce de montador e com o pedido para ser
   * administrador aberto: o papel só vem quando outro administrador aprovar,
   * e por isso não abre sessão nenhuma. A exceção é o administrador inicial,
   * enquanto não houver nenhum — não existiria quem aprovar.
   */
  'POST /api/cadastro': async (ctx) => {
    const r = cadastrarSchema.safeParse(ctx.corpo);
    if (!r.success) throw new ErroHttp(400, primeiroErro(r.error));
    const { email, senha, nome, perfil } = r.data;

    const existente = await banco.prepare('SELECT id FROM usuarios WHERE email = ?').get(email);
    if (existente) {
      throw new ErroHttp(409, 'Já existe conta com este e-mail. Entre com a sua senha.');
    }

    const papel = (await deveNascerAdmin(email)) ? 'admin' : 'montador';
    const aguardaAprovacao = perfil === 'admin' && papel !== 'admin';

    let id: number;
    try {
      id = (await emTransacao(async () => {
              const info = (await banco
                .prepare(
                  'INSERT INTO usuarios (email, nome, senha, criadoEm, papel) VALUES (?, ?, ?, ?, ?) RETURNING id',
                )
                .get(email, nome, criarHash(senha), Date.now(), papel)) as { id: number };
              const novo = Number(info.id);
              if (aguardaAprovacao) await registrarPedidoAdmin(novo);
              return novo;
            }));
    } catch (erro) {
      // Outro processo no mesmo banco (o comando de socorro, um segundo
      // servidor) criou a conta entre a consulta acima e esta gravação.
      if (violaUnicidade(erro)) {
        throw new ErroHttp(409, 'Já existe conta com este e-mail. Entre com a sua senha.');
      }
      throw erro;
    }

    if (aguardaAprovacao) {
      await avisarPedidoAdmin(nome, email);
      return { pedidoAdmin: 'pendente' };
    }

    const { token, expiraEm } = await abrirSessao(id, perfil);
    return { token, expiraEm, perfil, usuario: { id, email, nome, papel } };
  },

  'POST /api/sessao': async (ctx) => {
    const r = entrarSchema.safeParse(ctx.corpo);
    if (!r.success) throw new ErroHttp(400, primeiroErro(r.error));
    const { email, senha, perfil } = r.data;

    const usuario = await autenticar(ctx, email, senha);

    // A senha confere, mas a conta não tem o papel: a tela oferece pedir.
    if (perfil === 'admin' && usuario.papel !== 'admin') {
      const pedido = await statusPedidoAdmin(usuario.id);
      if (pedido === 'pendente') {
        throw new ErroHttp(
          403,
          'O seu pedido para ser administrador ainda aguarda a aprovação de outro administrador.',
          'admin-pendente',
        );
      }
      throw new ErroHttp(
        403,
        pedido === 'recusado'
          ? 'O seu pedido para ser administrador foi recusado.'
          : 'Esta conta não é de administrador.',
        'nao-admin',
      );
    }

    const { token, expiraEm } = await abrirSessao(usuario.id, perfil);
    await banco.prepare('UPDATE usuarios SET ultimoAcessoEm = ? WHERE id = ?').run(Date.now(), usuario.id);
    return { token, expiraEm, perfil, usuario: publico(usuario) };
  },

  /** Conta já existente pedindo para ser administrador; prova quem é com a senha. */
  'POST /api/pedidos-admin': async (ctx) => {
    const r = pedidoAdminSchema.safeParse(ctx.corpo);
    if (!r.success) throw new ErroHttp(400, primeiroErro(r.error));
    const usuario = await autenticar(ctx, r.data.email, r.data.senha);

    if (usuario.papel === 'admin') {
      throw new ErroHttp(400, 'Esta conta já é de administrador. Entre como administrador.');
    }
    if ((await statusPedidoAdmin(usuario.id)) === 'pendente') {
      throw new ErroHttp(409, 'O seu pedido já aguarda aprovação.', 'admin-pendente');
    }
    await registrarPedidoAdmin(usuario.id);
    await avisarPedidoAdmin(usuario.nome, usuario.email);
    return { pedidoAdmin: 'pendente' };
  },

  'GET /api/sessao': (ctx) => {
    const eu = exigirSessao(ctx);
    // Sessão de administrador de quem perdeu o papel vale só como montador.
    return { usuario: publico(eu), perfil: eu.papel === 'admin' ? ctx.perfil : 'montador' };
  },

  'DELETE /api/sessao': async (ctx) => {
    if (ctx.token) await fecharSessao(ctx.token);
    return { ok: true };
  },

  'GET /api/paineis': async (ctx) => {
    const eu = exigirSessao(ctx);
    // Os nomes dos tipos de checklist vão junto: o aparelho guarda e usa
    // nas telas e no PDF, também sem rede.
    return { paineis: await listarPaineis(eu.id, eu.email), tiposChecklist: await listarTipos() };
  },

  /**
   * Catálogo aberto dos painéis, sem sessão: a tela de login precisa mostrar
   * a lista para a pessoa escolher antes de ter conta. Devolve só nome e
   * descrição — nem responsável, nem quem pediu acesso.
   */
  'GET /api/paineis/publicos': async () => {
    const linhas = (await banco
          .prepare('SELECT id, slug, nome, descricao FROM paineis ORDER BY ordem')
          .all()) as Array<Record<string, unknown>>;
    return {
      paineis: linhas.map((l) => ({
        id: Number(l.id),
        slug: String(l.slug),
        nome: String(l.nome),
        descricao: (l.descricao as string | null) ?? null,
      })),
    };
  },

  /**
   * Checklists de um painel, com a definição inteira.
   *
   * É o que o aparelho baixa uma vez e guarda para trabalhar offline, então
   * devolve tudo de uma vez em vez de um pedido por formulário. Exige acesso
   * liberado àquele painel: a definição descreve o produto do cliente.
   */
  'GET /api/paineis/:id/formularios': async (ctx) => {
    const eu = exigirSessao(ctx);
    const painelId = Number(ctx.params.id);
    await exigirAcessoAoPainel(eu, painelId);

    return { formularios: await listarPublicados(painelId) };
  },

  'POST /api/paineis/:id/solicitacoes': async (ctx) => {
    const eu = exigirSessao(ctx);
    const r = solicitarSchema.safeParse(ctx.corpo);
    if (!r.success) throw new ErroHttp(400, primeiroErro(r.error));

    const painelId = Number(ctx.params.id);
    const painel = (await banco.prepare('SELECT * FROM paineis WHERE id = ?').get(painelId)) as
      | Painel
      | undefined;
    if (!painel) throw new ErroHttp(404, 'Painel não encontrado.');
    const souResponsavel = await banco
          .prepare('SELECT 1 FROM painel_responsaveis WHERE painelId = ? AND email = ?')
          .get(painelId, eu.email);
    if (souResponsavel) {
      throw new ErroHttp(400, 'Você é responsável por este painel; já tem acesso.');
    }

    const atual = (await banco
          .prepare('SELECT * FROM solicitacoes WHERE painelId = ? AND usuarioId = ?')
          .get(painelId, eu.id)) as Solicitacao | undefined;

    // Aprovação vencida ou retirada não segura ninguém: pede-se de novo.
    if (atual && statusEfetivo(atual.status, atual.expiraEm) === 'aprovada') {
      throw new ErroHttp(400, 'Você já tem acesso a este painel.');
    }
    if (atual?.status === 'pendente') {
      throw new ErroHttp(400, 'O seu pedido já está aguardando a decisão da administração.');
    }

    const agora = Date.now();
    // `ON CONFLICT` cobre o caso de reenvio depois de uma recusa: o pedido
    // volta a pendente em vez de estourar a chave única.
    await banco
            .prepare(
              `INSERT INTO solicitacoes (painelId, usuarioId, status, mensagem, criadoEm)
         VALUES (?, ?, 'pendente', ?, ?)
         ON CONFLICT (painelId, usuarioId) DO UPDATE SET
           status = 'pendente', mensagem = excluded.mensagem, criadoEm = excluded.criadoEm,
           decididoEm = NULL, decididoPor = NULL, expiraEm = NULL`,
            )
            .run(painelId, eu.id, r.data.mensagem ?? null, agora);

    await avisar({
            assunto: `Pedido de acesso: ${painel.nome}`,
            texto:
              `${eu.nome} (${eu.email}) pediu acesso ao painel ${painel.nome}.` +
              (r.data.mensagem ? `\nMensagem: "${r.data.mensagem}"` : '') +
              '\n\nAprove ou recuse em Administração → Acessos.',
            emails: await emailsDosResponsaveis(painelId),
            rota: '#/admin?aba=acessos',
          });

    return { painel: (await listarPaineis(eu.id, eu.email)).find((p) => p.id === painelId) };
  },

  // ---------------------------------------------------------------- admin

  /** Contadores para os selos do cabeçalho e das abas. */
  'GET /api/admin/resumo': async (ctx) => {
    const meus = await paineisDoAdmin(exigirAdmin(ctx));
    const contar = async (sql: string) => Number(((await banco.prepare(sql).get()) as { n: number }).n);
    return {
      // Zero mostra o aviso de que nenhum painel foi atribuído.
      paineis: meus.size,
      pedidosAdmin: await contar("SELECT COUNT(*) AS n FROM pedidos_admin WHERE status = 'pendente'"),
      acessosPendentes: await contar(
              `SELECT COUNT(*) AS n FROM solicitacoes WHERE status = 'pendente' AND ${noEscopo(meus, 'painelId')}`,
            ),
      // Selos das abas Aprovações (PDF do projeto) e Certificados (checklist
      // que contém certificado, e as solicitações antigas).
      verificacoesPendentes: await contar(
              `SELECT COUNT(*) AS n FROM verificacoes
                WHERE estado = 'aguardando' AND categoria = 'verificacao' AND ${noEscopo(meus, 'painelId')}`,
            ),
      certificadosPendentes: await contar(
              `SELECT COUNT(*) AS n FROM verificacoes
                WHERE estado = 'aguardando' AND categoria = 'certificado' AND ${noEscopo(meus, 'painelId')}`,
            ),
      certificacoesPendentes: await contar(
              `SELECT COUNT(*) AS n FROM certificacoes WHERE estado = 'enviada' AND ${noEscopo(meus, 'painelId')}`,
            ),
    };
  },

  // ------------------------------------------- admin › administradores

  /** Quem é administrador e de quais painéis, e quem pediu para ser. */
  'GET /api/admin/administradores': async (ctx) => {
    exigirAdmin(ctx);

    const administradores = (await banco
          .prepare(
            `SELECT u.id, u.nome, u.email, p.decididoEm AS aprovadoEm, d.nome AS aprovadoPor
           FROM usuarios u
           LEFT JOIN pedidos_admin p ON p.usuarioId = u.id AND p.status = 'aprovado'
           LEFT JOIN usuarios d ON d.id = p.decididoPor
          WHERE u.papel = 'admin'
          ORDER BY lower(u.nome)`,
          )
          .all()) as Array<Record<string, unknown>>;

    const pedidos = (await banco
          .prepare(
            `SELECT p.id, p.status, p.criadoEm, p.decididoEm, d.nome AS decididoPor,
                u.id AS usuarioId, u.nome, u.email, u.criadoEm AS contaCriadaEm
           FROM pedidos_admin p
           JOIN usuarios u ON u.id = p.usuarioId
           LEFT JOIN usuarios d ON d.id = p.decididoPor
          WHERE p.status = 'pendente'
          ORDER BY p.criadoEm DESC
          LIMIT 50`,
          )
          .all()) as Array<Record<string, unknown>>;

    const paineis = (await banco.prepare('SELECT id, nome FROM paineis ORDER BY ordem, id').all()) as Array<{
      id: number;
      nome: string;
    }>;
    const responsaveis = await mapaResponsaveis();
    const ativos = new Set(await emailsDosAdmins());

    return {
      // Responsáveis que valem: só administradores ativos.
      paineis: paineis.map((p) => ({
        id: Number(p.id),
        nome: p.nome,
        responsaveis: (responsaveis.get(Number(p.id)) ?? []).filter((e) => ativos.has(e)),
      })),
      administradores: administradores.map((a) => ({
        id: Number(a.id),
        nome: String(a.nome),
        email: String(a.email),
        painelIds: paineis.map((p) => Number(p.id)).filter((id) => responsaveis.get(id)?.includes(String(a.email))),
        // Sem aprovação registrada é o administrador inicial.
        aprovadoEm: a.aprovadoEm === null ? null : Number(a.aprovadoEm),
        aprovadoPor: (a.aprovadoPor as string | null) ?? null,
      })),
      pedidos: pedidos.map((p) => ({
        id: Number(p.id),
        status: p.status as StatusPedidoAdmin,
        criadoEm: Number(p.criadoEm),
        decididoEm: p.decididoEm === null ? null : Number(p.decididoEm),
        decididoPor: (p.decididoPor as string | null) ?? null,
        usuario: {
          id: Number(p.usuarioId),
          nome: String(p.nome),
          email: String(p.email),
          criadoEm: Number(p.contaCriadaEm),
        },
      })),
    };
  },

  'POST /api/admin/pedidos-admin/:id/decisao': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const r = decisaoSchema.safeParse(ctx.corpo);
    if (!r.success) throw new ErroHttp(400, primeiroErro(r.error));

    const id = Number(ctx.params.id);
    const pedido = (await banco.prepare('SELECT usuarioId, status FROM pedidos_admin WHERE id = ?').get(id)) as
      | { usuarioId: number; status: StatusPedidoAdmin }
      | undefined;
    if (!pedido) throw new ErroHttp(404, 'Pedido não encontrado.');
    if (pedido.status !== 'pendente') throw new ErroHttp(409, 'Este pedido já foi decidido.');

    const pessoa = await nomeDaConta(pedido.usuarioId);
    await emTransacao(async () => {
            await banco
                      .prepare(
                        'UPDATE pedidos_admin SET status = ?, decididoEm = ?, decididoPor = ? WHERE id = ?',
                      )
                      .run(r.data.aprovar ? 'aprovado' : 'recusado', Date.now(), eu.id, id);
            if (r.data.aprovar) {
              await promoverAdmin(pedido.usuarioId, eu);
            } else {
              await registrar({
                          autor: eu,
                          acao: 'recusou o pedido de administrador',
                          alvoTipo: 'administrador',
                          alvoId: pedido.usuarioId,
                          alvo: pessoa,
                        });
            }
          });
    return { ok: true };
  },

  /**
   * Define os painéis de que um administrador é responsável. Vale a lista
   * inteira: painel fora dela deixa de ser dele, desde que sobre outro
   * administrador ativo como responsável.
   */
  'PUT /api/admin/administradores/:id/paineis': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const r = paineisDoAdminSchema.safeParse(ctx.corpo);
    if (!r.success) throw new ErroHttp(400, primeiroErro(r.error));
    const id = Number(ctx.params.id);
    const alvo = (await banco.prepare('SELECT nome, email, papel FROM usuarios WHERE id = ?').get(id)) as
      | { nome: string; email: string; papel: string }
      | undefined;
    if (!alvo || alvo.papel !== 'admin') throw new ErroHttp(404, 'Administrador não encontrado.');

    await emTransacao(async () => {
      await travarPaineis();
      const paineis = (await banco.prepare('SELECT id, nome FROM paineis ORDER BY ordem, id').all()) as Array<{
        id: number;
        nome: string;
      }>;
      const pedidos = new Set(r.data.painelIds);
      const existentes = new Set(paineis.map((p) => Number(p.id)));
      if ([...pedidos].some((p) => !existentes.has(p))) throw new ErroHttp(404, 'Painel não encontrado.');

      const responsaveis = await mapaResponsaveis();
      const ehDele = (p: { id: number }) => responsaveis.get(Number(p.id))?.includes(alvo.email) ?? false;
      const entraram = paineis.filter((p) => pedidos.has(Number(p.id)) && !ehDele(p));
      const sairam = paineis.filter((p) => !pedidos.has(Number(p.id)) && ehDele(p));
      if (!entraram.length && !sairam.length) return;

      if (entraram.length) await exigirResponsaveisAdmin([alvo.email]);
      const ativos = new Set(await emailsDosAdmins());
      const descobertos = sairam.filter(
        (p) => !responsaveis.get(Number(p.id))!.some((e) => e !== alvo.email && ativos.has(e)),
      );
      if (descobertos.length) throw erroUnicoResponsavel(descobertos.map((p) => p.nome));

      const inserir = banco.prepare('INSERT OR IGNORE INTO painel_responsaveis (painelId, email) VALUES (?, ?)');
      for (const p of entraram) await inserir.run(p.id, alvo.email);
      const retirar = banco.prepare('DELETE FROM painel_responsaveis WHERE painelId = ? AND email = ?');
      for (const p of sairam) await retirar.run(p.id, alvo.email);

      const nomes = (lista: Array<{ nome: string }>) => lista.map((p) => p.nome).join(', ');
      await registrar({
        autor: eu,
        acao: 'alterou os painéis do administrador',
        alvoTipo: 'administrador',
        alvoId: id,
        alvo: `${alvo.nome} (${alvo.email})`,
        detalhe: [
          entraram.length ? `passa a ser responsável por: ${nomes(entraram)}` : '',
          sairam.length ? `deixa de ser responsável por: ${nomes(sairam)}` : '',
        ]
          .filter(Boolean)
          .join('; '),
      });
    });
    return { ok: true };
  },

  /**
   * Tira o papel de administrador. A conta continua valendo para montagem;
   * as sessões de administrador dela caem na hora. Ninguém tira o próprio
   * papel — assim sempre sobra pelo menos um administrador.
   */
  'DELETE /api/admin/administradores/:id': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const id = Number(ctx.params.id);
    if (id === eu.id) {
      throw new ErroHttp(400, 'Você não pode tirar o seu próprio papel. Peça a outro administrador.');
    }
    const alvo = (await banco.prepare('SELECT email, papel, ativo FROM usuarios WHERE id = ?').get(id)) as
      | Pick<Usuario, 'email' | 'papel' | 'ativo'>
      | undefined;
    if (!alvo || alvo.papel !== 'admin') throw new ErroHttp(404, 'Administrador não encontrado.');

    const agora = Date.now();
    await emTransacao(async () => {
            await exigirPaineisCobertosSem(alvo);
            await banco.prepare("UPDATE usuarios SET papel = 'montador' WHERE id = ?").run(id);
            await banco
                      .prepare(
                        `INSERT INTO pedidos_admin (usuarioId, status, criadoEm, decididoEm, decididoPor)
           VALUES (?, 'removido', ?, ?, ?)
           ON CONFLICT (usuarioId) DO UPDATE SET
             status = 'removido', decididoEm = excluded.decididoEm,
             decididoPor = excluded.decididoPor`,
                      )
                      .run(id, agora, agora, eu.id);
            await registrar({
                      autor: eu,
                      acao: 'tirou o papel de administrador',
                      alvoTipo: 'administrador',
                      alvoId: id,
                      alvo: await nomeDaConta(id),
                    });
          });
    await fecharSessoesAdmin(id);
    return { ok: true, restantes: await quantosAdmins() };
  },

  // ---------------------------------------------------- admin › painéis

  'GET /api/admin/paineis': async (ctx) => {
    const meus = await paineisDoAdmin(exigirAdmin(ctx));
    const linhas = (await banco
          .prepare(
            `SELECT id, slug, nome, descricao, certificado, signatario, ordem, criadoEm FROM paineis
              WHERE ${noEscopo(meus, 'id')} ORDER BY ordem, id`,
          )
          .all()) as Array<Record<string, unknown>>;
    const responsaveis = await mapaResponsaveis();
    const contagem = (await banco
          .prepare(
            `SELECT painelId, COUNT(*) AS n FROM solicitacoes
          WHERE status = 'aprovada' AND (expiraEm IS NULL OR expiraEm > ?)
          GROUP BY painelId`,
          )
          .all(Date.now())) as Array<{ painelId: number; n: number }>;
    const aprovados = new Map(contagem.map((c) => [c.painelId, Number(c.n)]));
    // Quem mexeu por último em cada painel e checklist, vindo do histórico.
    const edicoesPainel = await ultimasAlteracoes('painel');
    const edicoesChecklist = await ultimasAlteracoes('checklist');

    return {
      modelosCertificado: modelosDeCertificado(),
      tiposChecklist: await listarTiposAdmin(),
      paineis: await Promise.all(linhas.map(async (l) => {
        const id = Number(l.id);
        return {
          id,
          slug: String(l.slug),
          nome: String(l.nome),
          descricao: (l.descricao as string | null) ?? null,
          ...dadosDeCertificado(l),
          responsaveis: responsaveis.get(id) ?? [],
          montadoresAprovados: aprovados.get(id) ?? 0,
          editado: edicoesPainel.get(String(id)) ?? null,
          // Resumo, sem as definições inteiras: a tela mostra nome, tipo e
          // quantas etapas cada checklist tem, e só o editor baixa o conteúdo.
          formularios: (await listarEntradasPorPainelId(id)).map((f) => ({
            ...f,
            editado: edicoesChecklist.get(f.id) ?? null,
          })),
        };
      })),
    };
  },

  'POST /api/admin/paineis': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const r = painelSchema.safeParse(ctx.corpo);
    if (!r.success) throw new ErroHttp(400, primeiroErro(r.error));
    const { nome, descricao, responsaveis, certificado, signatario } = r.data;
    await exigirResponsaveisAdmin(responsaveis);

    const proxima = (await banco.prepare('SELECT COALESCE(MAX(ordem), -1) + 1 AS n FROM paineis').get()) as {
      n: number;
    };

    const { id, formularioId } = await emTransacao(async () => {
          const slug = await gerarSlug(nome);
          const info = await banco
                  .prepare(
                    `INSERT INTO paineis (slug, nome, descricao, ordem, criadoEm, certificado, signatario)
           VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
                  )
                  .get(
                    slug,
                    nome,
                    descricao ?? null,
                    Number(proxima.n),
                    Date.now(),
                    certificado ?? null,
                    signatario ? JSON.stringify(signatario) : null,
                  );
          const painelId = Number((info as { id: number }).id);
          const inserir = banco.prepare(
            'INSERT OR IGNORE INTO painel_responsaveis (painelId, email) VALUES (?, ?)',
          );
          for (const email of responsaveis) await inserir.run(painelId, email);
          // O painel nasce com o checklist de montagem em branco: cadastrar o
          // painel e ter onde montar as checagens é um só passo.
          const checklist = await criarParaPainel({
                  painelId,
                  painelSlug: slug,
                  painelNome: nome,
                });
          await registrar({
                    autor: eu,
                    acao: 'cadastrou o painel',
                    alvoTipo: 'painel',
                    alvoId: painelId,
                    alvo: nome,
                    detalhe: `Responsáveis: ${responsaveis.join(', ')}`,
                  });
          return { id: painelId, formularioId: checklist.id };
        });

    return { id, formularioId };
  },

  'PUT /api/admin/paineis/:id': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const r = painelSchema.safeParse(ctx.corpo);
    if (!r.success) throw new ErroHttp(400, primeiroErro(r.error));
    const { nome, descricao, responsaveis, certificado, signatario } = r.data;
    await exigirResponsaveisAdmin(responsaveis);

    const id = Number(ctx.params.id);
    const antes = (await banco.prepare('SELECT nome, certificado FROM paineis WHERE id = ?').get(id)) as
      | { nome: string; certificado: string | null }
      | undefined;
    if (!antes) throw new ErroHttp(404, 'Painel não encontrado.');
    await exigirPainelDoAdmin(eu, id);
    const responsaveisAntes = (await mapaResponsaveis()).get(id) ?? [];

    // O `slug` não muda ao renomear: ele amarra o painel aos formulários do
    // catálogo e aos projetos já gravados nos aparelhos.
    await emTransacao(async () => {
            await travarPaineis();
            await banco
                      .prepare(
                        'UPDATE paineis SET nome = ?, descricao = ?, certificado = ?, signatario = ? WHERE id = ?',
                      )
                      .run(
                        nome,
                        descricao ?? null,
                        certificado ?? null,
                        signatario ? JSON.stringify(signatario) : null,
                        id,
                      );
            await banco.prepare('DELETE FROM painel_responsaveis WHERE painelId = ?').run(id);
            const inserir = banco.prepare(
              'INSERT OR IGNORE INTO painel_responsaveis (painelId, email) VALUES (?, ?)',
            );
            for (const email of responsaveis) await inserir.run(id, email);

            // O que mudou, em palavras: o histórico mostra o antes e o depois.
            const mudancas: string[] = [];
            if (antes.nome !== nome) mudancas.push(`nome: ${antes.nome} → ${nome}`);
            if (antes.certificado !== (certificado ?? null)) {
              mudancas.push(`modelo do certificado: ${antes.certificado ?? '—'} → ${certificado ?? '—'}`);
            }
            const entraram = responsaveis.filter((e) => !responsaveisAntes.includes(e));
            const sairam = responsaveisAntes.filter((e) => !responsaveis.includes(e));
            if (entraram.length) mudancas.push(`passam a ser responsáveis: ${entraram.join(', ')}`);
            if (sairam.length) mudancas.push(`deixam de ser responsáveis: ${sairam.join(', ')}`);
            if (mudancas.length) {
              await registrar({
                          autor: eu,
                          acao: 'editou o painel',
                          alvoTipo: 'painel',
                          alvoId: id,
                          alvo: nome,
                          detalhe: mudancas.join('; '),
                        });
            }
          });

    return { ok: true };
  },

  'DELETE /api/admin/paineis/:id': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const id = Number(ctx.params.id);
    const painel = (await banco.prepare('SELECT nome FROM paineis WHERE id = ?').get(id)) as
      | { nome: string }
      | undefined;
    if (!painel) throw new ErroHttp(404, 'Painel não encontrado.');
    await exigirPainelDoAdmin(eu, id);
    // As solicitações, os responsáveis e as cópias sincronizadas saem em
    // cascata. O que está só nos aparelhos não é tocado. As fotos vão para a
    // lixeira depois da transação, como em toda exclusão.
    const fotos = await emTransacao(async () => {
          const uids = await removerRegistrosDeMidias({ painelId: id });
          await banco.prepare('DELETE FROM paineis WHERE id = ?').run(id);
          await registrar({ autor: eu, acao: 'excluiu o painel', alvoTipo: 'painel', alvoId: id, alvo: painel.nome });
          return uids;
        });
    await moverParaLixeira(fotos);
    return { ok: true };
  },

  // --------------------------------------------------- admin › acessos

  /**
   * Os acessos dos painéis do administrador, agrupados por conta — a página é de
   * contas —, mais os painéis que a tela precisa para liberar um acesso novo.
   * `agora` é o relógio do servidor: a contagem regressiva da tela se acerta
   * por ele, e não pelo do aparelho.
   */
  'GET /api/admin/acessos': async (ctx) => {
    const meus = await paineisDoAdmin(exigirAdmin(ctx));
    const agora = Date.now();
    const { pagina, porPagina, deslocamento } = lerPagina(ctx.consulta, 25);
    const filtro = ctx.consulta.get('filtro') ?? 'todos';
    const busca = (ctx.consulta.get('busca') ?? '').trim();
    const painelId = Number(ctx.consulta.get('painel')) || null;

    const condicoes = [noEscopo(meus, 's.painelId')];
    const valores: Array<string | number> = [];
    if (painelId) {
      condicoes.push('s.painelId = ?');
      valores.push(painelId);
    }
    if (busca) {
      condicoes.push("(lower(u.nome) LIKE ? ESCAPE '\\' OR lower(u.email) LIKE ? ESCAPE '\\')");
      valores.push(padraoBusca(busca), padraoBusca(busca));
    }
    if (filtro === 'ativos') {
      condicoes.push("s.status = 'aprovada' AND (s.expiraEm IS NULL OR s.expiraEm > ?)");
      valores.push(agora);
    } else if (filtro === 'vencendo') {
      condicoes.push("s.status = 'aprovada' AND s.expiraEm > ? AND s.expiraEm <= ?");
      valores.push(agora, agora + JANELA_VENCENDO_MS);
    } else if (filtro === 'pendentes') {
      condicoes.push("s.status = 'pendente'");
    } else if (filtro === 'encerrados') {
      condicoes.push("(s.status IN ('recusada', 'revogada') OR (s.status = 'aprovada' AND s.expiraEm <= ?))");
      valores.push(agora);
    }
    const onde = `WHERE ${condicoes.join(' AND ')}`;
    const base = `FROM solicitacoes s
           JOIN paineis  p ON p.id = s.painelId
           JOIN usuarios u ON u.id = s.usuarioId
           LEFT JOIN usuarios d ON d.id = s.decididoPor
          ${onde}`;
    // Ordem de leitura: primeiro o que pede decisão, depois o que vence
    // antes, depois o acesso sem prazo, e por fim o histórico.
    const peso = `CASE WHEN s.status = 'pendente' THEN 0
                     WHEN s.status = 'aprovada' AND s.expiraEm > ? THEN 1
                     WHEN s.status = 'aprovada' AND s.expiraEm IS NULL THEN 2
                     ELSE 3 END`;

    // A página é de contas, e não de registros: cada conta vem inteira, com
    // todos os seus painéis, e nunca fica dividida entre duas páginas.
    const total = Number(
      ((await banco.prepare(`SELECT COUNT(DISTINCT s.usuarioId) AS n ${base}`).get(...valores)) as { n: number }).n,
    );
    const contasDaPagina = (
      (await banco
                .prepare(
                  `SELECT usuarioId FROM (
                     SELECT s.usuarioId,
                            MIN(${peso}) AS pesoConta,
                            MIN(CASE WHEN (${peso}) = 1 THEN s.expiraEm END) AS venceAntes,
                            MAX(COALESCE(s.decididoEm, s.criadoEm)) AS recente
                       ${base}
                      GROUP BY s.usuarioId
                   ) contas
            ORDER BY pesoConta, CASE WHEN pesoConta = 1 THEN venceAntes END,
                     recente DESC, usuarioId
            LIMIT ? OFFSET ?`,
                )
                .all(agora, agora, ...valores, porPagina, deslocamento)) as Array<{ usuarioId: number }>
    ).map((c) => Number(c.usuarioId));

    const linhas = contasDaPagina.length
      ? ((await banco
                  .prepare(
                    // A ordem vai por fora: o Postgres não aceita o apelido `peso`
                    // dentro de uma expressão do ORDER BY (o SQLite aceitava).
                    `SELECT * FROM (
                       SELECT s.id, s.status, s.mensagem, s.criadoEm, s.decididoEm, s.expiraEm,
                              p.id AS painelId, p.nome AS painelNome,
                              u.id AS usuarioId, u.nome AS usuarioNome, u.email AS usuarioEmail,
                              d.nome AS decididoPorNome, ${peso} AS peso
                         ${base}
                         AND s.usuarioId IN (${contasDaPagina.map(() => '?').join(', ')})
                     ) linhas
              ORDER BY peso, CASE WHEN peso = 1 THEN expiraEm END,
                       COALESCE(decididoEm, criadoEm) DESC`,
                  )
                  .all(agora, ...valores, ...contasDaPagina)) as Array<Record<string, unknown>>)
      : [];

    // Os cartões do topo contam tudo, e não só a página ou o filtro.
    const c = (await banco
          .prepare(
            `SELECT
           COALESCE(SUM((status = 'aprovada' AND (expiraEm IS NULL OR expiraEm > ?))::int), 0) AS ativos,
           COALESCE(SUM((status = 'aprovada' AND expiraEm > ?)::int), 0) AS temporarios,
           COALESCE(SUM((status = 'aprovada' AND expiraEm > ? AND expiraEm <= ?)::int), 0) AS vencendo,
           COALESCE(SUM((status = 'pendente')::int), 0) AS pendentes,
           COALESCE(SUM((status IN ('recusada', 'revogada') OR (status = 'aprovada' AND expiraEm <= ?))::int), 0) AS encerrados
         FROM solicitacoes WHERE ${noEscopo(meus, 'painelId')}`,
          )
          .get(agora, agora, agora, agora + JANELA_VENCENDO_MS, agora)) as Record<string, number>;

    const paineis = (await banco
          .prepare(`SELECT id, nome FROM paineis WHERE ${noEscopo(meus, 'id')} ORDER BY ordem, id`)
          .all()) as Array<{ id: number; nome: string }>;

    return {
      agora,
      pagina,
      porPagina,
      total,
      contagem: {
        ativos: Number(c.ativos),
        temporarios: Number(c.temporarios),
        vencendo: Number(c.vencendo),
        pendentes: Number(c.pendentes),
        encerrados: Number(c.encerrados),
      },
      contas: contasDaPagina.map((usuarioId) => {
        const daConta = linhas.filter((l) => Number(l.usuarioId) === usuarioId);
        const primeira = daConta[0];
        return {
          usuario: {
            id: usuarioId,
            nome: String(primeira.usuarioNome),
            email: String(primeira.usuarioEmail),
          },
          acessos: daConta.map((l) => {
            const expiraEm = l.expiraEm === null ? null : Number(l.expiraEm);
            const decidido = l.decididoEm !== null;
            return {
              id: Number(l.id),
              status: statusEfetivo(l.status as StatusSolicitacao, expiraEm, agora),
              mensagem: (l.mensagem as string | null) ?? null,
              criadoEm: Number(l.criadoEm),
              decididoEm: decidido ? Number(l.decididoEm) : null,
              expiraEm,
              // Linha decidida sem `decididoPor` foi decidida pela administração.
              decididoPor: decidido ? ((l.decididoPorNome as string | null) ?? 'Administração') : null,
              painel: { id: Number(l.painelId), nome: String(l.painelNome) },
              usuario: {
                id: usuarioId,
                nome: String(l.usuarioNome),
                email: String(l.usuarioEmail),
              },
            };
          }),
        };
      }),
      paineis: paineis.map((p) => ({ id: Number(p.id), nome: p.nome })),
    };
  },

  /**
   * Libera o acesso direto, sem esperar pedido: um montador, um ou mais
   * painéis, um prazo. Quem já tinha linha naquele painel — pedido pendente,
   * acesso vencido, retirado — passa a aprovado com o prazo novo.
   */
  'POST /api/admin/acessos': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const r = liberarAcessoSchema.safeParse(ctx.corpo);
    if (!r.success) throw new ErroHttp(400, primeiroErro(r.error));
    const { usuarioId, painelIds, validade } = r.data;

    const conta = (await banco.prepare('SELECT ativo FROM usuarios WHERE id = ?').get(usuarioId)) as
      | { ativo: number }
      | undefined;
    if (!conta) throw new ErroHttp(404, 'Montador não encontrado.');
    if (!conta.ativo) throw new ErroHttp(400, 'Esta conta está desativada. Reative-a antes de liberar acesso.');
    const nomePainel = banco.prepare('SELECT nome FROM paineis WHERE id = ?');
    const nomes = await Promise.all(
      painelIds.map(async (id) => ((await nomePainel.get(id)) as { nome: string } | undefined)?.nome),
    );
    if (nomes.some((n) => n === undefined)) throw new ErroHttp(404, 'Painel não encontrado.');
    await exigirPainelDoAdmin(eu, ...painelIds);

    const agora = Date.now();
    const expiraEm = calcularExpiracao(validade, agora);
    await emTransacao(async () => {
            for (const painelId of painelIds) await aprovarAcesso(painelId, usuarioId, expiraEm, eu, agora);
          });

    return { ok: true, expiraEm };
  },

  /**
   * Define um prazo novo para um acesso: aprova o pedido pendente, estende o
   * ativo, reativa o vencido ou o retirado. Sempre termina aprovado.
   */
  'PUT /api/admin/acessos/:id': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const r = prazoAcessoSchema.safeParse(ctx.corpo);
    if (!r.success) throw new ErroHttp(400, primeiroErro(r.error));

    const id = Number(ctx.params.id);
    const linha = (await banco.prepare('SELECT * FROM solicitacoes WHERE id = ?').get(id)) as
      | Solicitacao
      | undefined;
    if (!linha) throw new ErroHttp(404, 'Acesso não encontrado.');
    await exigirPainelDoAdmin(eu, linha.painelId);

    const agora = Date.now();
    const expiraEm = calcularExpiracao(r.data.validade, agora);
    await emTransacao(() => aprovarAcesso(linha.painelId, linha.usuarioId, expiraEm, eu, agora));

    return { ok: true, expiraEm };
  },

  /**
   * Retira o acesso. Num pedido ainda pendente, é a recusa. A linha fica —
   * é o histórico de quem teve acesso — e pode ser reativada depois.
   */
  'POST /api/admin/acessos/:id/revogar': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const id = Number(ctx.params.id);
    const linha = (await banco.prepare('SELECT * FROM solicitacoes WHERE id = ?').get(id)) as
      | Solicitacao
      | undefined;
    if (!linha) throw new ErroHttp(404, 'Acesso não encontrado.');
    await exigirPainelDoAdmin(eu, linha.painelId);

    const atual = statusEfetivo(linha.status, linha.expiraEm);
    if (atual !== 'aprovada' && atual !== 'pendente') {
      throw new ErroHttp(409, 'Este acesso já está encerrado.');
    }

    await emTransacao(async () => {
            await banco
                      .prepare(
                        'UPDATE solicitacoes SET status = ?, decididoEm = ?, decididoPor = ? WHERE id = ?',
                      )
                      .run(atual === 'pendente' ? 'recusada' : 'revogada', Date.now(), eu.id, id);
            await registrar({
                      autor: eu,
                      acao: atual === 'pendente' ? 'recusou o pedido de acesso' : 'retirou o acesso',
                      alvoTipo: 'acesso',
                      alvoId: linha.usuarioId,
                      alvo: await nomeDaConta(linha.usuarioId),
                      detalhe: await nomeDoPainel(linha.painelId),
                    });
          });

    return { ok: true };
  },

  /**
   * Apaga o registro de um acesso já encerrado (expirado, retirado ou
   * recusado), para limpar a lista. Acesso valendo ou pedido aguardando não se
   * apaga daqui: primeiro se retira ou recusa — assim ninguém perde o acesso
   * por um clique no botão errado. O histórico guarda que o registro existiu.
   */
  'DELETE /api/admin/acessos/:id': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const id = Number(ctx.params.id);
    const linha = (await banco.prepare('SELECT * FROM solicitacoes WHERE id = ?').get(id)) as
      | Solicitacao
      | undefined;
    if (!linha) throw new ErroHttp(404, 'Acesso não encontrado.');
    await exigirPainelDoAdmin(eu, linha.painelId);

    const atual = statusEfetivo(linha.status, linha.expiraEm);
    if (atual === 'aprovada' || atual === 'pendente') {
      throw new ErroHttp(
        409,
        atual === 'aprovada'
          ? 'Este acesso ainda vale: retire-o antes de excluir o registro.'
          : 'Este pedido aguarda decisão: recuse-o antes de excluir o registro.',
      );
    }

    await emTransacao(async () => {
            await banco.prepare('DELETE FROM solicitacoes WHERE id = ?').run(id);
            await registrar({
                      autor: eu,
                      acao: 'excluiu o registro de acesso',
                      alvoTipo: 'acesso',
                      alvoId: linha.usuarioId,
                      alvo: await nomeDaConta(linha.usuarioId),
                      detalhe: `${(await nomeDoPainel(linha.painelId))} — estava ${atual === 'expirada' ? 'expirado' : atual === 'revogada' ? 'retirado' : 'recusado'}`,
                    });
          });

    return { ok: true };
  },

  // ------------------------------------------- admin › tipos de checklist

  'POST /api/admin/tipos-checklist': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const r = tipoChecklistSchema.safeParse(ctx.corpo);
    if (!r.success) throw new ErroHttp(400, primeiroErro(r.error));
    const tipo = await comErroDeTipo(() => criarTipo(r.data.rotulo));
    await registrar({ autor: eu, acao: 'criou o tipo de checklist', alvoTipo: 'tipo-checklist', alvoId: tipo.id, alvo: tipo.rotulo });
    return { tipo };
  },

  'PUT /api/admin/tipos-checklist/:id': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const r = tipoChecklistSchema.safeParse(ctx.corpo);
    if (!r.success) throw new ErroHttp(400, primeiroErro(r.error));
    const antes = await obterTipo(ctx.params.id);
    const tipo = await comErroDeTipo(() => renomearTipo(ctx.params.id, r.data.rotulo));
    if (antes && antes.rotulo !== tipo.rotulo) {
      await registrar({
                autor: eu,
                acao: 'renomeou o tipo de checklist',
                alvoTipo: 'tipo-checklist',
                alvoId: tipo.id,
                alvo: tipo.rotulo,
                detalhe: `${antes.rotulo} → ${tipo.rotulo}`,
              });
    }
    return { tipo };
  },

  'DELETE /api/admin/tipos-checklist/:id': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const antes = await obterTipo(ctx.params.id);
    await comErroDeTipo(() => excluirTipo(ctx.params.id));
    await registrar({
            autor: eu,
            acao: 'excluiu o tipo de checklist',
            alvoTipo: 'tipo-checklist',
            alvoId: ctx.params.id,
            alvo: antes?.rotulo ?? ctx.params.id,
          });
    return { ok: true };
  },

  // ------------------------------------------------ admin › formulários

  /** Um checklist com a definição inteira: é o que o editor abre. */
  'GET /api/admin/formularios/:id': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const formulario = await obterParaEdicao(ctx.params.id);
    if (!formulario) throw new ErroHttp(404, 'Checklist não encontrado.');
    await exigirPainelDoAdmin(eu, await painelDoFormulario(ctx.params.id));
    return formulario;
  },

  'POST /api/admin/paineis/:id/formularios': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const r = formularioNovoSchema.safeParse(ctx.corpo);
    if (!r.success) throw new ErroHttp(400, primeiroErro(r.error));

    const painelId = Number(ctx.params.id);
    const painel = (await banco
          .prepare('SELECT id, slug, nome FROM paineis WHERE id = ?')
          .get(painelId)) as { id: number; slug: string; nome: string } | undefined;
    if (!painel) throw new ErroHttp(404, 'Painel não encontrado.');
    await exigirPainelDoAdmin(eu, painelId);
    if (!(await obterTipo(r.data.tipo))) throw new ErroHttp(400, 'Tipo de checklist não cadastrado.');

    const formulario = await criarParaPainel({
          painelId: painel.id,
          painelSlug: painel.slug,
          painelNome: painel.nome,
          tipo: r.data.tipo,
          nome: r.data.nome,
        });
    await registrar({
            autor: eu,
            acao: 'criou o checklist',
            alvoTipo: 'checklist',
            alvoId: formulario.id,
            alvo: formulario.nome,
            detalhe: `Painel ${painel.nome}`,
          });
    return { formulario };
  },

  'PUT /api/admin/formularios/:id': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const r = formularioSchema.safeParse(ctx.corpo);
    if (!r.success) throw new ErroHttp(400, primeiroErro(r.error));

    const id = ctx.params.id;
    if (!(await formularioExiste(id))) throw new ErroHttp(404, 'Checklist não encontrado.');
    await exigirPainelDoAdmin(eu, await painelDoFormulario(id));
    const enviada = r.data.definicao as { emiteCertificado?: unknown; tipo?: unknown } | null;
    const anterior = await obterRascunho(id);
    if (typeof enviada?.tipo === 'string' && enviada.tipo !== anterior?.tipo && !(await obterTipo(enviada.tipo))) {
      throw new ErroHttp(400, 'Tipo de checklist não cadastrado.');
    }
    // O modelo citado tem de ser um que a administração enviou: o certificado
    // sai dele na aprovação.
    const modelo = (enviada as { modeloCertificado?: { uid?: unknown } } | null)?.modeloCertificado;
    if (modelo) {
      const uid = typeof modelo.uid === 'string' ? modelo.uid.toLowerCase() : '';
      if (!(await banco.prepare('SELECT 1 FROM modelos_certificado WHERE uid = ?').get(uid))) {
        throw new ErroHttp(400, 'O modelo do certificado não foi encontrado. Envie o PDF de novo.');
      }
    }

    // O nome enviado à parte vence o que estiver no JSON: é o campo que a tela
    // edita. `salvarDefinicao` reetiqueta o `id` a partir da URL, de modo que
    // um JSON importado de outro painel não sobrescreve o vizinho.
    let gravado;
    try {
      gravado = await salvarDefinicao(
        id,
        { ...(r.data.definicao as object), nome: r.data.nome },
        { ativo: r.data.ativo, versaoBase: r.data.versaoBase, edicaoUid: r.data.edicaoUid },
      );
    } catch (erro) {
      if (erro instanceof EdicaoDesatualizada) {
        throw new ErroHttp(
          409,
          r.data.versaoBase === undefined
            ? 'Esta tela é de uma versão antiga do sistema. Atualize a página para editar o checklist.'
            : await quemAlterouAntes(eu, id),
          'versao-desatualizada',
        );
      }
      if (erro instanceof ErroHttp) throw erro;
      throw new ErroHttp(400, erro instanceof Error ? erro.message : 'Definição inválida.');
    }

    const { formulario, versao } = gravado;
    // O editor grava a cada pausa: as gravações seguidas da mesma pessoa
    // viram uma linha só no histórico.
    await registrar(
            {
              autor: eu,
              acao: 'editou o checklist',
              alvoTipo: 'checklist',
              alvoId: id,
              alvo: formulario.nome,
              detalhe: `${plural(formulario.etapas, 'verificação', 'verificações')}${r.data.ativo ? '' : ' · desativado para os montadores'}`,
            },
            true,
          );
    return { formulario, versao };
  },

  /** Publica o rascunho: os montadores passam a receber a nova revisão. */
  'POST /api/admin/formularios/:id/publicacao': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const r = publicacaoSchema.safeParse(ctx.corpo);
    if (!r.success) throw new ErroHttp(400, primeiroErro(r.error));
    const id = ctx.params.id;
    if (!(await formularioExiste(id))) throw new ErroHttp(404, 'Checklist não encontrado.');
    await exigirPainelDoAdmin(eu, await painelDoFormulario(id));
    try {
      return await emTransacao(async () => {
        const { formulario, ...publicada } = await publicar(id, { ...r.data, autorId: eu.id });
        await registrar({
          autor: eu,
          acao: `publicou a revisão ${publicada.revisao} do checklist`,
          alvoTipo: 'checklist',
          alvoId: id,
          alvo: formulario.nome,
          detalhe: r.data.motivo,
        });
        return publicada;
      });
    } catch (erro) {
      if (erro instanceof EdicaoDesatualizada) {
        throw new ErroHttp(409, await quemAlterouAntes(eu, id), 'versao-desatualizada');
      }
      throw erro;
    }
  },

  'DELETE /api/admin/formularios/:id': async (ctx) => {
    const eu = exigirAdmin(ctx);
    const nome = (await obterRascunho(ctx.params.id))?.nome ?? ctx.params.id;
    // Checklist inexistente dá nulo aqui, e a exclusão responde 404.
    await exigirPainelDoAdmin(eu, await painelDoFormulario(ctx.params.id));
    // O que os montadores já preencheram vive no aparelho deles, referenciado
    // por `formId`, e não é tocado aqui.
    if (!(await excluirFormulario(ctx.params.id))) {
      throw new ErroHttp(404, 'Checklist não encontrado.');
    }
    await registrar({ autor: eu, acao: 'excluiu o checklist', alvoTipo: 'checklist', alvoId: ctx.params.id, alvo: nome });
    return { ok: true };
  },
};
