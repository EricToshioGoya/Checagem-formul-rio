// Primeiro de tudo: os módulos abaixo leem `process.env` ao carregar.
import './ambiente.js';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createServerHttps } from 'node:https';
import { banco, limparSessoesVencidas, migrarFluxoParaChecklists, semearPaineis } from './banco.js';
import { garantirFormularioPorPainel, registrarIdsUsados, registrarRevisoesIniciais, semearFormularios } from './formularios.js';
import { aplicarAtualizacoesFormularios } from './atualizacoesFormularios.js';
import { semearTipos } from './tiposChecklist.js';
import { garantirAdminInicial } from './admin.js';
import { atender } from './aplicacao.js';
import { processarFila } from './avisos.js';
import { HTTPS_ATIVO, HTTPS_CERTIFICADO, HTTPS_CHAVE, CONFIAR_PROXY } from './configuracao.js';
import { aplicativoDisponivel } from './estaticos.js';
import { faxinar } from './manutencao.js';
import { protegerCertificacoesAprovadas } from './certificacoes.js';
import { atualizarBuscaDosPdfs, numerarPdfsAntigos } from './rotasPdfs.js';

/**
 * Servidor de acesso local: contas, painéis, aprovação, sincronização das
 * checagens — e, depois de `npm run build`, o próprio aplicativo. Serve ao
 * desenvolvimento, aos testes e a quem hospeda em máquina própria; no Vercel
 * quem atende é `api/[...rota].ts`, sem este arquivo.
 *
 * Deliberadamente sem framework: `node:http` dá conta.
 */

const PORTA = Number(process.env.PORTA ?? 3001);

const servidor = HTTPS_ATIVO
  ? createServerHttps(
      { cert: readFileSync(HTTPS_CERTIFICADO), key: readFileSync(HTTPS_CHAVE) },
      (req, res) => void atender(req, res),
    )
  : createServer((req, res) => void atender(req, res));

// Esquema e sementes: idempotentes, rodam a cada subida deste servidor local.
await semearPaineis();
await semearFormularios();
await aplicarAtualizacoesFormularios();
await garantirFormularioPorPainel();
await registrarIdsUsados();
await migrarFluxoParaChecklists();
await registrarRevisoesIniciais();
await semearTipos();
await garantirAdminInicial();
await limparSessoesVencidas();
await protegerCertificacoesAprovadas();
await numerarPdfsAntigos();
await atualizarBuscaDosPdfs();

/** Uma tarefa periódica nunca derruba o processo: o erro vai para o log. */
const segura = (tarefa: () => Promise<unknown>) => () =>
  void tarefa().catch((erro) => console.error('Falha em tarefa periódica', erro));

// Tarefas periódicas. `unref` deixa o processo encerrar sem esperar por elas.
setInterval(segura(processarFila), 30_000).unref();
setInterval(
  segura(faxinar),
  60 * 60 * 1000,
).unref();
// A faxina roda logo depois da subida, sem atrasá-la.
setTimeout(
  segura(async () => {
    await faxinar();
    await processarFila();
  }),
  5_000,
).unref();

// Só nos testes: o processo-pai (a bateria) manda SQL pelo canal IPC do filho,
// para conferir o que o banco recusa. Não há rota HTTP para isso.
if (process.env.TESTE_IPC === '1' && process.send) {
  process.on('message', (m: { id: number; sql: string; params?: unknown[] }) => {
    void banco
      .prepare(m.sql)
      .all(...(m.params ?? []))
      .then(
        (linhas) => process.send!({ id: m.id, linhas }),
        (erro: Error) => process.send!({ id: m.id, erro: erro.message }),
      );
  });
}

servidor.listen(PORTA, () => {
  const protocolo = HTTPS_ATIVO ? 'https' : 'http';
  console.log(`Servidor de acesso ouvindo em ${protocolo}://localhost:${PORTA}`);
  if (aplicativoDisponivel()) {
    console.log(`Aplicativo compilado disponível no mesmo endereço (${protocolo}://localhost:${PORTA}).`);
  }
  if (CONFIAR_PROXY) console.log(`Confiando em ${CONFIAR_PROXY} proxy(s) para o endereço do cliente.`);
});
