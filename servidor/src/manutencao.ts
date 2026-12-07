import { limparSessoesVencidas } from './banco.js';
import { limparAvisosAntigos } from './avisos.js';
import { limparTentativasVencidas } from './limite.js';
import { armazenamento } from './armazenamento.js';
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
  // Envios diretos que nenhuma rota chegou a usar (aparelho sem rede, por ex.).
  await (await armazenamento()).limparEnvios(Date.now() - 24 * 60 * 60 * 1000);
}
