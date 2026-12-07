import { banco } from './banco.js';

/**
 * Freio contra adivinhação de senha: depois de 5 erros para o mesmo e-mail,
 * vindos do mesmo endereço, novas tentativas esperam 15 minutos.
 *
 * Por e-mail e endereço juntos, e não só por e-mail, para que alguém de fora
 * não consiga trancar a conta de outra pessoa errando a senha de propósito.
 *
 * A contagem fica no banco: no Vercel cada requisição pode cair numa instância
 * diferente, e um contador em memória não seguraria ninguém.
 */

const MAX_FALHAS = 5;
const JANELA_MS = 15 * 60 * 1000;

export function chaveTentativa(email: string, ip: string): string {
  return `${email}|${ip}`;
}

/** Quanto falta para poder tentar de novo; zero é liberado. */
export async function esperaRestante(chave: string): Promise<number> {
  const f = (await banco.prepare('SELECT n, ate FROM tentativas_login WHERE chave = ?').get(chave)) as
    | { n: number; ate: number }
    | undefined;
  if (!f) return 0;
  const resta = Number(f.ate) - Date.now();
  if (resta <= 0) {
    await limparFalhas(chave);
    return 0;
  }
  return Number(f.n) >= MAX_FALHAS ? resta : 0;
}

export async function registrarFalha(chave: string): Promise<void> {
  const agora = Date.now();
  // Erros espaçados não se acumulam para sempre: a janela recomeça.
  await banco
    .prepare(
      `INSERT INTO tentativas_login (chave, n, ate) VALUES (?, 1, ?)
       ON CONFLICT (chave) DO UPDATE SET
         n = CASE WHEN tentativas_login.ate < ? THEN 1 ELSE tentativas_login.n + 1 END,
         ate = excluded.ate`,
    )
    .run(chave, agora + JANELA_MS, agora);
}

export async function limparFalhas(chave: string): Promise<void> {
  await banco.prepare('DELETE FROM tentativas_login WHERE chave = ?').run(chave);
}

/** Chamado na faxina periódica. */
export async function limparTentativasVencidas(): Promise<void> {
  await banco.prepare('DELETE FROM tentativas_login WHERE ate < ?').run(Date.now());
}
