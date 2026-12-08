/**
 * Dois aparelhos da mesma conta no mesmo projeto: computador e celular anexam
 * fotos alternadamente, com a API lenta como no Vercel. Nenhuma foto pode
 * sumir, os dois aparelhos terminam com as mesmas fotos e uma remoção feita
 * num deles vale no outro, sem a foto voltar.
 *
 * É o cenário de "as fotos somem": ao abrir a câmera a página fica oculta e a
 * sincronização roda; o documento do servidor era gravado por cima da foto
 * recém-tirada. Também vale para o navegador e o app instalado no iPhone, que
 * guardam dados separados.
 *
 * Uso — mesmo servidor do teste de fumaça (conta do administrador inicial):
 *   BASE_URL=http://localhost:3001 ADMIN_INICIAL=fumaca@teste.local node scripts/doisAparelhos.mjs
 * Com o Chromium já instalado: CHROMIUM=/caminho/para/chromium.
 */
import { chromium, devices } from 'playwright';

const BASE = process.env.BASE_URL ?? 'http://localhost:3001';
const ADMIN = process.env.ADMIN_INICIAL ?? 'fumaca@teste.local';
const SENHA_ADMIN = 'senha-de-fumaca-123';
/** Atraso de cada chamada à API: o Vercel com o banco Neon leva de 0,5 a 2 s. */
const ATRASO_API_MS = Number(process.env.ATRASO_API_MS ?? 1200);
const EMAIL = `aparelhos${Date.now()}@teste.local`;
const SENHA = 'senha-de-teste-123';
const ESPERA = { timeout: 60_000 };

let falhas = 0;
function checa(nome, condicao, extra = '') {
  console.log(`  ${condicao ? 'PASS' : 'FAIL'}  ${nome}${extra ? ` — ${extra}` : ''}`);
  if (!condicao) falhas += 1;
}

async function pedir(metodo, caminho, corpo, token) {
  const r = await fetch(`${BASE}${caminho}`, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  return { status: r.status, dados: await r.json().catch(() => ({})) };
}

// Administrador inicial (criado se ainda não existir) libera o acesso de uma conta nova.
await pedir('POST', '/api/cadastro', { email: ADMIN, senha: SENHA_ADMIN, nome: 'Fumaça', perfil: 'admin' });
const admin = await pedir('POST', '/api/sessao', { email: ADMIN, senha: SENHA_ADMIN, perfil: 'admin' });
if (admin.status !== 200) throw new Error(`Entrada do administrador falhou: ${JSON.stringify(admin.dados)}`);
const conta = await pedir('POST', '/api/cadastro', { email: EMAIL, senha: SENHA, nome: 'Dois Aparelhos' });
const { dados: paineis } = await pedir('GET', '/api/admin/paineis', undefined, admin.dados.token);
await pedir(
  'POST',
  '/api/admin/acessos',
  { usuarioId: conta.dados.usuario.id, painelIds: paineis.paineis.map((p) => p.id), validade: { tipo: 'indeterminado' } },
  admin.dados.token,
);

// Foto de teste: 64×48 desenhada no próprio navegador.
const navegador = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const erros = [];

async function aparelho(nome, opcoes) {
  const ctx = await navegador.newContext({ ...opcoes, locale: 'pt-BR' });
  await ctx.route('**/api/**', async (rota) => {
    await new Promise((r) => setTimeout(r, ATRASO_API_MS));
    await rota.continue().catch(() => undefined);
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => erros.push(`${nome} pageerror: ${e.message}`));
  p.on('console', (m) => {
    if (m.type() === 'error') erros.push(`${nome} console: ${m.text()}`);
  });
  await p.goto(`${BASE}/#/entrar`);
  await p.locator('#campo-email').fill(EMAIL);
  await p.locator('#campo-senha').fill(SENHA);
  await p.locator('#campo-senha').press('Enter');
  await p.getByRole('heading', { name: 'Escolha o painel' }).waitFor(ESPERA);
  await p.locator('li', { hasText: 'SEN Plus' }).getByRole('button', { name: 'Abrir checagens' }).click();
  return p;
}

/** Simula a câmera: a página fica oculta enquanto ela está aberta. */
function visibilidade(p, estado) {
  return p.evaluate((estado) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => estado });
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => estado === 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  }, estado);
}

async function fotoJpeg(p) {
  const base64 = await p.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 48;
    const g = c.getContext('2d');
    g.fillStyle = '#c00';
    g.fillRect(0, 0, 64, 48);
    return c.toDataURL('image/jpeg').split(',')[1];
  });
  return Buffer.from(base64, 'base64');
}

async function tirarFoto(p, nome) {
  await visibilidade(p, 'hidden');
  await p.waitForTimeout(2500);
  await visibilidade(p, 'visible');
  await p
    .locator('input[type=file][capture]')
    .first()
    .setInputFiles({ name: nome, mimeType: 'image/jpeg', buffer: await fotoJpeg(p) });
  await p.waitForTimeout(1000);
}

async function abrirPrimeiraEtapa(p, celular) {
  await p.getByText(/\d+\/\d+ etapas/).first().waitFor(ESPERA);
  if (celular) {
    await p.getByRole('button', { name: 'Índice' }).click();
    await p.getByRole('dialog').getByRole('button', { name: /S1\.1/ }).first().click();
  } else {
    await p.locator('nav[aria-label="Etapas do formulário"] li button').first().click();
  }
  await p.getByText('Marcar como verificado').waitFor(ESPERA);
}

const quantas = async (p) => Number(/(\d+) de 4/.exec((await p.getByText(/\d de 4/).first().textContent()) ?? '')?.[1]);

/** Espera os dois aparelhos chegarem a `n` fotos, trocando de app como no celular. */
async function convergir(pc, cel, n, limite = 90_000) {
  const fim = Date.now() + limite;
  while (Date.now() < fim) {
    if ((await quantas(pc)) === n && (await quantas(cel)) === n) return true;
    await pc.waitForTimeout(5_000);
    for (const p of [pc, cel]) {
      await visibilidade(p, 'hidden');
      await visibilidade(p, 'visible');
    }
  }
  return false;
}

console.log(`\n== Dois aparelhos da mesma conta (API com +${ATRASO_API_MS} ms) ==`);
const pc = await aparelho('PC', { viewport: { width: 1280, height: 900 } });
await pc.getByRole('button', { name: 'Novo projeto' }).first().click(ESPERA);
await pc.getByLabel('Nome do projeto').fill('Obra Dois Aparelhos');
await pc.getByLabel('Empresa').fill('Montadora');
const tag = pc.getByRole('region', { name: 'TAG 1' });
await tag.getByLabel('Nome da TAG').fill('QGBT-01');
await tag.getByRole('checkbox', { name: /Montagem Checklist de/ }).check();
await pc.getByLabel('Fabricante do conjunto').fill('ABB Parceira');
await pc.getByLabel('Cliente final').fill('Cliente');
for (const [rotulo, valor] of [['Número do pedido', 'PED-1'], ['Tensão de operação (Un)', '380'], ['Grau de proteção (IP)', 'IP54']]) {
  await tag.getByLabel(rotulo).fill(valor);
}
await tag.getByLabel('Norma atendida').selectOption({ index: 1 });
await pc.getByRole('button', { name: 'Criar projeto' }).click();
await pc.waitForURL(/#\/projetos\/\d+$/, ESPERA);
await pc.locator('button', { hasText: 'Checklist de Montagem' }).first().click();
await abrirPrimeiraEtapa(pc, false);
await pc.waitForTimeout(15_000); // o projeto sobe para o servidor

const cel = await aparelho('CEL', devices['Pixel 7']);
await cel.getByText('Obra Dois Aparelhos').first().waitFor(ESPERA);
await cel.getByRole('button', { name: /Abrir/ }).first().click();
await cel.locator('button', { hasText: 'Checklist de Montagem' }).first().click(ESPERA);
await abrirPrimeiraEtapa(cel, true);

for (const [p, nome] of [[pc, 'pc1.jpg'], [cel, 'cel1.jpg'], [pc, 'pc2.jpg'], [cel, 'cel2.jpg']]) {
  await tirarFoto(p, nome);
  await p.waitForTimeout(6_000);
}
checa('as 4 fotos, tiradas nos dois aparelhos, chegam aos dois', await convergir(pc, cel, 4), `PC ${await quantas(pc)} · celular ${await quantas(cel)}`);

const { dados: lista } = await pedir('GET', '/api/sync/projetos', undefined, conta.dados.token);
const { dados: doc } = await pedir('GET', `/api/sync/projetos/${lista.projetos[0].uid}`, undefined, conta.dados.token);
const nomes = doc.documento.midias.map((m) => m.nomeOriginal).sort();
checa('o servidor tem as 4 fotos', nomes.join(',') === 'cel1.jpg,cel2.jpg,pc1.jpg,pc2.jpg', nomes.join(', '));

await pc.getByRole('button', { name: 'Remover arquivo' }).first().click();
checa('a foto removida no computador sai do celular e não volta', await convergir(pc, cel, 3), `PC ${await quantas(pc)} · celular ${await quantas(cel)}`);

checa('nenhum erro no console', erros.length === 0, erros.slice(0, 3).join(' | '));
await navegador.close();
console.log(falhas ? `\n${falhas} falha(s).` : '\nDois aparelhos OK.');
process.exit(falhas ? 1 : 0);
