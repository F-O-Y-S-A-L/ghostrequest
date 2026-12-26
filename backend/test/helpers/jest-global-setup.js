import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MongoBinary } from 'mongodb-memory-server';

function getDownloadDir() {
  const configured = process.env.MONGOMS_DOWNLOAD_DIR?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  return path.join(os.homedir(), '.cache', 'mongodb-binaries');
}

function isMd5CheckError(err) {
  if (!err || typeof err !== 'object') {
    return false;
  }
  return (
    err.name === 'Md5CheckFailedError' ||
    (typeof err.message === 'string' && err.message.includes('MD5 check failed'))
  );
}

function removeStalePartialDownloads(downloadDir) {
  if (!fs.existsSync(downloadDir)) {
    return;
  }
  for (const entry of fs.readdirSync(downloadDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.downloading')) {
      fs.rmSync(path.join(downloadDir, entry.name), { force: true });
    }
  }
}

function clearCorruptedMongoBinaries(downloadDir) {
  if (!fs.existsSync(downloadDir)) {
    return;
  }
  for (const entry of fs.readdirSync(downloadDir, { withFileTypes: true })) {
    if (
      entry.isFile() &&
      (entry.name.endsWith('.downloading') ||
        entry.name.endsWith('.md5') ||
        /^(?:mongodb-|mongod-)/i.test(entry.name))
    ) {
      fs.rmSync(path.join(downloadDir, entry.name), { force: true });
    }
  }
}

export default async function globalSetup() {
  const systemBinary = process.env.MONGOMS_SYSTEM_BINARY?.trim();
  if (systemBinary && fs.existsSync(systemBinary)) {
    return;
  }

  const downloadDir = getDownloadDir();
  removeStalePartialDownloads(downloadDir);

  const binaryOptions = {
    downloadDir,
    ...(process.env.MONGOMS_VERSION?.trim()
      ? { version: process.env.MONGOMS_VERSION.trim() }
      : {}),
  };

  // Pre-resolve and cache the MongoDB binary once before any test worker starts,
  // preventing concurrent download races and beforeAll hook timeouts.
  let binaryPath;
  try {
    binaryPath = await MongoBinary.getPath(binaryOptions);
  } catch (err) {
    if (!isMd5CheckError(err)) {
      throw err;
    }
    clearCorruptedMongoBinaries(downloadDir);
    try {
      binaryPath = await MongoBinary.getPath(binaryOptions);
    } catch (retryErr) {
      if (isMd5CheckError(retryErr)) {
        throw new Error(
          `${retryErr.message}\nMongoDB binary checksum failed twice in "${downloadDir}". Delete that cache folder and re-run, or set MONGOMS_SYSTEM_BINARY to a local mongod executable.`,
          { cause: retryErr },
        );
      }
      throw retryErr;
    }
  }

  if (binaryPath && fs.existsSync(binaryPath)) {
    process.env.MONGOMS_SYSTEM_BINARY = binaryPath;
  }
}
