import { timingSafeEqual } from 'node:crypto';
import { processarFila } from './avisos.js';
import { faxinar } from './manutencao.js';
import { ErroHttp, type Contexto } from './rotas.js';

/**
 * Tarefas diárias do Vercel Cron. O Vercel chama a rota com
 * `Authorization: Bearer <CRON_SECRET>`; sem o segredo configurado ou com um
 * valor diferente, a rota não executa nada.
 */

function segredoConfere(recebido: string | null): boolean {
  const esperado = process.env.CRON_SECRET;
  if (!esperado || !recebido) return false;
  const a = Buffer.from(recebido);
  const b = Buffer.from(esperado);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const rotasCron: Record<string, (ctx: Contexto) => unknown> = {
  'GET /api/cron/diario': async (ctx) => {
    if (!segredoConfere(ctx.token)) throw new ErroHttp(401, 'Não autorizado.');
    // Reenvia o que ficou pendente na fila de avisos e faz a faxina.
    await processarFila();
    await faxinar();
    return { ok: true };
  },
};
