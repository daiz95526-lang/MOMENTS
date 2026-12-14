import crypto from 'node:crypto';

interface Argon2Options {
  message: string | Buffer;
  nonce: Buffer;
  memory: number;
  passes: number;
  parallelism: number;
  tagLength: number;
}

type NodeArgon2Fn = (
  algorithm: 'argon2d' | 'argon2i' | 'argon2id',
  options: Argon2Options,
  callback: (err: Error | null, derivedKey: Buffer) => void,
) => void;

function argon2Async(algorithm: 'argon2id', options: Argon2Options): Promise<Buffer> {
  const fn = (crypto as unknown as { argon2?: NodeArgon2Fn }).argon2;
  if (typeof fn !== 'function') {
    throw new Error('Node.js 24 native crypto.argon2 is required');
  }
  return new Promise((resolve, reject) => {
    fn(algorithm, options, (err, derived) => {
      if (err) reject(err);
      else resolve(derived);
    });
  });
}

const ARGON2_MEMORY = 65536; // 64 MiB
const ARGON2_PASSES = 3;
const ARGON2_PARALLELISM = 1;
const ARGON2_TAG_LENGTH = 32;

/**
 * Hash password using Node.js 24 native `crypto.argon2` (Argon2id) with random 16-byte nonce.
 */
export async function hashPassword(password: string): Promise<string> {
  const nonce = crypto.randomBytes(16);
  const derived = await argon2Async('argon2id', {
    message: password,
    nonce,
    memory: ARGON2_MEMORY,
    passes: ARGON2_PASSES,
    parallelism: ARGON2_PARALLELISM,
    tagLength: ARGON2_TAG_LENGTH,
  });
  return `argon2id$m=${ARGON2_MEMORY},t=${ARGON2_PASSES},p=${ARGON2_PARALLELISM}$${nonce.toString('base64url')}$${derived.toString('base64url')}`;
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'argon2id') return false;
  const [, paramsStr, saltB64, hashB64] = parts;
  const match = paramsStr.match(/^m=(\d+),t=(\d+),p=(\d+)$/);
  if (!match) return false;
  const memory = Number(match[1]);
  const passes = Number(match[2]);
  const parallelism = Number(match[3]);
  const nonce = Buffer.from(saltB64, 'base64url');
  const expected = Buffer.from(hashB64, 'base64url');
  if (nonce.length < 8 || expected.length < 16) return false;

  const actual = await argon2Async('argon2id', {
    message: password,
    nonce,
    memory,
    passes,
    parallelism,
    tagLength: expected.length,
  });
  if (actual.length !== expected.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function generateOpaqueToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}
