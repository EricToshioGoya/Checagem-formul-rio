// Prepara o banco de produção (Neon): aplica o esquema e as sementes. Idempotente.
// Uso: DATABASE_URL=postgres://… npm run migrar
import './ambiente.js';
import { aplicarEsquema } from './bd.js';
import { garantirAdminInicial } from './admin.js';
import { limparSessoesVencidas, migrarFluxoParaChecklists, semearPaineis } from './banco.js';
import { garantirFormularioPorPainel, registrarIdsUsados, registrarRevisoesIniciais, semearFormularios } from './formularios.js';
import { aplicarAtualizacoesFormularios } from './atualizacoesFormularios.js';
import { semearTipos } from './tiposChecklist.js';
import { protegerCertificacoesAprovadas } from './certificacoes.js';
import { atualizarBuscaDosPdfs, numerarPdfsAntigos } from './rotasPdfs.js';

if (!process.env.DATABASE_URL) {
  console.error('Defina DATABASE_URL (postgres://… do Neon).');
  process.exit(1);
}

await aplicarEsquema();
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
console.log('Banco pronto.');
process.exit(0);
