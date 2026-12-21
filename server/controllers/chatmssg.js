import mongoose from "mongoose";
import ChatRoom from "../models/chatroom.js";
import ChatMessage from "../models/chatmssg.js";
import {
  incrementUnreadCount,
  clearUnreadCountForSender,
  getCachedUnreadCounts,
  setCachedUnreadCounts,
  getCachedRoomMessages,
  setCachedRoomMessages,
  appendCachedRoomMessage,
  invalidateRoomMessagesCache,
} from "../services/redisService.js";
import {
  isQueueReady,
  enqueueScheduledMessage,
  cancelScheduledMessageJob,
  enqueueMessageIndex,
  enqueueMessageVectorDelete,
  enqueueRoomBackfill,
} from "../queues/arthurQueue.js";
import { isVectorReady } from "../config/upstashVector.js";

/**
 * Get or create a 1-on-1 Chat Room between two users
 */
export const getOrCreateRoom = async (req, res) => {
  try {
    const { receiverId } = req.body;
    const senderId = req.user.userId;

    // Find existing room containing both members
    let room = await ChatRoom.findOne({
      members: { $all: [senderId, receiverId] },
    });

    if (!room) {
      room = await ChatRoom.create({
        members: [senderId, receiverId],
      });
    }

    res.status(200).json(room);
  } catch (error) {
    res.status(500).json({ message: "Failed to get/create chat room", error: error.message });
  }
};

/**
 * Send a chat message (text, image, or document file) & save to database
 */
export const createMessage = async (req, res) => {
  try {
    const { chatRoomId, message, image, fileUrl, fileName, fileSize, messageType, replyTo } = req.body;
    const senderId = req.user.userId;

    const newMessage = await ChatMessage.create({
      chatRoomId,
      sender: senderId,
      message: message || "",
      image: image || null,
      fileUrl: fileUrl || null,
      fileName: fileName || null,
      fileSize: fileSize || null,
      messageType: messageType || (image ? "image" : fileUrl ? "file" : "text"),
      replyTo: replyTo || null,
    });

    const populatedMessage = await ChatMessage.findById(newMessage._id).populate(
      "sender",
      "username avatar"
    );

    // Feature 5: Increment unread counter in Redis Hash `arthur:unread:<receiverId>`
    const room = await ChatRoom.findById(chatRoomId).select("members");
    if (room?.members) {
      await Promise.all(
        room.members
          .filter((memberId) => String(memberId) !== String(senderId))
          .map((receiverId) => incrementUnreadCount(receiverId, senderId, 1))
      );
    }

    // Feature 6: Append newly sent message to hot room cache (keeps latest 50)
    await appendCachedRoomMessage(chatRoomId, populatedMessage.toObject());

    // Hybrid RAG: Queue background Qdrant indexing (does not block chat response)
    enqueueMessageIndex(populatedMessage._id).catch(() => {});

    res.status(201).json(populatedMessage);
  } catch (error) {
    res.status(500).json({ message: "Failed to create message", error: error.message });
  }
};

/**
 * Get paginated messages for a specific chat room (consistent 50-message window across Redis & DB).
 * Supports `?before=<ISO timestamp>&limit=50` for loading older history.
 */
export const getMessagesByRoom = async (req, res) => {
  try {
    const { chatRoomId } = req.params;
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 100);
    const before = req.query.before ? new Date(req.query.before) : null;
    const hasValidBefore = Boolean(before && !Number.isNaN(before.getTime()));

    // Lazy auto-sync: If Upstash Vector hasn't indexed this room's old messages yet, backfill in background
    if (isVectorReady()) {
      ChatRoom.findById(chatRoomId)
        .select("isVectorSynced")
        .lean()
        .then((room) => {
          if (room && !room.isVectorSynced) {
            enqueueRoomBackfill(chatRoomId).catch(() => {});
          }
        })
        .catch(() => {});
    }

    // Initial load (latest 50 messages): serve from Redis cache if available
    if (!hasValidBefore && limit === 50) {
      const cachedMessages = await getCachedRoomMessages(chatRoomId);
      if (cachedMessages) {
        const oldestTime = cachedMessages[0]?.createdAt ? new Date(cachedMessages[0].createdAt) : null;
        const hasMore = oldestTime
          ? Boolean(
              await ChatMessage.exists({
                chatRoomId,
                isScheduled: { $ne: true },
                createdAt: { $lt: oldestTime },
              })
            )
          : false;
        return res.status(200).json({ messages: cachedMessages, hasMore });
      }
    }

    const queryFilter = {
      chatRoomId,
      isScheduled: { $ne: true }, // Keep pending Time-Capsules hidden until unlocked
    };
    if (hasValidBefore) {
      queryFilter.createdAt = { $lt: before };
    }

    // Fetch `limit + 1` newest-first so we know accurately whether older messages exist
    const rawDocs = await ChatMessage.find(queryFilter)
      .populate("sender", "username avatar")
      .sort({ createdAt: -1 })
      .limit(limit + 1);

    const hasMore = rawDocs.length > limit;
    const messages = (hasMore ? rawDocs.slice(0, limit) : rawDocs).reverse();

    // Cache latest 50 messages in Redis (`arthur:room:msgs:<chatRoomId>`, EX 3600)
    if (!hasValidBefore && limit === 50 && messages.length > 0) {
      await setCachedRoomMessages(
        chatRoomId,
        messages.map((m) => m.toObject())
      );
    }

    res.status(200).json({ messages, hasMore });
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch messages", error: error.message });
  }
};

/**
 * Mark all unread messages in a room as read
 */
export const markMessagesAsRead = async (req, res) => {
  try {
    const { chatRoomId } = req.body;
    const currentUserId = req.user.userId;

    const readUpdate = await ChatMessage.updateMany(
      {
        chatRoomId,
        sender: { $ne: currentUserId },
        isRead: false,
        isScheduled: { $ne: true }, // Never mark pending future Time-Capsules as read
      },
      {
        $set: { isRead: true, readAt: new Date() },
      }
    );

    // Feature 6: Invalidate room cache if `isRead` flags changed so seen checkmarks stay accurate
    if (readUpdate.modifiedCount > 0) {
      await invalidateRoomMessagesCache(chatRoomId);
    }

    // Feature 5: Clear unread badge count in Redis (`HDEL arthur:unread:<currentUserId> <senderId>`)
    const room = await ChatRoom.findById(chatRoomId).select("members");
    if (room?.members) {
      await Promise.all(
        room.members
          .filter((memberId) => String(memberId) !== String(currentUserId))
          .map((otherId) => clearUnreadCountForSender(currentUserId, otherId))
      );
    }

    res.status(200).json({ success: true, message: "Messages marked as read" });
  } catch (error) {
    res.status(500).json({ message: "Failed to mark messages as read", error: error.message });
  }
};

/**
 * Get unread message counts for all friends of logged in user
 */
export const getUnreadCounts = async (req, res) => {
  try {
    const currentUserId = req.user.userId;

    // Feature 5: Try O(1) Redis Hash lookup first (`HGETALL arthur:unread:<userId>`)
    const cachedCounts = await getCachedUnreadCounts(currentUserId);
    if (cachedCounts !== null) {
      return res.status(200).json(cachedCounts);
    }

    // Cache miss or Redis offline -> compute from MongoDB scoped to rooms user belongs to
    const userRooms = await ChatRoom.find({ members: currentUserId }).select("_id");
    const roomIds = userRooms.map((r) => r._id);

    const counts = {};
    if (roomIds.length > 0) {
      const unreadMessages = await ChatMessage.aggregate([
        {
          $match: {
            chatRoomId: { $in: roomIds },
            sender: { $ne: new mongoose.Types.ObjectId(currentUserId) },
            isRead: false,
            isDeleted: false,
            isScheduled: { $ne: true }, // Exclude undelivered scheduled Time-Capsules
          },
        },
        {
          $group: {
            _id: "$sender",
            count: { $sum: 1 },
          },
        },
      ]);

      unreadMessages.forEach((item) => {
        counts[item._id.toString()] = item.count;
      });
    }

    // Hydrate Redis Hash so subsequent calls are O(1)
    await setCachedUnreadCounts(currentUserId, counts);

    res.status(200).json(counts);
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch unread counts", error: error.message });
  }
};

/**
 * Unsend / Delete a message
 */
export const deleteMessage = async (req, res) => {
  try {
    const { messageId } = req.params;
    const currentUserId = req.user.userId;

    const message = await ChatMessage.findById(messageId);
    if (!message) {
      return res.status(404).json({ message: "Message not found" });
    }

    if (message.sender.toString() !== currentUserId) {
      return res.status(403).json({ message: "You can only unsend your own messages" });
    }

    const wasUnread = !message.isRead;
    message.isDeleted = true;
    message.message = "This message was unsent";
    message.image = null;
    message.fileUrl = null;
    await message.save();

    // If an unread message is unsent before receiver reads it, decrement their Redis unread badge
    if (wasUnread) {
      const room = await ChatRoom.findById(message.chatRoomId).select("members");
      if (room?.members) {
        await Promise.all(
          room.members
            .filter((memberId) => String(memberId) !== String(currentUserId))
            .map((receiverId) => incrementUnreadCount(receiverId, currentUserId, -1))
        );
      }
    }

    // Feature 6: Invalidate room cache on unsend so deleted state reflects immediately
    await invalidateRoomMessagesCache(message.chatRoomId);

    // Hybrid RAG: Remove unsent message from Qdrant so AI never references deleted messages
    enqueueMessageVectorDelete(messageId).catch(() => {});

    res.status(200).json({ success: true, message });
  } catch (error) {
    res.status(500).json({ message: "Failed to unsend message", error: error.message });
  }
};

/**
 * Toggle Pin / Unpin a message
 */
export const togglePinMessage = async (req, res) => {
  try {
    const { messageId } = req.params;

    const message = await ChatMessage.findById(messageId);
    if (!message) {
      return res.status(404).json({ message: "Message not found" });
    }

    message.isPinned = !message.isPinned;
    await message.save();

    const updated = await ChatMessage.findById(messageId).populate("sender", "username avatar");

    // Feature 6: Invalidate room cache when pin status changes
    await invalidateRoomMessagesCache(message.chatRoomId);

    res.status(200).json(updated);
  } catch (error) {
    res.status(500).json({ message: "Failed to toggle pin message", error: error.message });
  }
};

/**
 * Toggle emoji reaction on a message
 */
export const toggleReaction = async (req, res) => {
  try {
    const { messageId } = req.params;
    const { emoji } = req.body;
    const currentUserId = req.user.userId;

    const message = await ChatMessage.findById(messageId);
    if (!message) {
      return res.status(404).json({ message: "Message not found" });
    }

    // Check if user already reacted with this emoji
    const existingIndex = message.reactions.findIndex(
      (r) => r.user.toString() === currentUserId && r.emoji === emoji
    );

    if (existingIndex > -1) {
      // Remove reaction if clicked again
      message.reactions.splice(existingIndex, 1);
    } else {
      // Replace existing reaction from this user or add new
      const userReactionIndex = message.reactions.findIndex(
        (r) => r.user.toString() === currentUserId
      );
      if (userReactionIndex > -1) {
        message.reactions[userReactionIndex].emoji = emoji;
      } else {
        message.reactions.push({ user: currentUserId, emoji });
      }
    }

    await message.save();
    const updated = await ChatMessage.findById(messageId).populate("sender", "username avatar");

    // Feature 6: Invalidate room cache when emoji reactions change
    await invalidateRoomMessagesCache(message.chatRoomId);

    res.status(200).json(updated);
  } catch (error) {
    res.status(500).json({ message: "Failed to update reaction", error: error.message });
  }
};

/**
 * Schedule a Time-Capsule message via BullMQ delayed job
 */
export const scheduleMessage = async (req, res) => {
  try {
    const {
      chatRoomId,
      message,
      image,
      fileUrl,
      fileName,
      fileSize,
      messageType,
      replyTo,
      scheduledFor,
    } = req.body;
    const senderId = req.user.userId;

    if (!chatRoomId || !scheduledFor) {
      return res.status(400).json({ message: "chatRoomId and scheduledFor timestamp are required" });
    }

    if (!message?.trim() && !image && !fileUrl) {
      return res.status(400).json({ message: "Cannot schedule an empty Time-Capsule" });
    }

    const targetDate = new Date(scheduledFor);
    if (Number.isNaN(targetDate.getTime())) {
      return res.status(400).json({ message: "Invalid scheduledFor date" });
    }

    const delayMs = targetDate.getTime() - Date.now();
    if (delayMs < 5000) {
      return res.status(400).json({ message: "Please pick a time at least 5 seconds in the future" });
    }
    if (delayMs > 30 * 24 * 60 * 60 * 1000) {
      return res.status(400).json({ message: "Time-Capsules can be scheduled up to 30 days ahead" });
    }

    if (!isQueueReady()) {
      return res.status(503).json({
        message: "Time-Capsule queue requires Redis to be connected.",
      });
    }

    const newCapsule = await ChatMessage.create({
      chatRoomId,
      sender: senderId,
      message: message || "",
      image: image || null,
      fileUrl: fileUrl || null,
      fileName: fileName || null,
      fileSize: fileSize || null,
      messageType: messageType || (image ? "image" : fileUrl ? "file" : "text"),
      replyTo: replyTo || null,
      isScheduled: true,
      isTimeCapsule: true,
      scheduledFor: targetDate,
    });

    const queued = await enqueueScheduledMessage({
      messageId: newCapsule._id,
      delayMs,
    });

    if (!queued) {
      await ChatMessage.findByIdAndDelete(newCapsule._id);
      return res.status(503).json({ message: "Failed to enqueue Time-Capsule job" });
    }

    const populated = await ChatMessage.findById(newCapsule._id).populate(
      "sender",
      "username avatar"
    );

    res.status(201).json(populated);
  } catch (error) {
    res.status(500).json({ message: "Failed to schedule Time-Capsule", error: error.message });
  }
};

/**
 * List pending Time-Capsules created by the logged-in user in a room
 */
export const getScheduledMessages = async (req, res) => {
  try {
    const { chatRoomId } = req.params;
    const currentUserId = req.user.userId;

    const capsules = await ChatMessage.find({
      chatRoomId,
      sender: currentUserId,
      isScheduled: true,
      isDeleted: false,
    })
      .populate("sender", "username avatar")
      .sort({ scheduledFor: 1 });

    res.status(200).json(capsules);
  } catch (error) {
    res.status(500).json({ message: "Failed to fetch scheduled Time-Capsules", error: error.message });
  }
};

/**
 * Cancel a pending Time-Capsule before it unlocks
 */
export const cancelScheduledMessage = async (req, res) => {
  try {
    const { messageId } = req.params;
    const currentUserId = req.user.userId;

    const msg = await ChatMessage.findById(messageId);
    if (!msg || !msg.isScheduled) {
      return res.status(404).json({ message: "Scheduled Time-Capsule not found" });
    }

    if (String(msg.sender) !== String(currentUserId)) {
      return res.status(403).json({ message: "You can only cancel your own Time-Capsules" });
    }

    await cancelScheduledMessageJob(messageId);
    await ChatMessage.findByIdAndDelete(messageId);

    res.status(200).json({ success: true, messageId });
  } catch (error) {
    res.status(500).json({ message: "Failed to cancel Time-Capsule", error: error.message });
  }
};