/**
 * Seeds the licensed sample dataset into an ISOLATED SQLite database + LocalFs vault
 * so you can test the full API + Studio workflow locally without importing personal photos.
 *
 * Security default: does NOT install any shared default password. On first browser launch,
 * set your own password through the built-in Owner Setup Gate (or run `npm run set-password`).
 * To pre-configure a password non-interactively (e.g. CI), set MOMENTS_SEED_OWNER_PASSWORD.
 */
import path from 'node:path';
import { ensureDataLayout, loadServerConfig } from '../server/config';
import { openDatabase } from '../server/db';
import { LocalFsStorageDriver } from '../server/media/storage';
import { seedSampleArchive } from '../server/services/seedSample';

async function main() {
  const defaultSampleDir = path.resolve(process.cwd(), '..', 'MOMENTS-Data-Sample');
  const config = loadServerConfig({
    dataDir: process.env.MOMENTS_DATA_DIR || defaultSampleDir,
  });
  ensureDataLayout(config);
  const dbCtx = openDatabase(config.dbPath, { migrate: true });
  const storage = new LocalFsStorageDriver(config.vaultDir);

  try {
    const ownerPassword = process.env.MOMENTS_SEED_OWNER_PASSWORD || undefined;
    const accessMode =
      process.env.MOMENTS_SEED_ACCESS_MODE === 'curated_public' ? 'curated_public' : 'private_only';
    const visibility = accessMode === 'curated_public' ? 'public' : 'private';

    const res = await seedSampleArchive(dbCtx, storage, {
      ownerPassword,
      accessMode,
      visibility,
    });
    console.log(
      JSON.stringify(
        {
          ok: true,
          dataDir: config.dataDir,
          dbPath: config.dbPath,
          accessMode,
          ...res,
          nextStep: res.ownerInitialized
            ? 'Owner password configured via MOMENTS_SEED_OWNER_PASSWORD.'
            : 'Open the app in your browser to complete first-time owner password setup, or run `npm run set-password`.',
        },
        null,
        2,
      ),
    );
  } finally {
    dbCtx.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
