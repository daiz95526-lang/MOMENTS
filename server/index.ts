import { serve } from '@hono/node-server';
import { ensureDataLayout, loadServerConfig } from './config';
import { openDatabase } from './db';
import { LocalFsStorageDriver } from './media/storage';
import { closeExifTool } from './media/metadata';
import { createApp } from './app';
import { getSiteConfigRow } from './services/archiveService';

const config = loadServerConfig();
if (config.privateDeployment && (!config.cookieSecure || config.allowInsideRepoForTest)) {
  throw new Error('PRIVATE_DEPLOYMENT_REQUIRES_SECURE_COOKIE_AND_ISOLATED_DATA');
}
const check = ensureDataLayout(config);
const dbCtx = openDatabase(config.dbPath, { migrate: true });
if (config.privateDeployment && getSiteConfigRow(dbCtx).accessMode !== 'private_only') {
  dbCtx.close();
  throw new Error('PRIVATE_DEPLOYMENT_REQUIRES_PRIVATE_ONLY_ARCHIVE');
}
const storage = new LocalFsStorageDriver(config.vaultDir);

const { app } = createApp({ dbCtx, storage, config });

const server = serve(
  {
    fetch: app.fetch,
    hostname: config.host,
    port: config.port,
  },
  (info) => {
    console.log(
      `[moments-server] listening on http://${info.address}:${info.port} (dataDir=${config.dataDir}, freeGB=${
        check.freeBytes !== null ? (check.freeBytes / 1024 ** 3).toFixed(2) : 'unknown'
      })`,
    );
  },
);

const shutdown = async () => {
  process.off('SIGINT', shutdown);
  process.off('SIGTERM', shutdown);
  console.log('[moments-server] shutting down...');
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await closeExifTool().catch(() => {});
  dbCtx.close();
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
