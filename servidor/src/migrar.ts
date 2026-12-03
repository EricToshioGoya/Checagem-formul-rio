// Prepara o banco de produção (Neon): aplica o esquema e as sementes. Idempotente.
// Uso: DATABASE_URL=postgres://… npm run migrar
import './ambiente';
import { aplicarEsquema } from './bd';
import { garantirAdminInicial } from './admin';
import { migrarFluxoParaChecklists, semearPaineis } from './banco';
import { garantirFormularioPorPainel, semearFormularios } from './formularios';
import { semearTipos } from './tiposChecklist';

if (!process.env.DATABASE_URL) {
  console.error('Defina DATABASE_URL (postgres://… do Neon).');
  process.exit(1);
}

await aplicarEsquema();
await semearPaineis();
await semearFormularios();
await garantirFormularioPorPainel();
await migrarFluxoParaChecklists();
await semearTipos();
await garantirAdminInicial();
console.log('Banco pronto.');
process.exit(0);
