import Redis from "ioredis";
import dotenv from "dotenv";

dotenv.config();

/**
 * Redis Connection & Client Configuration (using ioredis)
 *
 * Key production properties to remember:
 * 1. Dual Clients:
 *    - `redis` handles normal commands (GET/SET/HINCRBY/LPUSH). Uses `maxRetriesPerRequest: 3`
 *      so HTTP requests fail fast & fall back to MongoDB if Redis is temporarily down.
 *    - `pubClient` & `subClient` are dedicated to `@socket.io/redis-adapter` Pub/Sub.
 *      They MUST use `maxRetriesPerRequest: null` so long-lived subscriptions stay alive.
 * 2. TLS (`rediss://`):
 *    - Cloud providers like Upstash & Redis Cloud use `rediss://` (TLS). Passing `tls: {}`
 *      enables encrypted connections automatically when detected.
 * 3. Graceful Fallback:
 *    - If `REDIS_URL` is not set or Redis is unreachable, `isRedisReady()` returns false
 *      and Arthur cleanly falls back to MongoDB/in-memory behavior without crashing.
 */

const REDIS_URL = process.env.REDIS_URL?.trim();

const buildBaseOptions = ({ isPubSub = false } = {}) => {
  const usesTls = REDIS_URL?.startsWith("rediss://");

  return {
    // Pub/Sub connections require `null`; normal command connections fail fast after 3 retries
    maxRetriesPerRequest: isPubSub ? null : 3,
    // Wait for Redis to finish loading its dataset before running commands
    enableReadyCheck: true,
    // Fail connection attempt if server doesn't respond within 10s
    connectTimeout: 10000,
    // Exponential-ish reconnect backoff capped at 3 seconds
    retryStrategy(times) {
      if (times > 10) {
        // Stop spamming reconnect logs after 10 attempts; retry slowly every 15s
        return 15000;
      }
      return Math.min(times * 250, 3000);
    },
    // Enable TLS automatically for Upstash / Redis Cloud (`rediss://...`)
    ...(usesTls ? { tls: { rejectUnauthorized: false } } : {}),
  };
};

let redis = null;
let pubClient = null;
let subClient = null;

if (REDIS_URL) {
  redis = new Redis(REDIS_URL, buildBaseOptions({ isPubSub: false }));
  pubClient = new Redis(REDIS_URL, buildBaseOptions({ isPubSub: true }));
  subClient = pubClient.duplicate();

  redis.on("connect", () => {
    console.log("⚡ Redis connected (command client)");
  });

  redis.on("ready", () => {
    console.log("✅ Redis is ready to serve commands");
  });

  redis.on("error", (err) => {
    console.warn("⚠️ Redis command client error (falling back if needed):", err.message);
    if (err.message?.includes("WRONGPASS")) {
      console.error("❌ Invalid REDIS_URL password/token in server/.env — check your Upstash token.");
      redis.disconnect(false);
    }
  });

  pubClient.on("error", (err) => {
    console.warn("⚠️ Redis PubClient error:", err.message);
    if (err.message?.includes("WRONGPASS")) {
      pubClient.disconnect(false);
    }
  });

  subClient.on("error", (err) => {
    console.warn("⚠️ Redis SubClient error:", err.message);
    if (err.message?.includes("WRONGPASS")) {
      subClient.disconnect(false);
    }
  });
} else {
  console.log("ℹ️ REDIS_URL not set in .env — running in MongoDB/in-memory fallback mode.");
}

/**
 * Helper to check if Redis command client is currently connected and ready.
 */
export const isRedisReady = () => Boolean(redis && redis.status === "ready");

/**
 * Helper to check if Pub/Sub clients are available for Socket.IO adapter.
 */
export const isPubSubAvailable = () => Boolean(pubClient && subClient);

/**
 * Waits briefly for both Pub/Sub clients to authenticate & become ready
 * before attaching `@socket.io/redis-adapter`, preventing unhandled auth crashes.
 */
export const waitForPubSubReady = (timeoutMs = 5000) => {
  if (!pubClient || !subClient) return Promise.resolve(false);
  if (pubClient.status === "ready" && subClient.status === "ready") {
    return Promise.resolve(true);
  }

  const waitClient = (client) =>
    new Promise((resolve) => {
      if (client.status === "ready") return resolve(true);
      const onReady = () => {
        cleanup();
        resolve(true);
      };
      const onError = (err) => {
        if (err.message?.includes("WRONGPASS")) {
          cleanup();
          resolve(false);
        }
      };
      const cleanup = () => {
        client.off("ready", onReady);
        client.off("error", onError);
      };
      client.on("ready", onReady);
      client.on("error", onError);
    });

  return Promise.race([
    Promise.all([waitClient(pubClient), waitClient(subClient)]).then(([a, b]) => a && b),
    new Promise((resolve) => setTimeout(() => resolve(false), timeoutMs)),
  ]);
};

/**
 * Creates a dedicated ioredis connection for BullMQ Queue & Worker.
 * BullMQ strictly requires `maxRetriesPerRequest: null` and recommends
 * `enableReadyCheck: false` on worker connections so blocking commands work reliably.
 */
export const createBullMQConnection = () => {
  if (!REDIS_URL) return null;
  const usesTls = REDIS_URL.startsWith("rediss://");

  const conn = new Redis(REDIS_URL, {
    maxRetriesPerRequest: null, // Strictly required by BullMQ
    enableReadyCheck: false,
    connectTimeout: 10000,
    retryStrategy(times) {
      if (times > 10) return 15000;
      return Math.min(times * 250, 3000);
    },
    ...(usesTls ? { tls: { rejectUnauthorized: false } } : {}),
  });

  conn.on("error", (err) => {
    console.warn("⚠️ BullMQ Redis connection error:", err.message);
    if (err.message?.includes("WRONGPASS")) {
      conn.disconnect(false);
    }
  });

  return conn;
};

export { redis, pubClient, subClient };
export default redis;
