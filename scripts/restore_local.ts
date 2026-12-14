/**
 * Cross-platform Manifest v2 backup verification & standalone isolated restore CLI.
 *
 * Works both for testing disaster recovery on a live host AND for restoring an off-machine
 * backup onto a brand-new server with zero pre-existing database. Never overwrites an
 * existing archive; restores strictly into an isolated empty directory and verifies
 * SQLite integrity + SHA-256 digests of every original photo and audio file.
 *
 * Usage:
 *   npm run restore:verify -- --bundle /path/to/backup-YYYY-MM-DD...
 *   npm run restore:apply  -- --bundle /path/to/backup-YYYY-MM-DD... --target /path/to/empty-dir
 */
import fs from 'node:fs';
import path from 'node:path';
import { isSubPath, resolveRepoRoot } from '../server/config';
import {
  type LocalBackupManifest,
  verifyBackupBundle,
  verifyRestoredArchiveConsistency,
} from '../server/media/backup';
import { resolveSafeFileWithinRoot } from '../server/media/pathGuard';

function getArgValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  return idx >= 0 && args[idx + 1] ? args[idx + 1] : undefined;
}

function copyTreeFiles(srcDir: string, dstDir: string) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (ent.isSymbolicLink()) {
      throw new Error(`RESTORE_SYMLINK_REJECTED: refusing symlink inside backup (${ent.name})`);
    }
    const srcPath = path.join(srcDir, ent.name);
    const dstPath = path.join(dstDir, ent.name);
    if (ent.isDirectory()) {
      copyTreeFiles(srcPath, dstPath);
    } else if (ent.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  const doApply = args.includes('--apply');
  const bundleArg = getArgValue(args, '--bundle');
  const targetArg = getArgValue(args, '--target');

  if (!bundleArg) {
    console.error(
      'Usage:\n' +
        '  npm run restore:verify -- --bundle <backupBundleDir>\n' +
        '  npm run restore:apply  -- --bundle <backupBundleDir> --target <emptyTargetDir>',
    );
    process.exit(1);
  }

  const bundleDir = path.resolve(bundleArg);
  const verification = await verifyBackupBundle(bundleDir);

  if (!doApply) {
    console.log(JSON.stringify(verification, null, 2));
    if (!verification.ok) process.exit(1);
    return;
  }

  if (!verification.ok) {
    console.error('Refusing restore: backup bundle failed verification.');
    console.error(JSON.stringify(verification, null, 2));
    process.exit(1);
  }
  if (!targetArg) {
    console.error('Error: --target <emptyTargetDir> is required with --apply.');
    process.exit(1);
  }

  const targetDir = path.resolve(targetArg);
  const repoRoot = resolveRepoRoot();
  if (isSubPath(repoRoot, targetDir)) {
    console.error(`Refusing restore: target directory (${targetDir}) must be outside the repository.`);
    process.exit(1);
  }
  if (isSubPath(bundleDir, targetDir) || isSubPath(targetDir, bundleDir)) {
    console.error('Refusing restore: target directory must not overlap the backup bundle.');
    process.exit(1);
  }
  if (fs.existsSync(targetDir)) {
    const entries = fs.readdirSync(targetDir);
    if (entries.length > 0) {
      console.error(`Refusing restore: target directory (${targetDir}) is not empty.`);
      process.exit(1);
    }
  }

  const manifestPath = resolveSafeFileWithinRoot(bundleDir, 'manifest.json', 'RESTORE_UNSAFE_PATH');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as LocalBackupManifest;
  const dbSnapshotSrc = resolveSafeFileWithinRoot(
    bundleDir,
    manifest.dbSnapshotFile || 'db/moments.db',
    'RESTORE_UNSAFE_PATH',
  );

  // Create isolated directory layout
  for (const sub of ['db', 'vault/originals', 'vault/derivatives', 'vault/audio', 'vault/trash', 'backups']) {
    fs.mkdirSync(path.join(targetDir, sub), { recursive: true });
  }

  fs.copyFileSync(dbSnapshotSrc, path.join(targetDir, 'db', 'moments.db'));
  copyTreeFiles(path.join(bundleDir, 'vault'), path.join(targetDir, 'vault'));

  const postCheck = await verifyRestoredArchiveConsistency(targetDir, manifest);
  console.log(
    JSON.stringify(
      {
        ok: postCheck.ok,
        bundleDir,
        targetDir,
        verifiedPhotoFiles: postCheck.verifiedPhotoFiles,
        verifiedAudioFiles: postCheck.verifiedAudioFiles,
        issues: postCheck.issues,
        nextStep: postCheck.ok
          ? 'Point MOMENTS_DATA_DIR to targetDir, start MOMENTS, and optionally run `npm run ingest -- --rebuild` (or Studio Health -> Rebuild Derivatives) to regenerate WebP derivatives.'
          : 'Restore verification failed. Inspect issues above.',
      },
      null,
      2,
    ),
  );
  if (!postCheck.ok) process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
