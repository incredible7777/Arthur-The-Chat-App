import express from "express";
import http from "http";
import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import cors from "cors";
import dotenv from "dotenv";
import "./config/mongo.js";
import "./config/mailconfig.js";
import { pubClient, subClient, isPubSubAvailable, waitForPubSubReady } from "./config/redis.js";
import { ensureVectorReady } from "./config/upstashVector.js";
import authRoutes from "./routes/auth.js";
import userRoutes from "./routes/user.js";
import chatMessageRoutes from "./routes/chatmssg.js";
import adminRoutes from "./routes/admin.js";
import aiRoutes from "./routes/ai.js";
import { VerifySocketToken } from "./middlewares/verifytoken.js";
import User from "./models/user.js";
import {
  addUserSocket,
  removeUserSocket,
  getUserSocketIds,
  refreshUserSocketTTL,
  clearAllUserSockets,
  setTypingState,
  clearTypingState,
} from "./services/redisService.js";
import { initArthurQueue } from "./queues/arthurQueue.js";

// Load environment variables
dotenv.config();

// Initialize Express App & HTTP Server
const app = express();
// Initialize HTTP server for socket.io
const server = http.createServer(app);

// Increase JSON & URL-encoded payload size limit to 50MB to support base64 image uploads
app.use(express.json({ limit: "50mb" }));
app.use(express.urlencoded({ limit: "50mb", extended: true }));

// Enable CORS for frontend connection
app.use(
  cors({
    origin: true,
    credentials: true,
  })
);

// API Routes mounting
app.use("/api/auth", authRoutes);
app.use("/api/user", userRoutes);
app.use("/api/message", chatMessageRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/ai", aiRoutes);

// Root Health Check Endpoint
app.get("/", (req, res) => {
  res.send("Arthur Real-Time Chat API Server is Running Cleanly 🚀");
});

// Configure Socket.IO Server with CORS + Connection State Recovery
const io = new Server(server, {
  cors: {
    origin: true,
    credentials: true,
  },
  // Feature 1: Connection State Recovery automatically replays missed packets
  // if a client temporarily loses Wi-Fi/mobile signal for up to 2 minutes.
  connectionStateRecovery: {
    maxDisconnectionDuration: 2 * 60 * 1000,
    skipMiddlewares: true,
  },
});

// Feature 1: Attach @socket.io/redis-adapter once Pub/Sub clients authenticate cleanly.
// Waiting for ready prevents an unhandled WRONGPASS crash if REDIS_URL has a bad token.
if (isPubSubAvailable()) {
  waitForPubSubReady().then((ready) => {
    if (ready) {
      io.adapter(createAdapter(pubClient, subClient));
      console.log("📡 Socket.IO Redis Adapter attached (multi-instance Pub/Sub enabled)");
    } else {
      console.warn("⚠️ Redis Pub/Sub not ready — Socket.IO running in single-instance fallback mode.");
    }
  });
}

// Verify JWT token for incoming socket connections
io.use(VerifySocketToken);

/**
 * Helper: Emit a Socket.IO event to ALL open tabs of a target user.
 * Because `@socket.io/redis-adapter` is attached, `io.to(sockId)` works
 * even if the user's tabs are connected to a different Node/Render instance!
 */
const emitToUser = async (targetUserId, eventName, payload) => {
  if (!targetUserId) return;
  const targetSockets = await getUserSocketIds(targetUserId);
  targetSockets.forEach((sockId) => {
    io.to(sockId).emit(eventName, payload);
  });
};

// Expose emitToUser to HTTP controllers (friend requests, AI, admin)
app.set("emitToUser", emitToUser);

// Expose immediate ban kick handler to adminController via Express app context
app.set("disconnectBannedUser", async (bannedUser) => {
  if (!bannedUser?._id) return;
  const uid = String(bannedUser._id);
  const targetSockets = await getUserSocketIds(uid);

  targetSockets.forEach((sockId) => {
    io.to(sockId).emit("accountBanned", {
      message: "Your account has been banned by an administrator.",
    });
  });

  setTimeout(() => {
    targetSockets.forEach((sockId) => {
      io.in(sockId).disconnectSockets(true);
    });
  }, 150);

  await clearAllUserSockets(uid);

  if (Array.isArray(bannedUser.friends) && bannedUser.friends.length > 0) {
    await Promise.all(
      bannedUser.friends.map((friendId) =>
        emitToUser(friendId, "friendOffline", { userId: bannedUser._id })
      )
    );
  }
});

// Initialize Upstash Vector (non-blocking; falls back to MongoDB search if unset)
ensureVectorReady();

// Start BullMQ background worker for Time-Capsules, Guest Cleanup & Vector Indexing
initArthurQueue({ emitToUser });

// Main socket connection event
io.on("connection", async (socket) => {
  const userId = socket.user?.userId ? String(socket.user.userId) : null;
  // Track active typing targets per socket so disconnects clean up immediately
  socket.data.activeTyping = new Map(); // chatRoomId -> receiverId
  console.log(`🔌 User connected to socket: ${userId} (Socket ID: ${socket.id})`);

  if (userId) {
    // Feature 2: Store socket ID in Redis Set `arthur:sockets:<userId>` (with 1h safety TTL)
    // so multi-tab presence survives server restarts and works across clustered servers.
    await addUserSocket(userId, socket.id);

    // Keep the 1h TTL refreshed while this tab remains open (throttled to once every 10 mins)
    // via Socket.IO's built-in Engine.IO ping/pong heartbeat.
    let lastTtlRefresh = Date.now();
    const TTL_REFRESH_INTERVAL_MS = 10 * 60 * 1000;
    socket.conn?.on("heartbeat", () => {
      const now = Date.now();
      if (now - lastTtlRefresh >= TTL_REFRESH_INTERVAL_MS) {
        lastTtlRefresh = now;
        refreshUserSocketTTL(userId, socket.id);
      }
    });

    // Update isOnline: true in MongoDB and notify online friends
    User.findByIdAndUpdate(userId, { isOnline: true }, { new: true })
      .then(async (user) => {
        if (user && user.friends) {
          await Promise.all(
            user.friends.map((friendId) =>
              emitToUser(friendId, "friendOnline", {
                userId: user._id,
                username: user.username,
              })
            )
          );
        }
      })
      .catch((err) => console.error("Online status update error:", err.message));
  }

  // Join Room for 1-on-1 / Group Chat Sync
  socket.on("joinRoom", ({ chatRoomId }) => {
    if (chatRoomId) {
      socket.join(String(chatRoomId));
    }
  });

  // Event: Send real-time private message
  socket.on("sendMessage", async (data) => {
    const { _id, receiverId, message, image, fileUrl, fileName, fileSize, messageType, chatRoomId, sender, createdAt } = data;
    const roomStr = String(chatRoomId);
    const outgoingPayload = {
      _id,
      chatRoomId,
      sender,
      message,
      image,
      fileUrl,
      fileName,
      fileSize,
      messageType,
      createdAt: createdAt || new Date().toISOString(),
    };

    // Broadcast to room
    if (chatRoomId) {
      socket.to(roomStr).emit("getMessage", outgoingPayload);
    }

    // Broadcast to all active tabs of receiverId via Redis presence
    await emitToUser(receiverId, "getMessage", outgoingPayload);

    // Clear any active typing state on message send
    if (chatRoomId && userId) {
      socket.data.activeTyping.delete(String(chatRoomId));
      await clearTypingState(chatRoomId, userId);
    }
  });

  // Event: Handle real-time read receipt (markAsRead)
  socket.on("markAsRead", async ({ chatRoomId, senderId }) => {
    await emitToUser(senderId, "messagesSeen", { chatRoomId });
  });

  // Event: User started typing ✍️ (Feature 7: 4s auto-expiring TTL in Redis)
  socket.on("typing", async ({ receiverId, chatRoomId, username }) => {
    if (chatRoomId && userId) {
      socket.data.activeTyping.set(String(chatRoomId), receiverId);
      await setTypingState(chatRoomId, userId);
    }
    await emitToUser(receiverId, "userTyping", {
      chatRoomId,
      senderId: userId,
      username,
    });
  });

  // Event: User stopped typing
  socket.on("stopTyping", async ({ receiverId, chatRoomId }) => {
    if (chatRoomId && userId) {
      socket.data.activeTyping.delete(String(chatRoomId));
      await clearTypingState(chatRoomId, userId);
    }
    await emitToUser(receiverId, "userStopTyping", {
      chatRoomId,
      senderId: userId,
    });
  });

  // Event: Unsend / Delete Message 🗑️
  socket.on("deleteMessage", async ({ receiverId, messageId, chatRoomId }) => {
    await emitToUser(receiverId, "messageDeleted", { chatRoomId, messageId });
  });

  // Event: Pin / Unpin Message 📌
  socket.on("pinMessage", async ({ receiverId, messageId, isPinned, chatRoomId }) => {
    await emitToUser(receiverId, "messagePinned", { chatRoomId, messageId, isPinned });
  });

  // Event: Emoji Reaction 🎭
  socket.on("reactMessage", async ({ receiverId, messageId, reactions, chatRoomId }) => {
    await emitToUser(receiverId, "messageReacted", { chatRoomId, messageId, reactions });
  });

  // Event: Handle disconnect
  socket.on("disconnect", async () => {
    console.log(`🔌 User disconnected: ${userId} (Socket ID: ${socket.id})`);
    if (!userId) return;

    // Feature 7: Clear any active typing indicators immediately if user closes tab mid-typing
    if (socket.data.activeTyping?.size > 0) {
      await Promise.all(
        Array.from(socket.data.activeTyping.entries()).map(async ([roomId, receiverId]) => {
          await clearTypingState(roomId, userId);
          await emitToUser(receiverId, "userStopTyping", {
            chatRoomId: roomId,
            senderId: userId,
          });
        })
      );
      socket.data.activeTyping.clear();
    }

    // 1. Remove only this tab's socket ID from Redis Set
    // 2. Returns false ONLY when the user has zero open tabs remaining
    const stillOnline = await removeUserSocket(userId, socket.id);

    if (!stillOnline) {
      User.findByIdAndUpdate(userId, { isOnline: false, lastSeen: new Date() })
        .then(async (user) => {
          if (user && user.friends) {
            await Promise.all(
              user.friends.map((friendId) =>
                emitToUser(friendId, "friendOffline", { userId: user._id })
              )
            );
          }
        })
        .catch((err) => console.error("Offline status update error:", err.message));
    }
  });
});

// Start HTTP Server on PORT
const PORT = process.env.PORT || 8080;
server.listen(PORT, () => {
  console.log(`🚀 Arthur Server running on port ${PORT}`);
});