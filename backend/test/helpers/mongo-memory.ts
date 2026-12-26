import fs from "node:fs";
import { MongoMemoryServer } from "mongodb-memory-server";

let startupQueue: Promise<void> = Promise.resolve();

/**
 * Starts an isolated MongoMemoryServer instance safely with serialized startup,
 * cached binary reuse, and a generous launch timeout.
 */
export async function createTestMongoServer(): Promise<MongoMemoryServer> {
  const run = async (): Promise<MongoMemoryServer> => {
    const systemBinary = process.env.MONGOMS_SYSTEM_BINARY?.trim();
    const version = process.env.MONGOMS_VERSION?.trim();
    const downloadDir = process.env.MONGOMS_DOWNLOAD_DIR?.trim();

    return MongoMemoryServer.create({
      binary: {
        ...(systemBinary && fs.existsSync(systemBinary)
          ? { systemBinary }
          : {}),
        ...(systemBinary && fs.existsSync(systemBinary)
          ? {}
          : version
            ? { version }
            : {}),
        ...(downloadDir ? { downloadDir } : {}),
      },
      instance: {
        launchTimeout: 30_000,
      },
    });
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
