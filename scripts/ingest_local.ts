import { ensureDataLayout, loadServerConfig } from '../server/config';
import { openDatabase } from '../server/db';
import { LocalFsStorageDriver } from '../server/media/storage';
import { ingestDirectory, rebuildAllMissingDerivatives, resumeIngestJob } from '../server/media/ingest';
import { closeExifTool } from '../server/media/metadata';

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const rebuild = args.includes('--rebuild');
  const allowAuthorizedMediaDir = args.includes('--allow-real-media');
  const resumeIdx = args.indexOf('--resume');
  const resumeJobId = resumeIdx >= 0 ? args[resumeIdx + 1] : undefined;
  const sourceIdx = args.indexOf('--source');
  const sourceDir = sourceIdx >= 0 ? args[sourceIdx + 1] : undefined;

  const config = loadServerConfig();
  ensureDataLayout(config);
  const dbCtx = openDatabase(config.dbPath);
  const storage = new LocalFsStorageDriver(config.vaultDir);

  try {
    if (rebuild) {
      const res = await rebuildAllMissingDerivatives(dbCtx, storage);
      console.log(JSON.stringify({ action: 'rebuild', ...res }, null, 2));
      return;
    }

    if (resumeJobId) {
      const res = await resumeIngestJob(dbCtx, storage, resumeJobId, { retryFailed: true });
      console.log(JSON.stringify({ action: 'resume', ...res }, null, 2));
      return;
    }

    if (!sourceDir) {
      console.error('Usage: npm run ingest -- --source <dir> [--dry-run] | --resume <jobId> | --rebuild');
      process.exitCode = 1;
      return;
    }

    const res = await ingestDirectory(dbCtx, storage, {
      sourceDir,
      dryRun,
      allowAuthorizedMediaDir,
    });
    console.log(JSON.stringify(res, null, 2));
  } finally {
    await closeExifTool();
    dbCtx.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
