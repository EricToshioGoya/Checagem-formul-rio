import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { plural } from '../../compartilhado/plural.js';
import { banco } from './banco.js';
import { ADMIN_INICIAL } from './admin.js';
import { situacaoAvisos } from './avisos.js';
import { CONFIAR_PROXY, HTTPS_ATIVO, NO_CODESPACES, PASTA_APP } from './configuracao.js';

/**
 * "Pronto para publicar?": a lista do que falta antes de pôr o sistema no ar
 * para os parceiros. Aparece na tela Sistema e em `npm run admin -- verificar`.
 */

export interface ItemPublicacao {
  item: string;
  ok: boolean;
  detalhe: string;
}

/** Domínios e nomes que só aparecem em conta de teste. */
const PARECE_TESTE = /(@[^@]*\.(local|test|example|invalid)$)|(@(example|exemplo|x)\.com$)|(^teste|\.teste@|teste\.)/i;

async function contasDeTeste(): Promise<string[]> {
  return ((await banco.prepare('SELECT email FROM usuarios ORDER BY email').all()) as Array<{ email: string }>)
    .map((u) => u.email)
    .filter((email) => PARECE_TESTE.test(email));
}

/** Arquivo mais recente de uma pasta, olhando as subpastas. */
function maisRecente(caminho: string): number {
  if (!existsSync(caminho)) return 0;
  const info = statSync(caminho);
  if (!info.isDirectory()) return info.mtimeMs;
  return readdirSync(caminho).reduce((maior, nome) => Math.max(maior, maisRecente(join(caminho, nome))), 0);
}

export async function verificarPublicacao(): Promise<ItemPublicacao[]> {
  const itens: ItemPublicacao[] = [];

  const teste = await contasDeTeste();
  itens.push({
    item: 'Contas de teste removidas',
    ok: teste.length === 0,
    detalhe: teste.length
      ? `${plural(teste.length, 'conta com cara de teste', 'contas com cara de teste')}: ${teste.slice(0, 6).join(', ')}${teste.length > 6 ? '…' : ''}. Exclua em Administração → Contas.`
      : 'Nenhuma conta com e-mail de teste.',
  });

  const admin = (await banco
      .prepare("SELECT ativo FROM usuarios WHERE email = ? AND papel = 'admin'")
      .get(ADMIN_INICIAL)) as { ativo: number } | undefined;
  itens.push({
    item: 'Administrador principal com conta',
    ok: Boolean(admin?.ativo),
    detalhe: admin?.ativo
      ? `${ADMIN_INICIAL} é administrador.`
      : `A conta ${ADMIN_INICIAL} ainda não existe ou não é administradora: crie-a antes de divulgar o endereço.`,
  });

  if (process.env.VERCEL) {
    // O Vercel compila e publica a cada deploy: não há pasta local para conferir.
    itens.push({ item: 'Aplicativo compilado e atualizado', ok: true, detalhe: 'Publicado pelo Vercel a cada deploy.' });
  } else {
    const indice = join(PASTA_APP, 'index.html');
    const compilado = existsSync(indice) ? statSync(indice).mtimeMs : 0;
    const fontes = Math.max(
      ...['src', 'public', 'compartilhado', 'index.html', 'vite.config.ts'].map(maisRecente),
    );
    itens.push({
      item: 'Aplicativo compilado e atualizado',
      ok: compilado > 0 && compilado >= fontes,
      detalhe: !compilado
        ? `Não há ${indice}: rode "npm run build".`
        : compilado < fontes
          ? `O código mudou depois do último build: rode "npm run build".`
          : `${indice} está em dia com o código.`,
    });
  }

  itens.push({
    item: 'HTTPS',
    ok: HTTPS_ATIVO || CONFIAR_PROXY > 0 || Boolean(process.env.VERCEL),
    detalhe: process.env.VERCEL
      ? 'O Vercel entrega o endereço em HTTPS.'
      : HTTPS_ATIVO
      ? 'O servidor atende em HTTPS (certificado próprio).'
      : NO_CODESPACES && CONFIAR_PROXY > 0
        ? 'No Codespaces: o GitHub entrega o endereço público em HTTPS.'
        : CONFIAR_PROXY > 0
          ? 'Atrás de proxy: confirme que o proxy atende em HTTPS.'
        : 'Sem HTTPS. Coloque um proxy com HTTPS na frente (ex.: Caddy) e defina CONFIAR_PROXY=1, ou use HTTPS_CERTIFICADO e HTTPS_CHAVE.',
  });

  const avisos = await situacaoAvisos();
  itens.push({
    item: 'Avisos de pedidos',
    ok: avisos.email.configurado || avisos.webhook.configurado,
    detalhe:
      avisos.email.configurado || avisos.webhook.configurado
        ? `${[avisos.email.configurado && 'e-mail', avisos.webhook.configurado && 'Teams/webhook']
            .filter(Boolean)
            .join(' e ')} ${avisos.email.configurado && avisos.webhook.configurado ? 'configurados' : 'configurado'}.`
        : 'Ninguém é avisado de pedidos novos: configure SMTP_* ou AVISO_WEBHOOK_URL (em servidor/.env ou nos segredos do Codespaces).',
  });
  itens.push({
    item: 'Endereço público (APP_URL)',
    ok: Boolean(avisos.linkApp),
    detalhe: avisos.linkApp
      ? `Os avisos levam a ${avisos.linkApp}.`
      : 'Sem APP_URL, os avisos chegam sem o link para a tela certa.',
  });

  return itens;
}
