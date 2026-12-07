// Roda a migração do banco no build de PRODUÇÃO do Vercel (idempotente).
// Em preview e fora do Vercel não faz nada: previews dividem o mesmo banco, e
// DDL concorrente entre builds não vale o risco. Manualmente: `npm run migrar`.
import { spawnSync } from 'node:child_process';

const ambiente = process.env.VERCEL_ENV;
if (ambiente !== 'production') {
  console.log(`Migração do banco ignorada (VERCEL_ENV=${ambiente ?? 'fora do Vercel'}).`);
  process.exit(0);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL ausente no build de produção: conecte o banco Neon ao projeto.');
  process.exit(1);
}
const r = spawnSync('npm', ['run', 'migrar'], { stdio: 'inherit' });
process.exit(r.status ?? 1);
