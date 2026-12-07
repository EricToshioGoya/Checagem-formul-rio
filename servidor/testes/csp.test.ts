import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { POLITICA_SEGURANCA } from '../src/estaticos.js';

/**
 * A política de segurança existe em dois lugares: o servidor local a envia
 * (`estaticos.ts`) e, no Vercel, quem a envia é o `vercel.json`. As duas
 * precisam permitir o que o aplicativo usa — um vídeo gravado na etapa toca de
 * um endereço `blob:`, e sem `media-src` ele era bloqueado.
 */

/** Diretivas da política: nome → valores. */
function diretivas(politica: string): Map<string, string> {
  return new Map(
    politica
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const [nome, ...valores] = d.split(/\s+/);
        return [nome, valores.join(' ')];
      }),
  );
}

function politicaDoVercel(): string {
  const config = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'vercel.json'), 'utf8')) as {
    headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
  };
  for (const regra of config.headers) {
    const csp = regra.headers.find((h) => h.key === 'Content-Security-Policy');
    if (csp) return csp.value;
  }
  throw new Error('vercel.json sem Content-Security-Policy');
}

describe('política de segurança (CSP)', () => {
  it('vídeos e imagens locais (blob:) abrem, no servidor local e no Vercel', () => {
    for (const [onde, politica] of [['servidor', POLITICA_SEGURANCA], ['vercel.json', politicaDoVercel()]]) {
      const d = diretivas(politica);
      assert.match(d.get('media-src') ?? '', /\bblob:/, `${onde}: media-src sem blob:`);
      assert.match(d.get('img-src') ?? '', /\bblob:/, `${onde}: img-src sem blob:`);
    }
  });

  it('as duas políticas só diferem no connect-src (o Vercel acrescenta o envio direto ao Blob)', () => {
    const local = diretivas(POLITICA_SEGURANCA);
    const vercel = diretivas(politicaDoVercel());
    local.delete('connect-src');
    vercel.delete('connect-src');
    assert.deepEqual(vercel, local);
  });
});
