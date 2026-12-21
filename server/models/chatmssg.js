import mongoose from "mongoose";

const reactionSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    emoji: {
      type: String,
      required: true,
    },
  },
  { _id: false }
);

const chatMessageSchema = new mongoose.Schema(
  {
    chatRoomId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "ChatRoom",
      required: true,
    },
    sender: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    message: {
      type: String,
      trim: true,
      default: "",
    },
    messageType: {
      type: String,
      enum: ["text", "image", "file"],
      default: "text",
    },
    image: {
      type: String, // Base64 or Image URL
    },
    fileUrl: {
      type: String, // Base64 or File URL
    },
    fileName: {
      type: String,
    },
    fileSize: {
      type: Number, // in bytes
    },
    isPinned: {
      type: Boolean,
      default: false,
    },
    reactions: [reactionSchema],
    isDeleted: {
      type: Boolean,
      default: false, // Soft delete flag for Unsend
    },
    isRead: {
      type: Boolean,
      default: false, // Seen double-check
    },
    readAt: {
      type: Date,
    },
    // Time-Capsule / Scheduled Message fields (delivered later by BullMQ)
    isScheduled: {
      type: Boolean,
      default: false,
      index: true,
    },
    isTimeCapsule: {
      type: Boolean,
      default: false,
    },
    scheduledFor: {
      type: Date,
      default: null,
    },
    deliveredAt: {
      type: Date,
      default: null,
    },
    replyTo: {
      messageId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "ChatMessage",
      },
      senderName: {
        type: String,
      },
      text: {
        type: String,
      },
    },
  },
  {
    timestamps: true,
  }
);

// Compound indexes keep pagination, neighbor context lookups, and unread/read queries O(log N)
chatMessageSchema.index({ chatRoomId: 1, isScheduled: 1, createdAt: -1 });
chatMessageSchema.index({ chatRoomId: 1, sender: 1, isRead: 1, isScheduled: 1 });

const ChatMessage = mongoose.model("ChatMessage", chatMessageSchema);

export default ChatMessage;