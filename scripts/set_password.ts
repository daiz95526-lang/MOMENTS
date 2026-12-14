/**
 * Cross-platform owner password setup & rotation CLI for MOMENTS (Windows, Linux, Docker).
 *
 * Hashes the password with Node Argon2id, updates `owner_credentials` in SQLite,
 * and immediately revokes all existing sessions.
 *
 * Usage:
 *   npm run set-password                 # interactive hidden prompt
 *   npm run set-password -- --lock-random  # lock archive with ephemeral unrecoverable hash
 *   printf '%s\n' "$PW" | npm run set-password -- --stdin
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import readline from 'node:readline';
import { isNull } from 'drizzle-orm';
import { ensureDataLayout, loadServerConfig } from '../server/config';
import { openDatabase, schema } from '../server/db';
import { hashPassword } from '../server/auth/crypto';

function promptHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error('Interactive TTY required (or pass --stdin / --lock-random).'));
      return;
    }
    const rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
    });
    const mutable = rl as unknown as {
      _writeToOutput?: (s: string) => void;
      stdoutMuted?: boolean;
    };
    const origWrite = mutable._writeToOutput?.bind(rl);
    mutable.stdoutMuted = false;
    mutable._writeToOutput = (str: string) => {
      if (mutable.stdoutMuted) {
        if (str.includes('\n') || str.includes('\r')) {
          process.stdout.write('\n');
        }
      } else if (origWrite) {
        origWrite(str);
      } else {
        process.stdout.write(str);
      }
    };
    process.stdout.write(question);
    mutable.stdoutMuted = true;
    rl.question('', (answer) => {
      mutable.stdoutMuted = false;
      rl.close();
      resolve(answer);
    });
  });
}

async function main() {
  const args = process.argv.slice(2);
  const lockRandom = args.includes('--lock-random');
  const fromStdin = args.includes('--stdin');

  let password = '';
  if (lockRandom) {
    password = crypto.randomBytes(32).toString('base64url');
  } else if (fromStdin) {
    password = fs.readFileSync(0, 'utf8').replace(/\r?\n$/, '');
  } else {
    console.log('=== MOMENTS — Owner Password Setup / Rotation ===');
    console.log('Requirement: 10-128 characters. Input is hidden.');
    const pw1 = await promptHidden('New owner password: ');
    const pw2 = await promptHidden('Confirm owner password: ');
    if (pw1 !== pw2) {
      console.error('Error: passwords do not match. No changes were made.');
      process.exit(1);
    }
    password = pw1;
  }

  if (password.length < 10 || password.length > 128) {
    console.error('Error: password length must be between 10 and 128 characters.');
    process.exit(1);
  }

  const config = loadServerConfig();
  ensureDataLayout(config);
  const dbCtx = openDatabase(config.dbPath, { migrate: true });
  try {
    const passwordHash = await hashPassword(password);
    const now = new Date().toISOString();
    const existing = dbCtx.db
      .select({ id: schema.ownerCredentials.id })
      .from(schema.ownerCredentials)
      .all();

    if (existing.length > 0) {
      dbCtx.db
        .update(schema.ownerCredentials)
        .set({ passwordHash, updatedAt: now })
        .run();
    } else {
      dbCtx.db
        .insert(schema.ownerCredentials)
        .values({
          id: 1,
          displayName: 'Owner',
          passwordHash,
          createdAt: now,
          updatedAt: now,
        })
        .run();
    }

    const revoked = dbCtx.db
      .update(schema.sessions)
      .set({ revokedAt: now })
      .where(isNull(schema.sessions.revokedAt))
      .run();

    console.log(
      lockRandom
        ? `Archive locked with ephemeral unrecoverable Argon2id hash (sessions revoked: ${revoked.changes}).`
        : `Owner password updated with Argon2id (dataDir=${config.dataDir}, sessions revoked: ${revoked.changes}).`,
    );
  } finally {
    dbCtx.close();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
