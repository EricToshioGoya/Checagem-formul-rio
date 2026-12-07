import { atender } from '../servidor/src/aplicacao.js';

/**
 * Função única do Vercel: `vercel.json` reescreve toda chamada a `/api/*` para
 * cá, e ela segue para o mesmo tratador do servidor local (`servidor/src/aplicacao.ts`). O aplicativo
 * (arquivos estáticos) é servido pelo CDN do Vercel, não por esta função.
 */
export default atender;
