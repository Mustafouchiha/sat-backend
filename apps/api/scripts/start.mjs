// Railway start: avval migratsiya, keyin server.
// Baza bir zum javob bermasa (masalan Neon uyg'onayotganda), migratsiya bir necha marta qayta urinadi. Oldin
// `prisma migrate deploy && node dist/index.js` edi: bitta P1001 butun konteynerni yiqitardi, Railway'ning 5 ta tez
// qayta ishga tushirishi ham o'tmay, servis qo'lda Redeploy qilinguncha to'xtab qolardi (2026-11-28).
// Hammasi Railway healthcheck oynasiga (120 soniya) sig'adi.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

// PATH'ga bog'liq bo'lmasin (npm run'siz ishga tushirilsa ham): Prisma CLI'ni aniq yo'l bilan chaqiramiz
const prismaCli = createRequire(import.meta.url).resolve('prisma/build/index.js');

const TRIES = 4;
const WAIT_MS = 10_000;

for (let i = 1; ; i++) {
  const r = spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy'], { stdio: 'inherit' });
  if (r.status === 0) break;
  if (i >= TRIES) {
    console.error(`Migratsiya ${TRIES} urinishda ham o'tmadi — baza ishlayaptimi (Neon: limit, DATABASE_URL)?`);
    process.exit(r.status ?? 1);
  }
  console.error(`Migratsiya o'tmadi (${i}/${TRIES}) — ${WAIT_MS / 1000} soniyadan keyin qayta urinaman`);
  await new Promise((res) => setTimeout(res, WAIT_MS));
}

await import('../dist/index.js');
