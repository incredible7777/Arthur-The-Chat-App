import { redis, isRedisReady } from "../config/redis.js";
import { REDIS_KEYS } from "../services/redisService.js";

/**
 * Distributed Rate Limiter Middleware (Redis INCR + EXPIRE, with in-memory fallback)
 *
 * Why Redis here?
 * - In-memory Maps reset every time the server restarts and leak RAM over time.
 * - Redis `INCR` + `EXPIRE` is atomic, survives deploys, works across multiple server
 *   instances, and automatically deletes expired windows via TTL.
 */

// Fallback store used only when REDIS_URL is not configured or Redis is temporarily down
const fallbackStore = new Map();

const getClientIp = (req) =>
  req.ip ||
  (req.headers["x-forwarded-for"]
    ? String(req.headers["x-forwarded-for"]).split(",")[0].trim()
    : "127.0.0.1");

const createRateLimiter = ({ prefix, windowMs, max, message, keyBy = "emailOrIp" }) => {
  const windowSeconds = Math.max(1, Math.ceil(windowMs / 1000));

  return async (req, res, next) => {
    // Choose identifier strategy: email/IP for auth, userId/IP for AI & chat APIs
    let identifier;
    if (keyBy === "userOrIp") {
      const uid = req.user?.userId && req.user.userId !== "guest_user" ? String(req.user.userId) : null;
      identifier = uid || getClientIp(req);
    } else {
      const emailKey = req.body?.email ? String(req.body.email).toLowerCase().trim() : null;
      identifier = emailKey || getClientIp(req);
    }

    // 1. Primary path: Distributed Redis atomic counter + TTL
    if (isRedisReady()) {
      try {
        const key = REDIS_KEYS.rateLimit(prefix, identifier);
        const count = await redis.incr(key);

        // Set expiration ONLY on the first request in a window (or if key somehow lacks TTL)
        if (count === 1) {
          await redis.expire(key, windowSeconds);
        } else {
          const ttl = await redis.ttl(key);
          if (ttl === -1) {
            await redis.expire(key, windowSeconds);
          }
        }

        if (count > max) {
          console.log(`⚠️ [REDIS RATE LIMIT] Blocked (${prefix}) for: ${identifier}`);
          return res.status(429).json({ message });
        }

        return next();
      } catch (err) {
        console.warn(`⚠️ Redis rate limiter (${prefix}) fallback:`, err.message);
      }
    }

    // 2. Fallback path: In-memory Map with automatic cleanup when expired
    const memKey = `${prefix}:${identifier}`;
    const now = Date.now();
    let record = fallbackStore.get(memKey);

    if (!record || now > record.resetTime) {
      record = { count: 0, resetTime: now + windowMs };
    }

    record.count += 1;
    fallbackStore.set(memKey, record);

    if (record.count > max) {
      console.log(`⚠️ [FALLBACK RATE LIMIT] Blocked (${prefix}) for: ${identifier}`);
      return res.status(429).json({ message });
    }

    next();
  };
};

// Key: arthur:rl:otp_req:<emailOrIp> (EX 900s = 15 mins)
export const otpRequestLimiter = createRateLimiter({
  prefix: "otp_req",
  windowMs: 15 * 60 * 1000,
  max: 50,
  message: "Too many OTP requests for this email. Please try again after a few minutes.",
});

// Key: arthur:rl:otp_verify:<emailOrIp> (EX 900s = 15 mins)
export const otpVerifyLimiter = createRateLimiter({
  prefix: "otp_verify",
  windowMs: 15 * 60 * 1000,
  max: 50,
  message: "Too many verification attempts. Please try again after a few minutes.",
});

// Key: arthur:rl:ai:<userIdOrIp> (EX 60s = 1 min) -> protects Gemini API quota
export const aiRateLimiter = createRateLimiter({
  prefix: "ai",
  windowMs: 60 * 1000,
  max: 20,
  keyBy: "userOrIp",
  message: "You're sending AI requests too fast. Please wait a minute and try again.",
});
