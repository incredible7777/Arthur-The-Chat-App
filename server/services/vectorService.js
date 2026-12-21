import crypto from "crypto";
import ChatMessage from "../models/chatmssg.js";
import ChatRoom from "../models/chatroom.js";
import {
  isVectorReady,
  getVectorCapabilities,
  withNamespace,
  vectorRequest,
} from "../config/upstashVector.js";

/**
 * Upstash Vector Hybrid RAG Service
 *
 * Handles:
 * 1. Noise filtering (skips trivial fillers like "hi" / "ok" to save quota)
 * 2. Context-enriched text formatting (sender + previous 2 messages + date)
 * 3. Automatic Hosted-Model mode (`/upsert-data`, `/query-data`) OR Custom-Vector mode (`/upsert`, `/query`)
 * 4. SQL-like metadata filtering scoped strictly to rooms the user belongs to
 * 5. Sync cleanup on message unsend (`delete`) and 24h guest expiry
 */

const GREETING_FILLERS = new Set([
  "hi",
  "hii",
  "hiii",
  "hey",
  "hello",
  "hmm",
  "hmmm",
  "bye",
  "gn",
  "gm",
  "ty",
  "thx",
  "thanks",
  "lol",
  "lmao",
]);

// Short replies/decisions that can completely change a plan or answer ("Yes", "No", "5 PM?")
const SHORT_DECISION_REPLIES = new Set([
  "yes",
  "no",
  "ok",
  "okay",
  "okk",
  "yeah",
  "yep",
  "nope",
  "haan",
  "ha",
  "na",
  "sure",
  "done",
  "fine",
]);

const STOP_WORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "am", "be", "been",
  "in", "on", "at", "to", "for", "of", "and", "or", "but", "it",
  "this", "that", "with", "as", "by", "from", "me", "my", "you",
  "your", "i", "we", "they", "he", "she", "his", "her", "hai", "ho",
  "ka", "ki", "ke", "ko", "se", "mein", "me", "bhi", "toh", "kya",
]);

const SPARSE_VOCAB_SIZE = 1000000;

/**
 * Escapes string values safely for Upstash SQL-like metadata filter strings.
 */
const escapeFilterValue = (val) => String(val).replace(/'/g, "''");

/**
 * Skips standalone greeting noise ("hi", "gm", "lol"), while keeping short replies
 * and confirmations/corrections ("Yes", "No", "Okay", "5 PM?") when they follow context.
 */
export const shouldIndexMessage = (msg, prevMsgs = []) => {
  if (!msg || msg.isDeleted || msg.isScheduled) return false;

  const text = (msg.message || "").trim();
  const hasFile = Boolean(msg.fileName);

  if (!text && !hasFile) return false;
  if (hasFile) return true;

  const normalized = text.toLowerCase().replace(/[!?.🙏❤️😂👍🔥😮\s]+/g, " ").trim();
  const bareWord = text.toLowerCase().replace(/[!?.🙏❤️😂👍🔥😮\s]+/g, "");

  if (GREETING_FILLERS.has(bareWord)) return false;

  const hasContext = Boolean(msg.replyTo?.messageId || msg.replyTo?.text) || prevMsgs.length > 0;
  if (hasContext) {
    // Keep short decision words ("Yes", "No", "Ok") and short time/number replies ("5 PM?", "4")
    if (SHORT_DECISION_REPLIES.has(bareWord) || /\d/.test(normalized) || text.includes("?")) {
      return true;
    }
  }

  if (bareWord.length < 4) return false;
  if (SHORT_DECISION_REPLIES.has(bareWord) && !hasContext) return false;

  return true;
};

/**
 * Builds a lightweight Sparse Vector `{ indices, values }` used only when the Upstash
 * index is a Custom Hybrid index without a hosted BM25 embedding model.
 */
export const buildSparseVector = (text) => {
  if (!text) return { indices: [], values: [] };

  const tokens = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));

  if (tokens.length === 0) return { indices: [], values: [] };

  const termCounts = new Map();
  for (const token of tokens) {
    const hashBuf = crypto.createHash("md5").update(token).digest();
    const idx = hashBuf.readUInt32BE(0) % SPARSE_VOCAB_SIZE;
    termCounts.set(idx, (termCounts.get(idx) || 0) + 1);
  }

  const indices = [];
  const values = [];
  for (const [idx, count] of termCounts.entries()) {
    indices.push(idx);
    values.push(1 + Math.log(count));
  }

  return { indices, values };
};

/**
 * Calls Gemini Embedding API in batches when using a Custom Vector index (no hosted model).
 */
export const embedTextsBatch = async (texts = [], dimension = 768) => {
  const apiKey = process.env.GEMINI_API_KEY?.replace(/["'\r\n]/g, "").trim();
  if (!apiKey || texts.length === 0) return null;

  const modelsToTry = ["gemini-embedding-001", "text-embedding-004"];

  for (const modelName of modelsToTry) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:batchEmbedContents?key=${apiKey}`;
      const requests = texts.map((t) => ({
        model: `models/${modelName}`,
        content: { parts: [{ text: String(t).slice(0, 2000) }] },
        outputDimensionality: dimension,
      }));

      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requests }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(data.embeddings) && data.embeddings.length === texts.length) {
        return data.embeddings.map((e) => e.values);
      }
    } catch (err) {
      console.warn(`⚠️ Gemini embedding (${modelName}) error:`, err.message);
    }
  }

  return null;
};

/**
 * Formats a message with sender name + previous 2 messages (or reply preview) + date
 * so short replies like "14 Nov ko hai" keep full meaning in vector search.
 */
export const buildEmbeddingText = (msg, prevMsgs = []) => {
  const senderName =
    typeof msg.sender === "object" ? msg.sender?.username || "User" : "User";
  const dateLabel = msg.createdAt
    ? new Date(msg.createdAt).toLocaleDateString("en-IN", {
        timeZone: "Asia/Kolkata",
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : "";

  const parts = [];

  if (msg.replyTo?.text) {
    parts.push(`[Replying to ${msg.replyTo.senderName || "User"}: ${msg.replyTo.text}]`);
  } else if (prevMsgs.length > 0) {
    const contextLines = prevMsgs
      .map((pm) => {
        const pmName = typeof pm.sender === "object" ? pm.sender?.username || "User" : "User";
        const pmText = pm.message || (pm.fileName ? `[File: ${pm.fileName}]` : "");
        return pmText ? `${pmName}: ${pmText}` : null;
      })
      .filter(Boolean);
    if (contextLines.length > 0) {
      parts.push(`[Context: ${contextLines.join(" | ")}]`);
    }
  }

  const body = msg.message?.trim()
    ? msg.message.trim()
    : msg.fileName
    ? `[Shared file: ${msg.fileName}]`
    : "[Media]";

  parts.push(`[${dateLabel}] ${senderName}: ${body}`);
  return parts.join(" ");
};

/**
 * Builds the metadata object stored alongside each vector in Upstash.
 */
const buildMetadata = (msg) => {
  const senderId = String(
    typeof msg.sender === "object" ? msg.sender?._id || msg.sender?.id : msg.sender
  );
  const senderName =
    typeof msg.sender === "object" ? msg.sender?.username || "User" : "User";
  const displayMessage = msg.message?.trim()
    ? msg.message.trim()
    : msg.fileName
    ? `[Shared file: ${msg.fileName}]`
    : "[Photo attachment]";

  return {
    messageId: String(msg._id),
    chatRoomId: String(msg.chatRoomId),
    senderId,
    senderName,
    message: displayMessage,
    fileName: msg.fileName || null,
    messageType: msg.messageType || "text",
    createdAt: msg.createdAt ? new Date(msg.createdAt).getTime() : Date.now(),
  };
};

/**
 * Upserts a batch of `{ msg, contextText }` items into Upstash Vector.
 * Automatically picks `/upsert-data` (hosted model) or `/upsert` (custom vectors).
 */
const upsertBatchToUpstash = async (items = []) => {
  if (items.length === 0) return 0;
  const { hasHostedModel, isHybrid, dimension } = getVectorCapabilities();

  if (hasHostedModel) {
    const payload = items.map(({ msg, contextText }) => ({
      id: String(msg._id),
      data: contextText.slice(0, 2000),
      metadata: buildMetadata(msg),
    }));

    await vectorRequest(withNamespace("/upsert-data"), {
      method: "POST",
      body: payload,
    });
    return payload.length;
  }

  // Custom index mode: generate dense vectors via Gemini + sparse vectors locally
  const denseVectors = await embedTextsBatch(
    items.map((item) => item.contextText),
    dimension
  );
  if (!denseVectors) return null;

  const payload = items.map(({ msg, contextText }, idx) => {
    const meta = buildMetadata(msg);
    const entry = {
      id: String(msg._id),
      vector: denseVectors[idx],
      metadata: meta,
    };

    if (isHybrid) {
      const sparse = buildSparseVector(`${meta.senderName} ${contextText}`);
      if (sparse.indices.length > 0) {
        entry.sparseVector = sparse;
      }
    }
    return entry;
  });

  await vectorRequest(withNamespace("/upsert"), {
    method: "POST",
    body: payload,
  });
  return payload.length;
};

/**
 * Indexes a single newly sent or newly unlocked Time-Capsule message into Upstash Vector.
 */
export const indexMessageInVector = async (messageId) => {
  if (!isVectorReady() || !messageId) return false;

  const msg = await ChatMessage.findById(messageId)
    .select("chatRoomId sender message fileName messageType createdAt replyTo isDeleted isScheduled")
    .populate("sender", "username")
    .lean();

  if (!msg || msg.isDeleted || msg.isScheduled) return false;

  // Fetch up to 2 preceding messages in the room so short replies keep context
  const prevMsgs = await ChatMessage.find({
    chatRoomId: msg.chatRoomId,
    isDeleted: { $ne: true },
    isScheduled: { $ne: true },
    createdAt: { $lt: msg.createdAt },
  })
    .select("sender message fileName")
    .populate("sender", "username")
    .sort({ createdAt: -1 })
    .limit(2)
    .lean();

  if (!shouldIndexMessage(msg, prevMsgs)) return false;

  const contextText = buildEmbeddingText(msg, prevMsgs.reverse());
  const count = await upsertBatchToUpstash([{ msg, contextText }]);
  return Boolean(count);
};

/**
 * Backfills all past messages of a ChatRoom into Upstash Vector in batches of 40.
 * Marks `ChatRoom.isVectorSynced = true` so each room is only synced once.
 */
export const backfillRoomInVector = async (chatRoomId) => {
  if (!isVectorReady() || !chatRoomId) return { synced: 0, skipped: true };

  const room = await ChatRoom.findById(chatRoomId).select("isVectorSynced").lean();
  if (!room || room.isVectorSynced) {
    return { synced: 0, alreadySynced: true };
  }

  const allMsgs = await ChatMessage.find({
    chatRoomId,
    isDeleted: { $ne: true },
    isScheduled: { $ne: true },
  })
    .select("chatRoomId sender message fileName messageType createdAt replyTo isDeleted isScheduled")
    .populate("sender", "username")
    .sort({ createdAt: 1 })
    .lean();

  const itemsToIndex = [];
  for (let i = 0; i < allMsgs.length; i++) {
    const msg = allMsgs[i];
    const prevMsgs = allMsgs.slice(Math.max(0, i - 2), i);
    if (!shouldIndexMessage(msg, prevMsgs)) continue;
    const contextText = buildEmbeddingText(msg, prevMsgs);
    itemsToIndex.push({ msg, contextText });
  }

  const BATCH_SIZE = 40;
  let totalSynced = 0;

  for (let i = 0; i < itemsToIndex.length; i += BATCH_SIZE) {
    const chunk = itemsToIndex.slice(i, i + BATCH_SIZE);
    const upserted = await upsertBatchToUpstash(chunk);
    if (upserted === null) {
      // Stop without marking synced so it can retry cleanly later
      return { synced: totalSynced, partial: true };
    }
    totalSynced += upserted;
  }

  await ChatRoom.findByIdAndUpdate(chatRoomId, { $set: { isVectorSynced: true } });
  console.log(`🧠 [UPSTASH VECTOR BACKFILL] Synced ${totalSynced} messages for room ${chatRoomId}`);
  return { synced: totalSynced };
};

/**
 * Deletes an unsent/deleted message from Upstash Vector so AI never cites deleted text.
 */
export const deleteMessageFromVector = async (messageId) => {
  if (!isVectorReady() || !messageId) return false;

  try {
    await vectorRequest(withNamespace("/delete"), {
      method: "DELETE",
      body: [String(messageId)],
    });
    return true;
  } catch (err) {
    console.warn("⚠️ Upstash Vector delete error:", err.message);
    return false;
  }
};

/**
 * Removes all vectors sent by an expired 24h Guest account from Upstash Vector.
 */
export const deleteGuestVectors = async (guestUserId) => {
  if (!isVectorReady() || !guestUserId) return false;

  try {
    await vectorRequest(withNamespace("/delete"), {
      method: "DELETE",
      body: {
        filter: `senderId = '${escapeFilterValue(guestUserId)}'`,
      },
    });
    return true;
  } catch (err) {
    console.warn("⚠️ Upstash Vector guest cleanup error:", err.message);
    return false;
  }
};

/**
 * Builds Upstash SQL-like metadata filter string.
 * Security rule: ALWAYS restricts results to `chatRoomIds` belonging to the logged-in user!
 */
const buildUpstashFilter = ({ chatRoomIds, senderId, messageType, startMs, endMs }) => {
  const roomList = chatRoomIds.map((id) => `'${escapeFilterValue(id)}'`).join(", ");
  const clauses = [`chatRoomId IN (${roomList})`];

  if (senderId) {
    clauses.push(`senderId = '${escapeFilterValue(senderId)}'`);
  }
  if (messageType && messageType !== "any") {
    clauses.push(`messageType = '${escapeFilterValue(messageType)}'`);
  }
  if (startMs) {
    clauses.push(`createdAt >= ${Number(startMs)}`);
  }
  if (endMs) {
    clauses.push(`createdAt <= ${Number(endMs)}`);
  }

  return clauses.join(" AND ");
};

/**
 * Hybrid Search in Upstash Vector (Dense Semantic + Sparse BM25 fused via RRF)
 * with strict `chatRoomId` + optional `senderId` / date filters.
 */
export const hybridSearchVector = async ({
  query,
  chatRoomIds = [],
  senderId = null,
  messageType = null,
  startMs = null,
  endMs = null,
  limit = 12,
}) => {
  if (!isVectorReady() || !query || chatRoomIds.length === 0) {
    return [];
  }

  const { hasHostedModel, isHybrid, dimension } = getVectorCapabilities();
  const filter = buildUpstashFilter({ chatRoomIds, senderId, messageType, startMs, endMs });

  let responseData;

  if (hasHostedModel) {
    // Hosted Hybrid/Dense index: Upstash embeds query + runs BM25 sparse + RRF on their servers
    const body = {
      data: query.slice(0, 1000),
      topK: limit,
      includeMetadata: true,
      filter,
      ...(isHybrid ? { fusionAlgorithm: "RRF" } : {}),
    };

    responseData = await vectorRequest(withNamespace("/query-data"), {
      method: "POST",
      body,
    });
  } else {
    // Custom vector index: embed query via Gemini + attach sparse query vector if Hybrid
    const denseVectors = await embedTextsBatch([query], dimension);
    if (!denseVectors) return [];

    const body = {
      vector: denseVectors[0],
      topK: limit,
      includeMetadata: true,
      filter,
    };

    if (isHybrid) {
      const sparse = buildSparseVector(query);
      if (sparse.indices.length > 0) {
        body.sparseVector = sparse;
        body.fusionAlgorithm = "RRF";
      }
    }

    responseData = await vectorRequest(withNamespace("/query"), {
      method: "POST",
      body,
    });
  }

  const matches = responseData?.result || [];
  return matches.map((m) => ({
    score: m.score,
    ...(m.metadata || {}),
  }));
};
