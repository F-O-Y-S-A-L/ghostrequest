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

export default async function globalSetup() {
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
  const binaryPath = await MongoBinary.getPath(binaryOptions);
  if (binaryPath && fs.existsSync(binaryPath)) {
    process.env.MONGOMS_SYSTEM_BINARY = binaryPath;
  }
}
