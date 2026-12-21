#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_REPO_ROOT = path.resolve(__dirname, '..');

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Deterministic DOS timestamp: 2026-01-01 00:00:00 (valid >= 1980 for .NET ZipArchive & Info-ZIP)
const DETERMINISTIC_DOS_TIME = 0x0000;
const DETERMINISTIC_DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // 0x5c21

const ZIP_LOCAL_FILE_HEADER_SIG = 0x04034b50;
const ZIP_CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_METHOD_STORE = 0;
const ZIP_METHOD_DEFLATE = 8;
const ZIP_VERSION_NEEDED = 20; // PKZIP 2.0
const ZIP_VERSION_MADE_BY = (3 << 8) | 20; // Unix (3) + PKZIP 2.0
const ZIP_FLAG_UTF8 = 0x0800;
const UNIX_FILE_ATTRS = (0o100644 << 16) >>> 0;

const JUNK_FILE_NAMES = new Set([
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
  '.gitkeep',
  '.gitignore',
]);

const JUNK_DIR_NAMES = new Set([
  '__MACOSX',
  'node_modules',
  '.git',
  '.svn',
  '.idea',
  '.vscode',
]);

const JUNK_EXTENSIONS = ['.swp', '.swo', '.tmp', '.bak', '.log', '.orig'];

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function compareCodepoint(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

export function isJunkEntry(relPosixPath) {
  const parts = relPosixPath.split('/');
  for (let i = 0; i < parts.length - 1; i += 1) {
    const dir = parts[i];
    if (JUNK_DIR_NAMES.has(dir) || dir.startsWith('.')) return true;
  }
  const base = parts[parts.length - 1];
  if (!base || JUNK_FILE_NAMES.has(base) || base.startsWith('.') || base.endsWith('~')) {
    return true;
  }
  const lower = base.toLowerCase();
  return JUNK_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

export function validateExtensionDir(extensionDir) {
  const absDir = path.resolve(extensionDir);
  const manifestPath = path.join(absDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`Missing manifest.json in ${absDir}`);
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    throw new Error(`Invalid manifest.json: ${err.message}`);
  }

  if (manifest.manifest_version !== 3) {
    throw new Error(`manifest_version must be 3 (got ${String(manifest.manifest_version)})`);
  }
  if (typeof manifest.version !== 'string' || !/^\d+(?:\.\d+){1,3}$/.test(manifest.version)) {
    throw new Error(`Invalid manifest.version "${String(manifest.version)}"`);
  }

  const requiredFiles = new Set(['manifest.json']);
  if (typeof manifest.background?.service_worker === 'string') {
    requiredFiles.add(manifest.background.service_worker);
  } else {
    throw new Error('manifest.json missing background.service_worker');
  }

  if (typeof manifest.action?.default_popup === 'string') {
    requiredFiles.add(manifest.action.default_popup);
  } else {
    throw new Error('manifest.json missing action.default_popup');
  }

  const iconPaths = new Set();
  for (const map of [manifest.icons, manifest.action?.default_icon]) {
    if (!map || typeof map !== 'object') {
      throw new Error('manifest.json missing icon definitions');
    }
    for (const rel of Object.values(map)) {
      if (typeof rel !== 'string' || !rel.trim()) {
        throw new Error('manifest.json contains an invalid icon path');
      }
      requiredFiles.add(rel);
      iconPaths.add(rel);
    }
  }

  for (const rel of requiredFiles) {
    const abs = path.resolve(absDir, rel);
    if (!abs.startsWith(absDir + path.sep) && abs !== absDir) {
      throw new Error(`Referenced file escapes extension directory: ${rel}`);
    }
    if (!fs.existsSync(abs)) {
      throw new Error(`Missing required extension file referenced by manifest: ${rel}`);
    }
  }

  for (const rel of iconPaths) {
    const buf = fs.readFileSync(path.resolve(absDir, rel));
    if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_MAGIC)) {
      throw new Error(`Icon is not a valid PNG file: ${rel}`);
    }
  }

  return manifest;
}

export function collectExtensionFiles(extensionDir) {
  const absDir = path.resolve(extensionDir);
  const files = [];

  for (const entry of fs.readdirSync(absDir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const absPath = path.join(entry.parentPath, entry.name);
    const relPosix = path.relative(absDir, absPath).split(path.sep).join('/');
    if (isJunkEntry(relPosix)) continue;
    files.push({ relPosix, absPath });
  }

  files.sort((a, b) => compareCodepoint(a.relPosix, b.relPosix));
  return files;
}

/**
 * Pure zero-dependency deterministic PKZIP 2.0 archive builder.
 * Expects entries as Array<{ name: string (POSIX path), data: Buffer }>.
 */
export function createZipBuffer(entries) {
  const sorted = [...entries].sort((a, b) => compareCodepoint(a.name, b.name));
  if (sorted.length > 0xffff) {
    throw new Error(`ZIP32 supports at most 65535 entries (got ${sorted.length})`);
  }
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of sorted) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    if (nameBuf.length === 0 || nameBuf.length > 0xffff) {
      throw new Error(`Invalid ZIP entry name length: "${entry.name}"`);
    }

    const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const checksum = crc32(rawData);
    const deflated = rawData.length > 0 ? zlib.deflateRawSync(rawData, { level: 9 }) : rawData;

    const useDeflate = rawData.length > 0 && deflated.length < rawData.length;
    const method = useDeflate ? ZIP_METHOD_DEFLATE : ZIP_METHOD_STORE;
    const payload = useDeflate ? deflated : rawData;

    // Local File Header (30 bytes + filename)
    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(ZIP_LOCAL_FILE_HEADER_SIG, 0);
    localHeader.writeUInt16LE(ZIP_VERSION_NEEDED, 4);
    localHeader.writeUInt16LE(ZIP_FLAG_UTF8, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(DETERMINISTIC_DOS_TIME, 10);
    localHeader.writeUInt16LE(DETERMINISTIC_DOS_DATE, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(payload.length, 18);
    localHeader.writeUInt32LE(rawData.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28); // extra field length

    localParts.push(localHeader, nameBuf, payload);

    // Central Directory File Header (46 bytes + filename)
    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(ZIP_CENTRAL_DIR_HEADER_SIG, 0);
    centralHeader.writeUInt16LE(ZIP_VERSION_MADE_BY, 4);
    centralHeader.writeUInt16LE(ZIP_VERSION_NEEDED, 6);
    centralHeader.writeUInt16LE(ZIP_FLAG_UTF8, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(DETERMINISTIC_DOS_TIME, 12);
    centralHeader.writeUInt16LE(DETERMINISTIC_DOS_DATE, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(payload.length, 20);
    centralHeader.writeUInt32LE(rawData.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30); // extra field length
    centralHeader.writeUInt16LE(0, 32); // file comment length
    centralHeader.writeUInt16LE(0, 34); // disk number start
    centralHeader.writeUInt16LE(0, 36); // internal file attrs
    centralHeader.writeUInt32LE(UNIX_FILE_ATTRS, 38); // external file attrs
    centralHeader.writeUInt32LE(offset, 42); // local header offset

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + payload.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const centralDirOffset = offset;

  // End of Central Directory Record (22 bytes)
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(ZIP_EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4); // disk number
  eocd.writeUInt16LE(0, 6); // disk with CD
  eocd.writeUInt16LE(sorted.length, 8); // entries on this disk
  eocd.writeUInt16LE(sorted.length, 10); // total entries
  eocd.writeUInt32LE(centralDirBuf.length, 12); // CD size
  eocd.writeUInt32LE(centralDirOffset, 16); // CD offset
  eocd.writeUInt16LE(0, 20); // comment length

  return Buffer.concat([...localParts, centralDirBuf, eocd]);
}

/**
 * Parses and verifies a PKZIP buffer (EOCD, central directory, local headers,
 * decompression, and CRC-32 checksums).
 */
export function parseZipBuffer(zipBuf) {
  if (zipBuf.length < 22) {
    throw new Error('ZIP buffer too small');
  }

  // Locate EOCD signature scanning backwards from end (supports up to 64 KiB comment)
  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBuf.length - 22 - 0xffff);
  for (let i = zipBuf.length - 22; i >= minOffset; i -= 1) {
    if (zipBuf.readUInt32LE(i) === ZIP_EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Missing ZIP End of Central Directory record');
  }

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuf.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('Central Directory bounds exceed ZIP size');
  }

  const entries = [];
  let cursor = cdOffset;
  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (zipBuf.readUInt32LE(cursor) !== ZIP_CENTRAL_DIR_HEADER_SIG) {
      throw new Error(`Invalid Central Directory signature at entry ${idx}`);
    }
    const method = zipBuf.readUInt16LE(cursor + 10);
    const expectedCrc = zipBuf.readUInt32LE(cursor + 16);
    const compSize = zipBuf.readUInt32LE(cursor + 20);
    const uncompSize = zipBuf.readUInt32LE(cursor + 24);
    const nameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const localOffset = zipBuf.readUInt32LE(cursor + 42);
    const name = zipBuf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    if (zipBuf.readUInt32LE(localOffset) !== ZIP_LOCAL_FILE_HEADER_SIG) {
      throw new Error(`Invalid Local File Header signature for "${name}"`);
    }
    const localNameLen = zipBuf.readUInt16LE(localOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const compData = zipBuf.subarray(dataStart, dataStart + compSize);

    let data;
    if (method === ZIP_METHOD_STORE) {
      data = Buffer.from(compData);
    } else if (method === ZIP_METHOD_DEFLATE) {
      data = zlib.inflateRawSync(compData);
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for "${name}"`);
    }

    if (data.length !== uncompSize) {
      throw new Error(`Uncompressed size mismatch for "${name}": got ${data.length}, expected ${uncompSize}`);
    }
    const actualCrc = crc32(data);
    if (actualCrc !== expectedCrc) {
      throw new Error(`CRC-32 mismatch for "${name}": got ${actualCrc}, expected ${expectedCrc}`);
    }

    entries.push({
      name,
      method,
      crc32: actualCrc,
      compressedSize: compSize,
      uncompressedSize: uncompSize,
      data,
    });
  }

  return entries;
}

export function packageExtension({
  repoRoot = DEFAULT_REPO_ROOT,
  extensionDir = null,
  outPath = null,
} = {}) {
  const resolvedRoot = path.resolve(repoRoot);
  const resolvedExtDir = extensionDir
    ? path.resolve(extensionDir)
    : path.join(resolvedRoot, 'extensions', 'browser-tracker');

  const manifest = validateExtensionDir(resolvedExtDir);
  const files = collectExtensionFiles(resolvedExtDir);
  if (files.length === 0) {
    throw new Error(`No extension files found in ${resolvedExtDir}`);
  }

  const zipEntries = files.map((file) => ({
    name: file.relPosix,
    data: fs.readFileSync(file.absPath),
  }));

  const zipBuf = createZipBuffer(zipEntries);
  const sha256 = crypto.createHash('sha256').update(zipBuf).digest('hex');

  const defaultZipPath = path.join(
    resolvedRoot,
    'dist',
    `kidsguard-browser-tracker-v${manifest.version}.zip`
  );
  const finalZipPath = outPath ? path.resolve(outPath) : defaultZipPath;
  const finalShaPath = `${finalZipPath}.sha256`;

  fs.mkdirSync(path.dirname(finalZipPath), { recursive: true });
  fs.writeFileSync(finalZipPath, zipBuf);
  fs.writeFileSync(finalShaPath, `${sha256}  ${path.basename(finalZipPath)}\n`, 'utf8');

  return {
    version: manifest.version,
    name: manifest.name,
    outPath: finalZipPath,
    sha256Path: finalShaPath,
    fileCount: zipEntries.length,
    files: zipEntries.map((e) => e.name),
    bytes: zipBuf.length,
    sha256,
  };
}

function parseCliArgs(argv) {
  let outPath = null;
  let json = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--out') {
      if (!argv[i + 1]) throw new Error('Missing value for --out');
      outPath = argv[i + 1];
      i += 1;
    } else if (arg.startsWith('--out=')) {
      outPath = arg.slice('--out='.length);
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--help' || arg === '-h') {
      help = true;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  return { outPath, json, help };
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCliEntry) {
  try {
    const args = parseCliArgs(process.argv.slice(2));
    if (args.help) {
      console.log('Usage: node scripts/package-extension.mjs [--out <path>] [--json]');
      process.exit(0);
    }
    const result = packageExtension({ outPath: args.outPath });
    if (args.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`Packaged ${result.name} v${result.version}`);
      console.log(`  Archive:  ${result.outPath}`);
      console.log(`  Checksum: ${result.sha256Path}`);
      console.log(`  Files:    ${result.fileCount}`);
      console.log(`  Size:     ${result.bytes} bytes`);
      console.log(`  SHA-256:  ${result.sha256}`);
    }
  } catch (err) {
    console.error(`package-extension error: ${err.message}`);
    process.exit(1);
  }
}
