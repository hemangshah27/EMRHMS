import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, readFile, writeFile, mkdir, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

/**
 * Backup file format (version 1)
 *
 *   "AVCBAK01"            8 bytes magic
 *   header length         4 bytes, big-endian
 *   header                JSON, UTF-8 (authenticated as AES-GCM additional data)
 *   ciphertext            AES-256-GCM of the pg_dump file
 *   tag                   16 bytes GCM authentication tag
 *
 * The data key encrypts every backup. It is kept on the server PC (data/keys) and is also
 * stored inside each backup wrapped by the owner's recovery key, so a backup can be opened
 * on a new PC with the printed recovery key alone, and by nobody without it.
 */
export const MAGIC = Buffer.from('AVCBAK01', 'ascii');
const TAG_LEN = 16;

export interface Wrapped {
  iv: string;
  ct: string;
  tag: string;
}

export interface BackupHeader {
  format: 1;
  keyId: string;
  iv: string;
  wrappedKey: Wrapped;
  manifest: BackupManifest;
}

export interface BackupManifest {
  createdAt: string;
  kind: string;
  appVersion: string;
  mastersVersion: string | null;
  database: string;
  /** SHA-256 of the plain pg_dump file, checked again after decryption. */
  dumpSha256: string;
  dumpBytes: number;
  counts: Record<string, number>;
  /** Attached files (drawings, scans, signatures) join the backup in M1. */
  files: string[];
}

export interface KeyFile {
  keyId: string;
  createdAt: string;
  /** base64 data key */
  dataKey: string;
  /** the data key wrapped by the recovery key (copied into every backup header) */
  wrappedByRecovery: Wrapped;
  /** SHA-256 of the derived recovery KEK, to check a typed recovery key without storing it */
  recoveryCheck: string;
}

/* --------------------------------------------------------------- recovery key */

// Crockford base32: no I, L, O, U, so the printed key is easy to read and type.
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export function encodeRecoveryKey(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g)!.join('-');
}

export function decodeRecoveryKey(text: string): Buffer {
  const clean = text
    .toUpperCase()
    .replace(/[\s-]/g, '')
    .replace(/[IL]/g, '1')
    .replace(/O/g, '0');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) throw new Error('The recovery key has a character that is not allowed');
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  if (out.length !== 32) throw new Error('The recovery key is not complete');
  return Buffer.from(out);
}

function kekFrom(recoveryKey: Buffer): Buffer {
  return Buffer.from(hkdfSync('sha256', recoveryKey, Buffer.alloc(0), 'avc-emr backup key-encryption-key v1', 32));
}

function wrap(kek: Buffer, key: Buffer): Wrapped {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', kek, iv);
  const ct = Buffer.concat([c.update(key), c.final()]);
  return { iv: iv.toString('base64'), ct: ct.toString('base64'), tag: c.getAuthTag().toString('base64') };
}

function unwrap(kek: Buffer, w: Wrapped): Buffer {
  const d = createDecipheriv('aes-256-gcm', kek, Buffer.from(w.iv, 'base64'));
  d.setAuthTag(Buffer.from(w.tag, 'base64'));
  return Buffer.concat([d.update(Buffer.from(w.ct, 'base64')), d.final()]);
}

/** Make a new data key and recovery key. The recovery key text is shown once and never stored. */
export function createKeys(): { keyFile: KeyFile; recoveryKeyText: string } {
  const dataKey = randomBytes(32);
  const recovery = randomBytes(32);
  const kek = kekFrom(recovery);
  return {
    keyFile: {
      keyId: randomBytes(8).toString('hex'),
      createdAt: new Date().toISOString(),
      dataKey: dataKey.toString('base64'),
      wrappedByRecovery: wrap(kek, dataKey),
      recoveryCheck: createHash('sha256').update(kek).digest('hex'),
    },
    recoveryKeyText: encodeRecoveryKey(recovery),
  };
}

export function recoveryKeyMatches(keyFile: KeyFile, recoveryKeyText: string): boolean {
  try {
    const check = createHash('sha256').update(kekFrom(decodeRecoveryKey(recoveryKeyText))).digest();
    return timingSafeEqual(check, Buffer.from(keyFile.recoveryCheck, 'hex'));
  } catch {
    return false;
  }
}

export async function writeKeyFile(path: string, k: KeyFile): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(k, null, 2), { mode: 0o600, flag: 'wx' });
}

export async function readKeyFile(path: string): Promise<KeyFile | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as KeyFile;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
}

/* --------------------------------------------------------------- encrypt / decrypt */

export async function sha256File(path: string): Promise<string> {
  const h = createHash('sha256');
  await pipeline(createReadStream(path), h);
  return h.digest('hex');
}

export async function encryptFile(plainPath: string, outPath: string, keyFile: KeyFile, manifest: BackupManifest): Promise<void> {
  const iv = randomBytes(12);
  const header: BackupHeader = { format: 1, keyId: keyFile.keyId, iv: iv.toString('base64'), wrappedKey: keyFile.wrappedByRecovery, manifest };
  const headerBuf = Buffer.from(JSON.stringify(header), 'utf8');
  const len = Buffer.alloc(4);
  len.writeUInt32BE(headerBuf.length);

  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyFile.dataKey, 'base64'), iv);
  cipher.setAAD(headerBuf);
  const out = createWriteStream(outPath, { flags: 'wx' });
  out.write(Buffer.concat([MAGIC, len, headerBuf]));
  await pipeline(
    createReadStream(plainPath),
    cipher,
    new Transform({
      transform(chunk, _e, cb) {
        cb(null, chunk);
      },
      flush(cb) {
        cb(null, cipher.getAuthTag());
      },
    }),
    out,
  );
}

export async function readHeader(path: string): Promise<{ header: BackupHeader; headerBuf: Buffer; dataStart: number; size: number }> {
  const fh = await open(path, 'r');
  try {
    const first = Buffer.alloc(12);
    await fh.read(first, 0, 12, 0);
    if (!first.subarray(0, 8).equals(MAGIC)) throw new Error('Not an AVC EMR backup file');
    const hlen = first.readUInt32BE(8);
    if (hlen > 1_000_000) throw new Error('Backup header is damaged');
    const headerBuf = Buffer.alloc(hlen);
    await fh.read(headerBuf, 0, hlen, 12);
    const size = (await stat(path)).size;
    return { header: JSON.parse(headerBuf.toString('utf8')) as BackupHeader, headerBuf, dataStart: 12 + hlen, size };
  } finally {
    await fh.close();
  }
}

/**
 * Decrypt a backup to a plain pg_dump file. Give the server's key file, or the printed
 * recovery key when restoring on a new PC. Throws if the file was changed or the key is wrong.
 */
export async function decryptFile(
  path: string,
  outPath: string,
  key: { keyFile: KeyFile } | { recoveryKeyText: string },
): Promise<BackupHeader> {
  const { header, headerBuf, dataStart, size } = await readHeader(path);
  let dataKey: Buffer;
  if ('keyFile' in key) {
    dataKey = Buffer.from(key.keyFile.dataKey, 'base64');
  } else {
    try {
      dataKey = unwrap(kekFrom(decodeRecoveryKey(key.recoveryKeyText)), header.wrappedKey);
    } catch {
      throw new Error('Backup cannot be opened: the key is wrong or the file was changed');
    }
  }
  const tagStart = size - TAG_LEN;
  if (tagStart < dataStart) throw new Error('Backup file is cut short');
  const tag = Buffer.alloc(TAG_LEN);
  const fh = await open(path, 'r');
  try {
    await fh.read(tag, 0, TAG_LEN, tagStart);
  } finally {
    await fh.close();
  }
  const d = createDecipheriv('aes-256-gcm', dataKey, Buffer.from(header.iv, 'base64'));
  d.setAAD(headerBuf);
  d.setAuthTag(tag);
  try {
    await pipeline(createReadStream(path, { start: dataStart, end: tagStart - 1 }), d, createWriteStream(outPath));
    const sha = await sha256File(outPath);
    if (sha !== header.manifest.dumpSha256) throw new Error('Backup checksum does not match');
  } catch (e) {
    // never leave unverified plaintext behind
    await rm(outPath, { force: true });
    if (e instanceof Error && /unable to authenticate|auth/i.test(e.message)) {
      throw new Error('Backup cannot be opened: the key is wrong or the file was changed');
    }
    throw e;
  }
  return header;
}
