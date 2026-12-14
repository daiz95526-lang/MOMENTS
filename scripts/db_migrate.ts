import { ensureDataLayout, loadServerConfig } from '../server/config';
import { openDatabase } from '../server/db';

const config = loadServerConfig();
const check = ensureDataLayout(config);
const ctx = openDatabase(config.dbPath, { migrate: true });
ctx.close();

console.log(
  JSON.stringify(
    {
      ok: true,
      dbPath: config.dbPath,
      dataDir: config.dataDir,
      freeGB: check.freeBytes !== null ? +(check.freeBytes / 1024 ** 3).toFixed(2) : null,
    },
    null,
    2,
  ),
);
