import { redis, isRedisReady } from "../config/redis.js";

/**
 * Centralized Redis Helper Service for Arthur
 *
 * Key Naming Convention: `arthur:<feature>:<identifier>`
 * Keeping all keys namespaced & with explicit TTLs prevents memory leaks
 * and makes inspecting Redis (`KEYS arthur:*` or Upstash Data Browser) super easy.
 */

// Key builders (single source of truth so keys never drift across files)
export const REDIS_KEYS = {
  // Feature 2: Multi-tab socket IDs per user (Set) + global online users (Set)
  userSockets: (userId) => `arthur:sockets:${userId}`,
  onlineUsers: () => `arthur:online_users`,

  // Feature 3: Rate limiters (Counter + TTL)
  rateLimit: (prefix, identifier) => `arthur:rl:${prefix}:${identifier}`,

  // Feature 4: OTP hash & failed attempts counter (String + TTL)
  otp: (email) => `arthur:otp:${email}`,
  otpFails: (email) => `arthur:otp_fails:${email}`,

  // Feature 5: Unread badge counts per receiver (Hash: senderId -> count)
  unreadHash: (userId) => `arthur:unread:${userId}`,
  unreadSynced: (userId) => `arthur:unread_synced:${userId}`,

  // Feature 6: Hot room recent messages cache (List of JSON strings, max 50)
  roomMessages: (chatRoomId) => `arthur:room:msgs:${chatRoomId}`,

  // Feature 7: Ephemeral typing indicator (String with 4s auto-expire)
  typing: (chatRoomId, userId) => `arthur:typing:${chatRoomId}:${userId}`,

  // Feature 8: Arthur AI chat summary cache (String with 10m auto-expire)
  aiSummary: (chatRoomId, lastMsgId, msgCount) =>
    `arthur:ai:summary:${chatRoomId}:${lastMsgId}:${msgCount}`,

  // Feature 9: Arthur AI Hybrid RAG memory answer cache (String with 5m auto-expire)
  aiMemory: (userId, promptHash) => `arthur:ai:rag:${userId}:${promptHash}`,
};

// Default TTLs (in seconds)
export const REDIS_TTLS = {
  SOCKET_SET: 3600,     // 1 hour safety TTL for user socket sets
  OTP: 300,             // 5 minutes for OTP & fail counter
  UNREAD_SYNC: 3600,    // 1 hour cache validity for unread hydration flag
  ROOM_CACHE: 3600,     // 1 hour for hot chat message history
  TYPING: 4,            // 4 seconds auto-expire for typing state
  AI_SUMMARY: 600,      // 10 minutes for cached AI chat summaries
  AI_MEMORY: 300,       // 5 minutes for cached AI Hybrid RAG answers
};

// Skip caching individual messages with base64 blobs larger than 32 KB
// so photos/files (up to 10 MB) never exhaust Redis free-tier RAM.
const MAX_CACHED_MEDIA_CHARS = 32 * 1024;

// In-memory fallback map for Feature 2 if Redis is offline
const fallbackOnlineUsers = new Map();

/* ============================================================================
 * FEATURE 2: MULTI-TAB ONLINE PRESENCE (Set + TTL)
 * ========================================================================== */

/**
 * Registers a newly connected Socket.IO tab for `userId`.
 * Uses Redis SADD + EXPIRE so multiple tabs & multiple servers share presence.
 */
export const addUserSocket = async (userId, socketId) => {
  const uid = String(userId);
  const sid = String(socketId);

  if (isRedisReady()) {
    try {
      const pipeline = redis.pipeline();
      pipeline.sadd(REDIS_KEYS.userSockets(uid), sid);
      pipeline.expire(REDIS_KEYS.userSockets(uid), REDIS_TTLS.SOCKET_SET);
      pipeline.sadd(REDIS_KEYS.onlineUsers(), uid);
      await pipeline.exec();
      return;
    } catch (err) {
      console.warn("⚠️ Redis addUserSocket fallback:", err.message);
    }
  }

  if (!fallbackOnlineUsers.has(uid)) {
    fallbackOnlineUsers.set(uid, new Set());
  }
  fallbackOnlineUsers.get(uid).add(sid);
};

/**
 * Removes a disconnected Socket.IO tab for `userId`.
 * Returns `true` if the user still has other tabs open, or `false` if all tabs are closed.
 */
export const removeUserSocket = async (userId, socketId) => {
  const uid = String(userId);
  const sid = String(socketId);

  if (isRedisReady()) {
    try {
      await redis.srem(REDIS_KEYS.userSockets(uid), sid);
      const remaining = await redis.scard(REDIS_KEYS.userSockets(uid));
      if (remaining === 0) {
        const pipeline = redis.pipeline();
        pipeline.del(REDIS_KEYS.userSockets(uid));
        pipeline.srem(REDIS_KEYS.onlineUsers(), uid);
        await pipeline.exec();
        return false; // User is completely offline now
      }
      return true; // User still has other active tabs
    } catch (err) {
      console.warn("⚠️ Redis removeUserSocket fallback:", err.message);
    }
  }

  if (fallbackOnlineUsers.has(uid)) {
    const set = fallbackOnlineUsers.get(uid);
    set.delete(sid);
    if (set.size === 0) {
      fallbackOnlineUsers.delete(uid);
      return false;
    }
    return true;
  }
  return false;
};

/**
 * Gets all active socket IDs for a user (useful for direct multi-tab targeting).
 */
export const getUserSocketIds = async (userId) => {
  const uid = String(userId);

  if (isRedisReady()) {
    try {
      return await redis.smembers(REDIS_KEYS.userSockets(uid));
    } catch (err) {
      console.warn("⚠️ Redis getUserSocketIds fallback:", err.message);
    }
  }

  const set = fallbackOnlineUsers.get(uid);
  return set ? Array.from(set) : [];
};

/**
 * Keeps an active user's 1-hour socket TTL alive while the browser tab stays open.
 * Uses 1 lightweight `EXPIRE` command; if the key ever disappeared (e.g. Redis restart),
 * it automatically re-adds the socket so presence self-heals.
 */
export const refreshUserSocketTTL = async (userId, socketId) => {
  if (!isRedisReady() || !userId) return;
  const uid = String(userId);
  try {
    const extended = await redis.expire(REDIS_KEYS.userSockets(uid), REDIS_TTLS.SOCKET_SET);
    if (extended === 0 && socketId) {
      await addUserSocket(uid, socketId);
    }
  } catch (err) {
    console.warn("⚠️ Redis refreshUserSocketTTL error:", err.message);
  }
};

/**
 * Removes all tracked socket IDs and online presence for a user (e.g., on admin ban).
 */
export const clearAllUserSockets = async (userId) => {
  const uid = String(userId);

  if (isRedisReady()) {
    try {
      const pipeline = redis.pipeline();
      pipeline.del(REDIS_KEYS.userSockets(uid));
      pipeline.srem(REDIS_KEYS.onlineUsers(), uid);
      await pipeline.exec();
    } catch (err) {
      console.warn("⚠️ Redis clearAllUserSockets fallback:", err.message);
    }
  }

  fallbackOnlineUsers.delete(uid);
};

/* ============================================================================
 * FEATURE 5: O(1) UNREAD MESSAGE COUNTERS (Redis Hash)
 * ========================================================================== */

/**
 * Increments unread count for `receiverId` from `senderId` by `delta` (default +1).
 */
export const incrementUnreadCount = async (receiverId, senderId, delta = 1) => {
  if (!isRedisReady() || !receiverId || !senderId) return;
  try {
    const key = REDIS_KEYS.unreadHash(String(receiverId));
    const newVal = await redis.hincrby(key, String(senderId), delta);
    if (newVal <= 0) {
      await redis.hdel(key, String(senderId));
    }
  } catch (err) {
    console.warn("⚠️ Redis incrementUnreadCount error:", err.message);
  }
};

/**
 * Clears all unread counts from `senderId` for `receiverId` when room is opened/read.
 */
export const clearUnreadCountForSender = async (receiverId, senderId) => {
  if (!isRedisReady() || !receiverId || !senderId) return;
  try {
    await redis.hdel(REDIS_KEYS.unreadHash(String(receiverId)), String(senderId));
  } catch (err) {
    console.warn("⚠️ Redis clearUnreadCountForSender error:", err.message);
  }
};

/**
 * Reads unread counts map `{ senderId: number }` from Redis if hydrated.
 * Returns `null` on cache miss so controller can hydrate from MongoDB once.
 */
export const getCachedUnreadCounts = async (userId) => {
  if (!isRedisReady()) return null;
  try {
    const uid = String(userId);
    const isSynced = await redis.exists(REDIS_KEYS.unreadSynced(uid));
    if (!isSynced) return null; // Cache miss -> hydrate from MongoDB

    const raw = await redis.hgetall(REDIS_KEYS.unreadHash(uid));
    const parsed = {};
    for (const [senderId, count] of Object.entries(raw)) {
      const n = Number(count);
      if (n > 0) parsed[senderId] = n;
    }
    return parsed;
  } catch (err) {
    console.warn("⚠️ Redis getCachedUnreadCounts error:", err.message);
    return null;
  }
};

/**
 * Populates Redis unread hash from a MongoDB aggregation result and marks it synced.
 */
export const setCachedUnreadCounts = async (userId, countsObj) => {
  if (!isRedisReady()) return;
  try {
    const uid = String(userId);
    const hashKey = REDIS_KEYS.unreadHash(uid);
    const pipeline = redis.pipeline();
    pipeline.del(hashKey);

    const entries = Object.entries(countsObj || {}).filter(([, v]) => Number(v) > 0);
    if (entries.length > 0) {
      const flat = {};
      for (const [k, v] of entries) {
        flat[String(k)] = Number(v);
      }
      pipeline.hset(hashKey, flat);
    }

    pipeline.set(REDIS_KEYS.unreadSynced(uid), "1", "EX", REDIS_TTLS.UNREAD_SYNC);
    await pipeline.exec();
  } catch (err) {
    console.warn("⚠️ Redis setCachedUnreadCounts error:", err.message);
  }
};

/* ============================================================================
 * FEATURE 6: HOT CHAT HISTORY CACHE (Redis List, latest 50 messages)
 * ========================================================================== */

const hasHeavyMediaPayload = (msg) =>
  (typeof msg?.image === "string" && msg.image.length > MAX_CACHED_MEDIA_CHARS) ||
  (typeof msg?.fileUrl === "string" && msg.fileUrl.length > MAX_CACHED_MEDIA_CHARS);

/**
 * Fetches cached messages for a chat room if available (chronological order).
 * Returns `null` on cache miss.
 */
export const getCachedRoomMessages = async (chatRoomId) => {
  if (!isRedisReady()) return null;
  try {
    const key = REDIS_KEYS.roomMessages(String(chatRoomId));
    const items = await redis.lrange(key, 0, -1);
    if (!items || items.length === 0) return null;
    return items.map((raw) => JSON.parse(raw));
  } catch (err) {
    console.warn("⚠️ Redis getCachedRoomMessages error:", err.message);
    return null;
  }
};

/**
 * Caches up to the latest 50 messages for a room (only if no oversized base64 blobs exist).
 */
export const setCachedRoomMessages = async (chatRoomId, messages = []) => {
  if (!isRedisReady() || !Array.isArray(messages) || messages.length === 0) return;

  // Keep only the latest 50 messages in chronological order
  const latest50 = messages.slice(-50);

  // Protect Redis RAM: skip caching rooms containing large inline base64 attachments
  if (latest50.some(hasHeavyMediaPayload)) {
    await invalidateRoomMessagesCache(chatRoomId);
    return;
  }

  try {
    const key = REDIS_KEYS.roomMessages(String(chatRoomId));
    const pipeline = redis.pipeline();
    pipeline.del(key);
    pipeline.rpush(key, ...latest50.map((m) => JSON.stringify(m)));
    pipeline.expire(key, REDIS_TTLS.ROOM_CACHE);
    await pipeline.exec();
  } catch (err) {
    console.warn("⚠️ Redis setCachedRoomMessages error:", err.message);
  }
};

/**
 * Appends a single newly sent message to the room cache if the room is currently cached
 * and the message doesn't contain a large base64 attachment.
 */
export const appendCachedRoomMessage = async (chatRoomId, messageObj) => {
  if (!isRedisReady() || !messageObj) return;

  if (hasHeavyMediaPayload(messageObj)) {
    await invalidateRoomMessagesCache(chatRoomId);
    return;
  }

  try {
    const key = REDIS_KEYS.roomMessages(String(chatRoomId));
    const exists = await redis.exists(key);
    if (!exists) return; // Don't create a partial list if room wasn't cached yet

    const pipeline = redis.pipeline();
    pipeline.rpush(key, JSON.stringify(messageObj));
    pipeline.ltrim(key, -50, -1); // Keep only the newest 50 items
    pipeline.expire(key, REDIS_TTLS.ROOM_CACHE);
    await pipeline.exec();
  } catch (err) {
    console.warn("⚠️ Redis appendCachedRoomMessage error:", err.message);
  }
};

/**
 * Deletes room history cache on mutations (unsend, pin, react, mark read)
 * so the next fetch cleanly refreshes from MongoDB.
 */
export const invalidateRoomMessagesCache = async (chatRoomId) => {
  if (!isRedisReady() || !chatRoomId) return;
  try {
    await redis.del(REDIS_KEYS.roomMessages(String(chatRoomId)));
  } catch (err) {
    console.warn("⚠️ Redis invalidateRoomMessagesCache error:", err.message);
  }
};

/* ============================================================================
 * FEATURE 7: AUTO-EXPIRING TYPING STATE (String + 4s TTL)
 * ========================================================================== */

export const setTypingState = async (chatRoomId, userId) => {
  if (!isRedisReady() || !chatRoomId || !userId) return;
  try {
    await redis.set(
      REDIS_KEYS.typing(String(chatRoomId), String(userId)),
      "1",
      "EX",
      REDIS_TTLS.TYPING
    );
  } catch (err) {
    console.warn("⚠️ Redis setTypingState error:", err.message);
  }
};

export const clearTypingState = async (chatRoomId, userId) => {
  if (!isRedisReady() || !chatRoomId || !userId) return;
  try {
    await redis.del(REDIS_KEYS.typing(String(chatRoomId), String(userId)));
  } catch (err) {
    console.warn("⚠️ Redis clearTypingState error:", err.message);
  }
};
