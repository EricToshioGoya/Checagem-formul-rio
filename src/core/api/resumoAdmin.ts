import { api, type ResumoAdmin } from './cliente';

/**
 * Resumo das pendências da administração, lido num lugar só.
 *
 * O cabeçalho (selo de "Administração") e a tela de Administração (selos das
 * abas) mostram o mesmo resumo. As abas trocam só o `?aba=` do endereço, e o
 * cabeçalho não tinha como saber que uma decisão zerou a pendência: cada
 * leitura agora avisa quem estiver ouvindo.
 */

const EVENTO = 'resumo-admin';

export async function lerResumoAdmin(): Promise<ResumoAdmin> {
  const resumo = await api.get<ResumoAdmin>('/api/admin/resumo');
  window.dispatchEvent(new CustomEvent<ResumoAdmin>(EVENTO, { detail: resumo }));
  return resumo;
}

/** Chama `ouvinte` a cada leitura do resumo; devolve a função que para de ouvir. */
export function aoLerResumoAdmin(ouvinte: (resumo: ResumoAdmin) => void): () => void {
  const tratar = (e: Event) => ouvinte((e as CustomEvent<ResumoAdmin>).detail);
  window.addEventListener(EVENTO, tratar);
  return () => window.removeEventListener(EVENTO, tratar);
}
