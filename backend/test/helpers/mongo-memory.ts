import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MongoMemoryServer } from 'mongodb-memory-server';

let startupQueue: Promise<void> = Promise.resolve();

function resolveDownloadDir(): string {
  const configured = process.env.MONGOMS_DOWNLOAD_DIR?.trim();
  if (configured) {
    return path.resolve(configured);
  }
  return path.join(os.homedir(), '.cache', 'mongodb-binaries');
}

function isMd5CheckError(err: unknown): err is Error {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const candidate = err as { name?: unknown; message?: unknown };
  return (
    candidate.name === 'Md5CheckFailedError' ||
    (typeof candidate.message === 'string' && candidate.message.includes('MD5 check failed'))
  );
}

function clearCorruptedMongoBinaries(downloadDir: string): void {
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

/**
 * Starts an isolated MongoMemoryServer instance safely with serialized startup,
 * cached binary reuse, a single recovery retry on corrupted MD5 downloads, and
 * a generous launch timeout.
 */
export async function createTestMongoServer(): Promise<MongoMemoryServer> {
  const run = async (): Promise<MongoMemoryServer> => {
    const systemBinary = process.env.MONGOMS_SYSTEM_BINARY?.trim();
    const version = process.env.MONGOMS_VERSION?.trim();
    const downloadDir = resolveDownloadDir();

    const startInstance = () =>
      MongoMemoryServer.create({
        binary: {
          ...(systemBinary && fs.existsSync(systemBinary) ? { systemBinary } : {}),
          ...(version ? { version } : {}),
          ...(process.env.MONGOMS_DOWNLOAD_DIR?.trim() ? { downloadDir } : {}),
        },
        instance: {
          launchTimeout: 30_000,
        },
      });

    try {
      return await startInstance();
    } catch (err) {
      if (!isMd5CheckError(err)) {
        throw err;
      }
      clearCorruptedMongoBinaries(downloadDir);
      try {
        return await startInstance();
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
  };

  const previous = startupQueue;
  let releaseQueue: () => void = () => {};
  startupQueue = new Promise<void>((resolve) => {
    releaseQueue = resolve;
  });

  await previous;
  try {
    return await run();
  } finally {
    releaseQueue();
  }
}

/**
 * Safely stops a MongoMemoryServer instance even if startup only partially completed.
 */
export async function stopTestMongoServer(
  mongod: MongoMemoryServer | undefined,
): Promise<void> {
  if (!mongod) {
    return;
  }
  await mongod.stop({ doCleanup: true, force: true });
}
