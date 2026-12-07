import { limparSessoesVencidas } from './banco.js';
import { limparAvisosAntigos } from './avisos.js';
import { limparTentativasVencidas } from './limite.js';
import { faxinarMidias } from './midias.js';

/**
 * Limpeza periódica: sessões vencidas, contagem de senhas erradas, avisos
 * antigos e arquivos sem dono. No servidor local roda de hora em hora; no
 * Vercel, uma vez por dia, pela rota de cron (`rotasCron.ts`).
 */
export async function faxinar(): Promise<void> {
  await limparSessoesVencidas();
  await limparTentativasVencidas();
  await limparAvisosAntigos();
  await faxinarMidias();
}
