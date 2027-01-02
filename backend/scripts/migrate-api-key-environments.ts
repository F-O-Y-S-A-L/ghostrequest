import mongoose from 'mongoose';
import { API_KEY_ENVIRONMENTS } from '../src/modules/api-keys/schemas/api-key.schema.js';

/**
 * Idempotent migration script for existing API keys created before environment attribution.
 * - Backfills missing `environment` fields as `null` (never falsely attributing legacy keys to `production`).
 * - Normalizes whitespace/casing on existing string values.
 *
 * Usage: MONGODB_URI=<uri> npx ts-node --esm scripts/migrate-api-key-environments.ts
 */
async function main() {
  const uri = process.env.MONGODB_URI?.trim();
  if (!uri) {
    throw new Error('MONGODB_URI must be set to run migrate-api-key-environments.');
  }

  await mongoose.connect(uri);
  const collection = mongoose.connection.collection('api_keys');

  const missingRes = await collection.updateMany(
    { environment: { $exists: false } },
    { $set: { environment: null } },
  );

  const cursor = collection.find({ environment: { $type: 'string' } }, { projection: { environment: 1 } });
  let normalizedCount = 0;
  let clearedInvalid = 0;

  for await (const doc of cursor) {
    const raw = String(doc.environment);
    const trimmed = raw.trim().toLowerCase();
    const next = (API_KEY_ENVIRONMENTS as readonly string[]).includes(trimmed) ? trimmed : null;
    if (next !== raw) {
      await collection.updateOne({ _id: doc._id }, { $set: { environment: next } });
      if (next === null) clearedInvalid += 1;
      else normalizedCount += 1;
    }
  }

  console.log(
    JSON.stringify({
      backfilledNull: missingRes.modifiedCount,
      normalizedCasing: normalizedCount,
      clearedInvalid,
    }),
  );
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
