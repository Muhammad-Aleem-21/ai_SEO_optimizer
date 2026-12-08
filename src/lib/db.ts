import mongoose from "mongoose";

// Cache the connection on `global` so hot reloads and serverless invocations
// reuse one connection instead of opening a new one per request.
declare global {
  var _mongooseCache:
    | { conn: typeof mongoose | null; promise: Promise<typeof mongoose> | null }
    | undefined;
}

const cache = (global._mongooseCache ??= { conn: null, promise: null });

export async function connectDB() {
  const raw = process.env.MONGODB_URI;
  const uri = raw?.trim().replace(/^["']|["']$/g, "");
  if (!uri) throw new Error("MONGODB_URI is not set. Add it to .env.local or Vercel Environment Variables.");
  if (cache.conn) return cache.conn;
  cache.promise ??= mongoose.connect(uri, { bufferCommands: false, serverSelectionTimeoutMS: 10_000 });
  try {
    cache.conn = await cache.promise;
  } catch (e) {
    cache.promise = null; // allow a retry on the next request
    throw e;
  }
  return cache.conn;
}
