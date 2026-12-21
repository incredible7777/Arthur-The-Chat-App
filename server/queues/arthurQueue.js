import { Queue, Worker } from "bullmq";
import {
  createBullMQConnection,
  isPubSubAvailable,
  waitForPubSubReady,
  redis,
  isRedisReady,
} from "../config/redis.js";
import ChatMessage from "../models/chatmssg.js";
import ChatRoom from "../models/chatroom.js";
import User from "../models/user.js";
import Report from "../models/Report.js";
import {
  REDIS_KEYS,
  incrementUnreadCount,
  invalidateRoomMessagesCache,
} from "../services/redisService.js";
import { isVectorReady } from "../config/upstashVector.js";
import {
  indexMessageInVector,
  backfillRoomInVector,
  deleteMessageFromVector,
  deleteGuestVectors,
} from "../services/vectorService.js";

/**
 * Unified BullMQ Queue & Worker (`arthur-jobs`)
 *
 * Why a single Queue/Worker for all background features?
 * - Upstash Free Tier allows 500k Redis commands/month.
 * - Running 1 Worker with tuned `stalledInterval` (60s) & `drainDelay` (15s)
 *   cuts idle Redis polling significantly compared to running multiple workers.
 *
 * Jobs handled:
 * 1. `deliver-scheduled-message` -> Unlocks & delivers a Time-Capsule at its exact timestamp.
 * 2. `cleanup-guest-user`        -> Deletes temporary `Guest_XXXX` accounts & their messages after 24h.
 * 3. `index-message-vector`      -> Indexes newly sent/unlocked messages into Qdrant for Hybrid RAG.
 * 4. `delete-message-vector`     -> Removes unsent messages from Qdrant so AI never reads deleted text.
 * 5. `backfill-room-vectors`     -> Syncs all old messages of a room into Qdrant once on first open.
 */

const QUEUE_NAME = "arthur-jobs";

export const JOB_NAMES = {
  DELIVER_SCHEDULED_MESSAGE: "deliver-scheduled-message",
  CLEANUP_GUEST_USER: "cleanup-guest-user",
  INDEX_MESSAGE_VECTOR: "index-message-vector",
  DELETE_MESSAGE_VECTOR: "delete-message-vector",
  BACKFILL_ROOM_VECTORS: "backfill-room-vectors",
};

let arthurQueue = null;
let arthurWorker = null;
let queueConn = null;
let workerConn = null;

/**
 * Initializes the BullMQ Queue & Worker once Redis is verified ready.
 * Safe to call on server boot — never crashes if REDIS_URL is missing/invalid.
 */
export const initArthurQueue = async ({ emitToUser }) => {
  if (arthurQueue && arthurWorker) return true;
  if (!isPubSubAvailable()) {
    console.log("ℹ️ BullMQ skipped (REDIS_URL not configured).");
    return false;
  }

  // Wait for Redis auth check before launching BullMQ Worker (prevents WRONGPASS crash)
  const ready = await waitForPubSubReady(5000);
  if (!ready) {
    console.warn("⚠️ BullMQ skipped — Redis not ready.");
    return false;
  }

  queueConn = createBullMQConnection();
  workerConn = createBullMQConnection();

  arthurQueue = new Queue(QUEUE_NAME, {
    connection: queueConn,
    defaultJobOptions: {
      // Automatically clean finished jobs from Redis so Upstash storage stays tiny
      removeOnComplete: true,
      removeOnFail: { count: 50 },
      attempts: 3,
      backoff: {
        type: "exponential",
        delay: 5000,
      },
    },
  });

  arthurQueue.on("error", (err) => {
    console.warn("⚠️ BullMQ Queue error:", err.message);
  });

  arthurWorker = new Worker(
    QUEUE_NAME,
    async (job) => {
      switch (job.name) {
        /* --------------------------------------------------------------------
         * JOB 1: TIME-CAPSULE / SCHEDULED MESSAGE DELIVERY
         * ------------------------------------------------------------------ */
        case JOB_NAMES.DELIVER_SCHEDULED_MESSAGE: {
          const { messageId } = job.data || {};
          if (!messageId) return { skipped: "missing-messageId" };

          const msg = await ChatMessage.findById(messageId);
          if (!msg || msg.isDeleted || !msg.isScheduled) {
            return { skipped: "already-delivered-or-deleted" };
          }

          // Unlock the Time-Capsule and stamp actual delivery time (also updates createdAt so
          // chronological history, pagination, and AI timestamps align with delivery time)
          const deliveredNow = new Date();
          const updatedMsg = await ChatMessage.findOneAndUpdate(
            { _id: msg._id, isScheduled: true, isDeleted: { $ne: true } },
            { $set: { isScheduled: false, deliveredAt: deliveredNow, createdAt: deliveredNow } },
            { new: true, timestamps: false }
          );
          if (!updatedMsg) {
            return { skipped: "already-delivered-or-deleted" };
          }

          const populatedMsg = await ChatMessage.findById(updatedMsg._id).populate(
            "sender",
            "username avatar"
          );
          const payload = populatedMsg.toObject();
          const senderId = String(msg.sender);

          // Clear room history cache so next load includes the newly unlocked Time-Capsule
          await invalidateRoomMessagesCache(msg.chatRoomId);

          // Index the unlocked Time-Capsule into Upstash Vector now that it is visible (never before unlock!)
          await indexMessageInVector(messageId).catch((err) =>
            console.warn("⚠️ Upstash Vector Time-Capsule index warning:", err.message)
          );

          // Notify all room participants in real time
          const room = await ChatRoom.findById(msg.chatRoomId).select("members");
          if (room?.members) {
            await Promise.all(
              room.members.map(async (memberId) => {
                const mid = String(memberId);
                if (mid !== senderId) {
                  await incrementUnreadCount(mid, senderId, 1);
                  if (emitToUser) {
                    await emitToUser(mid, "getMessage", payload);
                  }
                } else if (emitToUser) {
                  await emitToUser(senderId, "scheduledMessageDelivered", payload);
                }
              })
            );
          }

          console.log(`⏳ [TIME-CAPSULE DELIVERED] Message ${messageId} unlocked!`);
          return { delivered: true, messageId };
        }

        /* --------------------------------------------------------------------
         * JOB 2: AUTO-CLEANUP TEMPORARY GUEST ACCOUNT AFTER 24 HOURS
         * ------------------------------------------------------------------ */
        case JOB_NAMES.CLEANUP_GUEST_USER: {
          const { userId } = job.data || {};
          if (!userId) return { skipped: "missing-userId" };

          const user = await User.findById(userId);
          if (!user || !user.isGuest) {
            return { skipped: "not-found-or-not-guest" };
          }

          const uid = String(user._id);

          // Notify any still-open guest tab before wiping the account
          if (emitToUser) {
            await emitToUser(uid, "guestExpired", {
              message: "Your 24-hour temporary Guest session has expired.",
            });
          }

          // 1. Invalidate caches for any chat rooms this guest participated in
          const guestRooms = await ChatRoom.find({ members: uid }).select("_id");
          await Promise.all(guestRooms.map((r) => invalidateRoomMessagesCache(r._id)));

          // 2. Delete all messages sent by the guest & clean up empty rooms
          await deleteGuestVectors(uid);
          await ChatMessage.deleteMany({ sender: uid });
          await ChatRoom.updateMany({ members: uid }, { $pull: { members: uid } });
          await ChatRoom.deleteMany({ members: { $size: 0 } });

          // 3. Remove guest from other users' friend lists, friend requests, and reports
          await User.updateMany(
            {},
            {
              $pull: {
                friends: uid,
                friendRequests: { sender: uid },
              },
            }
          );
          await Report.deleteMany({
            $or: [{ reporter: uid }, { reportedUser: uid }],
          });

          // 4. Clean up Redis keys belonging to this guest
          if (isRedisReady()) {
            const pipeline = redis.pipeline();
            pipeline.del(
              REDIS_KEYS.userSockets(uid),
              REDIS_KEYS.unreadHash(uid),
              REDIS_KEYS.unreadSynced(uid)
            );
            pipeline.srem(REDIS_KEYS.onlineUsers(), uid);
            await pipeline.exec();
          }

          // 5. Delete the temporary Guest user document
          await User.findByIdAndDelete(uid);
          console.log(`🧹 [GUEST CLEANUP] Deleted expired guest ${user.username} (${uid})`);
          return { cleaned: true, userId: uid };
        }

        /* --------------------------------------------------------------------
         * JOB 3: INDEX SINGLE NEW MESSAGE INTO QDRANT (HYBRID RAG)
         * ------------------------------------------------------------------ */
        case JOB_NAMES.INDEX_MESSAGE_VECTOR: {
          const { messageId } = job.data || {};
          if (!messageId) return { skipped: "missing-messageId" };
          const indexed = await indexMessageInVector(messageId);
          return { indexed, messageId };
        }

        /* --------------------------------------------------------------------
         * JOB 4: REMOVE UNSENT MESSAGE FROM UPSTASH VECTOR
         * ------------------------------------------------------------------ */
        case JOB_NAMES.DELETE_MESSAGE_VECTOR: {
          const { messageId } = job.data || {};
          if (!messageId) return { skipped: "missing-messageId" };
          const deleted = await deleteMessageFromVector(messageId);
          return { deleted, messageId };
        }

        /* --------------------------------------------------------------------
         * JOB 5: BACKFILL OLD MESSAGES OF A ROOM INTO UPSTASH VECTOR (ONE-TIME)
         * ------------------------------------------------------------------ */
        case JOB_NAMES.BACKFILL_ROOM_VECTORS: {
          const { chatRoomId } = job.data || {};
          if (!chatRoomId) return { skipped: "missing-chatRoomId" };
          return await backfillRoomInVector(chatRoomId);
        }

        default:
          return { skipped: "unknown-job" };
      }
    },
    {
      connection: workerConn,
      // Tuned for Upstash Free Tier: reduce background polling commands when idle
      stalledInterval: 60000, // Check stalled jobs every 60s (instead of 30s)
      lockDuration: 60000,
      drainDelay: 15,         // Wait 15s when empty before next long-poll
    }
  );

  arthurWorker.on("failed", (job, err) => {
    console.error(`❌ BullMQ Job failed (${job?.name} / ${job?.id}):`, err.message);
  });

  arthurWorker.on("error", (err) => {
    console.warn("⚠️ BullMQ Worker error:", err.message);
  });

  console.log("⚙️ BullMQ Worker started (`arthur-jobs`: Time-Capsules + 24h Guest Cleanup)");
  return true;
};

/**
 * Checks whether BullMQ queue is ready to accept delayed jobs.
 */
export const isQueueReady = () => Boolean(arthurQueue && isRedisReady());

/**
 * Schedules a Time-Capsule message for exact future delivery.
 */
export const enqueueScheduledMessage = async ({ messageId, delayMs }) => {
  if (!isQueueReady()) return false;
  await arthurQueue.add(
    JOB_NAMES.DELIVER_SCHEDULED_MESSAGE,
    { messageId: String(messageId) },
    {
      jobId: `capsule-${messageId}`,
      delay: Math.max(1000, Number(delayMs) || 1000),
    }
  );
  return true;
};

/**
 * Cancels & removes a pending Time-Capsule job from BullMQ before delivery.
 */
export const cancelScheduledMessageJob = async (messageId) => {
  if (!arthurQueue) return;
  try {
    const job = await arthurQueue.getJob(`capsule-${messageId}`);
    if (job) {
      await job.remove();
    }
  } catch (err) {
    console.warn("⚠️ Failed to remove scheduled BullMQ job:", err.message);
  }
};

/**
 * Schedules automatic deletion of a temporary Guest account after 24 hours.
 */
export const enqueueGuestCleanup = async ({
  userId,
  delayMs = 24 * 60 * 60 * 1000, // 24 hours in ms
}) => {
  if (!isQueueReady()) return false;
  await arthurQueue.add(
    JOB_NAMES.CLEANUP_GUEST_USER,
    { userId: String(userId) },
    {
      jobId: `guest-cleanup-${userId}`,
      delay: delayMs,
    }
  );
  return true;
};

/**
 * Queues a newly sent message for background Qdrant indexing (zero impact on chat latency).
 * Falls back to non-blocking background execution if BullMQ/Redis is offline.
 */
export const enqueueMessageIndex = async (messageId) => {
  if (!isVectorReady() || !messageId) return false;
  const idStr = String(messageId);

  if (isQueueReady()) {
    await arthurQueue.add(
      JOB_NAMES.INDEX_MESSAGE_VECTOR,
      { messageId: idStr },
      {
        jobId: `vec-idx-${idStr}`,
        removeOnComplete: 50,
        removeOnFail: 20,
      }
    );
    return true;
  }

  // Fallback if Redis is offline: run asynchronously without blocking the HTTP response
  setImmediate(() => {
    indexMessageInVector(idStr).catch((err) =>
      console.warn("⚠️ Upstash Vector fallback index error:", err.message)
    );
  });
  return true;
};

/**
 * Queues removal of an unsent message from Upstash Vector.
 */
export const enqueueMessageVectorDelete = async (messageId) => {
  if (!isVectorReady() || !messageId) return false;
  const idStr = String(messageId);

  if (isQueueReady()) {
    await arthurQueue.add(
      JOB_NAMES.DELETE_MESSAGE_VECTOR,
      { messageId: idStr },
      {
        jobId: `vec-del-${idStr}`,
        removeOnComplete: 50,
        removeOnFail: 20,
      }
    );
    return true;
  }

  setImmediate(() => {
    deleteMessageFromVector(idStr).catch((err) =>
      console.warn("⚠️ Upstash Vector fallback delete error:", err.message)
    );
  });
  return true;
};

/**
 * Queues a one-time background backfill of a room's old messages into Upstash Vector.
 * Using `jobId: vec-backfill-<roomId>` automatically deduplicates concurrent opens.
 */
export const enqueueRoomBackfill = async (chatRoomId) => {
  if (!isVectorReady() || !chatRoomId) return false;
  const roomStr = String(chatRoomId);

  if (isQueueReady()) {
    await arthurQueue.add(
      JOB_NAMES.BACKFILL_ROOM_VECTORS,
      { chatRoomId: roomStr },
      {
        jobId: `vec-backfill-${roomStr}`,
        removeOnComplete: true,
        removeOnFail: 10,
      }
    );
    return true;
  }

  setImmediate(() => {
    backfillRoomInVector(roomStr).catch((err) =>
      console.warn("⚠️ Upstash Vector fallback backfill error:", err.message)
    );
  });
  return true;
};
