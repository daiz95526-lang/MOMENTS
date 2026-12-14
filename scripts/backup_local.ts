import { ensureDataLayout, loadServerConfig } from '../server/config';
import { openDatabase } from '../server/db';
import { LocalFsStorageDriver } from '../server/media/storage';
import { createConsistentLocalBackup } from '../server/media/backup';

async function main() {
  const config = loadServerConfig();
  ensureDataLayout(config);
  const dbCtx = openDatabase(config.dbPath);
  const storage = new LocalFsStorageDriver(config.vaultDir);

  try {
    const includeOriginals = !process.argv.includes('--manifest-only');
    const res = await createConsistentLocalBackup(dbCtx, storage, config.backupsDir, {
      includeOriginals,
    });
    console.log(
      JSON.stringify(
        {
          ok: true,
          bundleDir: res.bundleDir ?? null,
          snapshotPath: res.snapshotPath,
          manifestPath: res.manifestPath,
          dbSnapshotSha256: res.manifest.dbSnapshotSha256,
          includesOriginals: res.manifest.includesOriginals,
          regenerableDerivativesExcluded: res.manifest.regenerableDerivativesExcluded,
          referencedVersions: res.manifest.referencedOriginalVersions.length,
          verifiedOriginalCount: res.manifest.verifiedOriginalCount ?? null,
          hashMismatchCount: res.manifest.hashMismatchCount ?? 0,
          missingOriginalCount: res.manifest.missingOriginalCount,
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
