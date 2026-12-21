import crypto from "crypto";
import { GoogleGenerativeAI } from "@google/generative-ai";
import { redis, isRedisReady } from "../config/redis.js";
import { REDIS_KEYS, REDIS_TTLS } from "./redisService.js";
import { isVectorReady } from "../config/upstashVector.js";
import { hybridSearchVector, backfillRoomInVector } from "./vectorService.js";
import ChatRoom from "../models/chatroom.js";
import ChatMessage from "../models/chatmssg.js";
import User from "../models/user.js";

/**
 * Helper to call Gemini API directly for JSON/text generation with multi-tier fallback.
 * Preserves the Multi-Tier Gemini API Pipeline (`queryGeminiOrFallback`).
 */
export const processAiRequest = async ({
  prompt,
  user,
  friends = [],
  activeChatMessages = [],
  activeChatId = null,
  activeRoomId = null,
  timeZone = "Asia/Kolkata",
}) => {
  const cleanPrompt = prompt.trim().toLowerCase();

  // Questions starting with "when/did/was/what/..." shouldn't trigger friend add/remove commands
  const looksLikeQuestion =
    cleanPrompt.endsWith("?") ||
    /^(when|did|was|were|is|are|what|where|who|how|have|has|can|kya|kab|kaun)\b/i.test(
      cleanPrompt
    );

  // 1. Detect Intent: List Friends 👥
  if (
    cleanPrompt.includes("show my friends") ||
    cleanPrompt.includes("friend list") ||
    cleanPrompt.includes("my friends") ||
    cleanPrompt.includes("who are my friends") ||
    cleanPrompt.includes("list friends")
  ) {
    if (!friends || friends.length === 0) {
      return {
        reply:
          "You don't have any friends added yet. You can type **Add user [username]** to send a friend request!",
        action: "LIST_FRIENDS",
        friendsData: [],
      };
    }

    const onlineCount = friends.filter((f) => f.isOnline).length;
    const friendListStr = friends
      .map((f) => `• **${f.username}** (${f.isOnline ? "🟢 Online" : "⚪ Offline"})`)
      .join("\n");

    return {
      reply: `You currently have **${friends.length} friend${friends.length > 1 ? "s" : ""}** (${onlineCount} online):\n\n${friendListStr}`,
      action: "LIST_FRIENDS",
      friendsData: friends, // Passed back so frontend can render interactive cards!
    };
  }

  // 2. Detect Intent: Unfriend / Remove Friend ❌
  if (!looksLikeQuestion) {
    const unfriendKeywords = ["unfriend", "unfollow", "remove friend", "delete friend", "remove "];
    for (const keyword of unfriendKeywords) {
      if (cleanPrompt.includes(keyword)) {
        const parts = cleanPrompt.split(keyword);
        let targetName = parts[1] ? parts[1].trim().replace(/[.?!"']/g, "") : "";
        if (targetName.startsWith("user ")) targetName = targetName.replace("user ", "").trim();
        if (targetName.startsWith("from my friends")) {
          targetName = targetName.replace("from my friends", "").trim();
        }

        if (!targetName) {
          return {
            reply: "Who would you like to unfriend? Please type **Unfriend [username]**.",
            action: "NONE",
          };
        }

        const matchedFriend = friends.find(
          (f) => f.username.toLowerCase() === targetName.toLowerCase()
        );

        if (!matchedFriend) {
          return {
            reply: `I couldn't find **${targetName}** in your friend list. Double-check the username and try again!`,
            action: "NONE",
          };
        }

        return {
          reply: `Removing **${matchedFriend.username}** from your friends list...`,
          action: "REMOVE_FRIEND",
          targetUserId: matchedFriend._id,
          targetUsername: matchedFriend.username,
        };
      }
    }
  }

  // 3. Detect Intent: Add Friend / Follow ➕
  if (!looksLikeQuestion) {
    const addKeywords = ["add friend", "follow ", "add user ", "send friend request to ","add "];
    for (const keyword of addKeywords) {
      if (cleanPrompt.includes(keyword)) {
        const parts = cleanPrompt.split(keyword);
        let targetName = parts[1] ? parts[1].trim().replace(/[.?!"']/g, "") : "";
        if (targetName.startsWith("user ")) targetName = targetName.replace("user ", "").trim();

        if (!targetName) {
          return {
            reply: "Who would you like to add? Please type **Add user [username]**.",
            action: "NONE",
          };
        }

        return {
          reply: `Searching for **${targetName}** to send a friend request...`,
          action: "ADD_FRIEND",
          targetUsername: targetName,
        };
      }
    }
  }

  // 4. Detect Intent: Summarize Active Chat 📝
  if (
    cleanPrompt.includes("summarize") ||
    cleanPrompt.includes("summary of chat") ||
    cleanPrompt.includes("catch up")
  ) {
    if (!activeChatMessages || activeChatMessages.length === 0) {
      return {
        reply: "There are no messages in the currently selected chat to summarize yet!",
        action: "NONE",
      };
    }

    const recentMsgs = activeChatMessages.slice(-15);
    const lastMsg = recentMsgs[recentMsgs.length - 1];
    const chatRoomId = String(lastMsg?.chatRoomId || user?._id || "active");
    const lastMsgId = String(lastMsg?._id || lastMsg?.createdAt || recentMsgs.length);
    const summaryCacheKey = REDIS_KEYS.aiSummary(chatRoomId, lastMsgId, recentMsgs.length);

    // Feature 8: Check Redis for an existing summary of this exact message window (`EX 600` = 10 mins)
    if (isRedisReady()) {
      try {
        const cachedSummary = await redis.get(summaryCacheKey);
        if (cachedSummary) {
          return {
            reply: cachedSummary,
            action: "NONE",
            cached: true,
          };
        }
      } catch (err) {
        console.warn("⚠️ Redis AI summary read error:", err.message);
      }
    }

    const formattedChat = recentMsgs
      .map((m) => {
        const senderName = typeof m.sender === "object" ? m.sender.username : "User";
        return `${senderName}: ${m.message || "[Media attachment]"}`;
      })
      .join("\n");

    const summaryPrompt = `Summarize the following recent conversation concisely in 2-3 bullet points:\n\n${formattedChat}`;

    const aiResponse = await queryGeminiOrFallback({
      prompt: summaryPrompt,
      systemInstruction:
        "You are Arthur AI, a helpful chat summarizer. Summarize concisely with key highlights.",
      fallbackReply: `**Chat Summary (Recent ${recentMsgs.length} messages):**\n• The conversation features active discussion between participants.\n• ${recentMsgs.length} total messages exchanged in this session.`,
    });

    const hasApiKey = Boolean(process.env.GEMINI_API_KEY?.replace(/["'\r\n]/g, "").trim());
    if (
      isRedisReady() &&
      hasApiKey &&
      aiResponse?.reply &&
      !aiResponse.reply.startsWith("⚠️")
    ) {
      try {
        await redis.set(summaryCacheKey, aiResponse.reply, "EX", REDIS_TTLS.AI_SUMMARY);
      } catch (err) {
        console.warn("⚠️ Redis AI summary write error:", err.message);
      }
    }

    return aiResponse;
  }

  // 5. Hybrid RAG Memory Search (for any question about chats, dates, wishes, files, plans)
  if (user?._id) {
    const ragResult = await tryChatMemoryRag({
      prompt,
      cleanPrompt,
      user,
      friends,
      activeChatId,
      activeRoomId,
      timeZone,
    });
    if (ragResult) {
      return ragResult;
    }
  }

  // 6. Default General Q&A / Conversation (Gemini API)
  const systemInstruction = `You are Arthur AI, an intelligent, friendly AI chatbot embedded in Arthur Chat App created by Atulya. Help users answer questions, write code, rephrase text, or converse politely. Keep responses concise, well-formatted, and helpful.`;

  return await queryGeminiOrFallback({
    prompt,
    systemInstruction,
    fallbackReply: getFallbackAnswer(cleanPrompt),
  });
};

/* ============================================================================
 * HYBRID RAG PIPELINE ( Dense+Sparse RRF + MongoDB Fallback + Grounding)
 * ========================================================================== */

const QUERY_STOP_WORDS = new Set([
  "what", "when", "where", "who", "whom", "which", "why", "how", "tell", "show",
  "did", "does", "do", "was", "were", "is", "are", "am", "be", "been", "have",
  "has", "had", "can", "could", "would", "will", "shall", "should", "the", "a",
  "an", "and", "or", "but", "for", "from", "with", "about", "into", "onto",
  "this", "that", "these", "those", "there", "here", "msg", "mssg", "message",
  "messages", "chat", "send", "sent", "kya", "kab", "kaun", "kaise", "hai", "tha",
]);

/**
 * Heuristic structural query planner (topic-agnostic — no hardcoded domain topics).
 * Extracts structural filters only: friend name, sender role, attachment type,
 * time/recency intent, and date window. Topic semantics are handled by Hybrid Vector RAG.
 */
const buildHeuristicPlan = (prompt, cleanPrompt, friends = [], activeChatId = null) => {
  const matchedFriend = friends.find((f) =>
    cleanPrompt.includes(f.username.toLowerCase())
  );

  const mentionsPronounWithActiveChat =
    Boolean(activeChatId) && /\b(he|she|him|her|his|we|our|us)\b/i.test(cleanPrompt);

  let senderRole = "any";
  if (/\b(did i|when i|when was .* i |i send|i sent|i message|i messaged|i msg|i wished|my last|maine)\b/i.test(cleanPrompt)) {
    senderRole = "me";
  } else if (/\b(did he|did she|he wish|she wish|he send|he sent|she send|she sent|what he|what she|his last|her last|usne)\b/i.test(cleanPrompt)) {
    senderRole = "friend";
  }

  let messageType = "any";
  if (/\b(pdf|file|doc|document|zip|attachment)\b/i.test(cleanPrompt)) {
    messageType = "file";
  } else if (/\b(photo|image|pic|picture|screenshot)\b/i.test(cleanPrompt)) {
    messageType = "image";
  }

  const isStatusQuery =
    /\b(seen|read|unread|online|offline|last seen|status|dekha|padha)\b/i.test(cleanPrompt);

  const isLatestQuery =
    isStatusQuery ||
    /\b(last|latest|recent|newest|aakhri)\b/i.test(cleanPrompt) ||
    /\b\d{1,2}:\d{2}\b/.test(cleanPrompt) ||
    /\bat\s+\d{1,2}\s*(am|pm)\b/i.test(cleanPrompt);

  let daysBack = null;
  if (cleanPrompt.includes("today") || cleanPrompt.includes("aaj")) daysBack = 1;
  else if (cleanPrompt.includes("yesterday") || cleanPrompt.includes("kal")) daysBack = 2;
  else if (cleanPrompt.includes("last week") || cleanPrompt.includes("this week")) daysBack = 7;
  else if (cleanPrompt.includes("last month") || cleanPrompt.includes("this month")) daysBack = 31;

  // Structural cues only (works for any topic without hardcoding words like "birthday")
  const needsChatHistory =
    Boolean(matchedFriend) ||
    mentionsPronounWithActiveChat ||
    isLatestQuery ||
    isStatusQuery ||
    messageType !== "any" ||
    Boolean(daysBack) ||
    /\b(chat|message|messages|msg|mssg|remember|told|said|asked|shared)\b/i.test(cleanPrompt);

  // Extract clean non-stopword terms for MongoDB fallback when Vector DB is unavailable
  const rawKeywords = cleanPrompt
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !QUERY_STOP_WORDS.has(w));

  return {
    needsChatHistory,
    isLatestQuery,
    isStatusQuery,
    friendName: matchedFriend?.username || null,
    senderRole: isStatusQuery ? "any" : senderRole,
    searchQuery: prompt,
    keywords: isLatestQuery ? [] : Array.from(new Set(rawKeywords)).slice(0, 8),
    messageType,
    daysBack,
  };
};

/**
 * Step 1: Decides whether the prompt needs chat history and extracts structural filters.
 * - Fast-paths when friend/pronoun/time/file intent is already clear structurally.
 * - Otherwise uses a fast 3.5s Gemini router so ANY random topic question works
 *   without relying on hardcoded topic keywords.
 */
const planChatMemoryQuery = async ({ prompt, cleanPrompt, friends, activeChatId }) => {
  const heuristic = buildHeuristicPlan(prompt, cleanPrompt, friends, activeChatId);
  const apiKey = (process.env.GEMINI_API_KEY || "")
    .split(",")[0]
    ?.replace(/["'\r\n]/g, "")
    .trim();

  if (
    !apiKey ||
    heuristic.isLatestQuery ||
    heuristic.friendName ||
    heuristic.messageType !== "any" ||
    (heuristic.needsChatHistory && activeChatId)
  ) {
    return heuristic;
  }

  const friendNames = friends.map((f) => f.username).join(", ") || "None";
  const plannerPrompt = `You are a query router for a chat app AI assistant.
User's friends list: [${friendNames}]
Has an active chat open right now: ${activeChatId ? "YES" : "NO"}
User prompt: "${prompt}"

Decide if the user is asking about their personal chat history/messages (wishes, birthdays, dates, files, plans, past talks, "he/she/we") OR a general knowledge/coding question unrelated to their chat history.

Return ONLY valid JSON with these exact keys (no markdown):
{
  "needsChatHistory": boolean,
  "isLatestQuery": boolean,
  "friendName": string or null,
  "senderRole": "me" | "friend" | "any",
  "searchQuery": string,
  "keywords": string[],
  "messageType": "file" | "image" | "any",
  "daysBack": number or null
}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash:generateContent?key=${apiKey}`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: `Output strictly valid JSON only.\n\n${plannerPrompt}` }] }],
      }),
      signal: controller.signal,
    });

    const data = await res.json().catch(() => ({}));
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    const raw = text.replace(/```json|```/gi, "").trim();
    const parsed = JSON.parse(raw);

    if (typeof parsed.needsChatHistory === "boolean") {
      return {
        needsChatHistory: parsed.needsChatHistory,
        isLatestQuery: Boolean(parsed.isLatestQuery || heuristic.isLatestQuery),
        friendName: parsed.friendName || heuristic.friendName,
        senderRole: ["me", "friend", "any"].includes(parsed.senderRole)
          ? parsed.senderRole
          : heuristic.senderRole,
        searchQuery: parsed.searchQuery || prompt,
        keywords:
          Array.isArray(parsed.keywords) && parsed.keywords.length > 0
            ? parsed.keywords.slice(0, 8)
            : heuristic.keywords,
        messageType: ["file", "image", "any"].includes(parsed.messageType)
          ? parsed.messageType
          : heuristic.messageType,
        daysBack: Number.isFinite(Number(parsed.daysBack)) ? Number(parsed.daysBack) : null,
      };
    }
  } catch {
    // Fall back silently to heuristic planner on timeout or JSON parse failure
  } finally {
    clearTimeout(timer);
  }

  return heuristic;
};

/**
 * Step 2: MongoDB keyword/structured search fallback (runs alongside Qdrant Hybrid Search).
 * Ensures files, dates, and exact Hinglish keywords are never missed even if Qdrant isn't configured yet.
 */
const searchMongoMessagesFallback = async ({
  chatRoomIds,
  senderIdFilter,
  messageType,
  startMs,
  keywords = [],
  limit = 12,
}) => {
  const filter = {
    chatRoomId: { $in: chatRoomIds },
    isDeleted: { $ne: true },
    isScheduled: { $ne: true },
  };

  if (senderIdFilter) {
    filter.sender = senderIdFilter;
  }
  if (messageType && messageType !== "any") {
    filter.messageType = messageType;
  }
  if (startMs) {
    filter.createdAt = { $gte: new Date(startMs) };
  }

  // Apply keyword regex unless user specifically asked for files/images/date-range without text keywords
  const cleanKeywords = keywords
    .map((k) => String(k).trim())
    .filter((k) => k.length >= 2)
    .slice(0, 8);

  if (cleanKeywords.length > 0 && messageType === "any") {
    const escaped = cleanKeywords.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    const regex = new RegExp(escaped.join("|"), "i");
    filter.$or = [{ message: regex }, { fileName: regex }];
  }

  const docs = await ChatMessage.find(filter)
    .select("chatRoomId sender message fileName messageType createdAt isRead readAt replyTo")
    .populate("sender", "username")
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();

  return docs.map((m) => ({
    messageId: String(m._id),
    chatRoomId: String(m.chatRoomId),
    senderId: String(m.sender?._id || m.sender),
    senderName: m.sender?.username || "User",
    message: m.message?.trim()
      ? m.message.trim()
      : m.fileName
      ? `[Shared file: ${m.fileName}]`
      : "[Photo attachment]",
    fileName: m.fileName || null,
    messageType: m.messageType || "text",
    replyTo: m.replyTo || null,
    isRead: Boolean(m.isRead),
    readAt: m.readAt ? new Date(m.readAt).getTime() : null,
    createdAt: m.createdAt ? new Date(m.createdAt).getTime() : Date.now(),
  }));
};

/**
 * Expands top retrieved anchor hits with surrounding conversation context:
 * - up to 2 messages BEFORE each hit
 * - up to 3 messages AFTER each hit (captures corrections like "5 PM?" -> "Yes" / "Cancelled")
 * - any explicit `replyTo.messageId` target
 */
const expandHitsWithSurroundingContext = async (anchorHits = [], allowedRoomIds = []) => {
  if (!anchorHits.length || !allowedRoomIds.length) return [];

  const allowedSet = new Set(allowedRoomIds.map(String));
  const topAnchors = anchorHits.slice(0, 6);

  const neighborQueries = topAnchors
    .filter((h) => h?.chatRoomId && h?.createdAt && allowedSet.has(String(h.chatRoomId)))
    .flatMap((anchor) => {
      const anchorTime = new Date(Number(anchor.createdAt));
      const baseFilter = {
        chatRoomId: anchor.chatRoomId,
        isDeleted: { $ne: true },
        isScheduled: { $ne: true },
      };

      return [
        // Preceding 2 messages
        ChatMessage.find({ ...baseFilter, createdAt: { $lte: anchorTime } })
          .select("chatRoomId sender message fileName messageType createdAt isRead readAt replyTo")
          .populate("sender", "username")
          .sort({ createdAt: -1 })
          .limit(3)
          .lean(),
        // Following 3 messages (captures confirmations, revisions, cancellations)
        ChatMessage.find({ ...baseFilter, createdAt: { $gt: anchorTime } })
          .select("chatRoomId sender message fileName messageType createdAt isRead readAt replyTo")
          .populate("sender", "username")
          .sort({ createdAt: 1 })
          .limit(3)
          .lean(),
      ];
    });

  // Also fetch any explicitly replied-to messages
  const replyIds = topAnchors
    .map((h) => h?.replyTo?.messageId)
    .filter(Boolean);
  if (replyIds.length > 0) {
    neighborQueries.push(
      ChatMessage.find({
        _id: { $in: replyIds },
        chatRoomId: { $in: allowedRoomIds },
        isDeleted: { $ne: true },
        isScheduled: { $ne: true },
      })
        .select("chatRoomId sender message fileName messageType createdAt isRead readAt replyTo")
        .populate("sender", "username")
        .lean()
    );
  }

  const results = await Promise.all(neighborQueries);
  const flatDocs = results.flat();

  return flatDocs.map((m) => ({
    messageId: String(m._id),
    chatRoomId: String(m.chatRoomId),
    senderId: String(m.sender?._id || m.sender),
    senderName: m.sender?.username || "User",
    message: m.message?.trim()
      ? m.message.trim()
      : m.fileName
      ? `[Shared file: ${m.fileName}]`
      : "[Photo attachment]",
    fileName: m.fileName || null,
    messageType: m.messageType || "text",
    replyTo: m.replyTo || null,
    isRead: Boolean(m.isRead),
    readAt: m.readAt ? new Date(m.readAt).getTime() : null,
    createdAt: m.createdAt ? new Date(m.createdAt).getTime() : Date.now(),
  }));
};

/**
 * Orchestrates Hybrid RAG:
 * 1. Plans filters & intent
 * 2. Scopes strictly to rooms the user belongs to (zero data leaks)
 * 3. Lazy-syncs unindexed rooms into Qdrant
 * 4. Merges Qdrant Hybrid RRF results + MongoDB keyword/structured hits
 * 5. Grounds Gemini with exact timestamps and caches in Redis
 */
const tryChatMemoryRag = async ({
  prompt,
  cleanPrompt,
  user,
  friends,
  activeChatId,
  activeRoomId,
  timeZone = "Asia/Kolkata",
}) => {
  const plan = await planChatMemoryQuery({ prompt, cleanPrompt, friends, activeChatId });
  if (!plan.needsChatHistory) {
    return null;
  }

  const currentUserId = String(user._id);

  // Privacy: Fetch ONLY chat rooms that the logged-in user belongs to
  const userRooms = await ChatRoom.find({ members: currentUserId })
    .select("_id members isVectorSynced")
    .lean();

  if (userRooms.length === 0) {
    return {
      reply: "You don't have any chat conversations yet, so I couldn't find any messages.",
      action: "NONE",
    };
  }

  // Narrow down target room if a friend is named or an active chat is open
  let targetFriend = null;
  if (plan.friendName) {
    const qName = plan.friendName.toLowerCase();
    targetFriend = friends.find(
      (f) => f.username.toLowerCase() === qName || f.username.toLowerCase().includes(qName)
    );
  } else if (activeChatId) {
    targetFriend = friends.find((f) => String(f._id) === String(activeChatId)) || {
      _id: activeChatId,
    };
  }

  let targetRooms = userRooms;
  if (targetFriend?._id) {
    const friendRoom = userRooms.find((r) =>
      r.members.some((m) => String(m) === String(targetFriend._id))
    );
    if (friendRoom) {
      targetRooms = [friendRoom];
    }
  } else if (activeRoomId) {
    const active = userRooms.find((r) => String(r._id) === String(activeRoomId));
    if (active) targetRooms = [active];
  }

  const chatRoomIds = targetRooms.map((r) => String(r._id));

  // Resolve senderId filter ("did I wish him" vs "did he wish me")
  let senderIdFilter = null;
  if (plan.senderRole === "me") {
    senderIdFilter = currentUserId;
  } else if (plan.senderRole === "friend" && targetFriend?._id) {
    senderIdFilter = String(targetFriend._id);
  }

  const startMs = plan.daysBack ? Date.now() - plan.daysBack * 24 * 60 * 60 * 1000 : null;

  // Check Redis Hybrid RAG cache (keyed by prompt + latest message ID in target rooms)
  const latestMsg = await ChatMessage.findOne({
    chatRoomId: { $in: chatRoomIds },
    isDeleted: { $ne: true },
    isScheduled: { $ne: true },
  })
    .sort({ createdAt: -1 })
    .select("_id")
    .lean();

  const safeTimeZone = (() => {
    try {
      Intl.DateTimeFormat(undefined, { timeZone });
      return timeZone;
    } catch {
      return "Asia/Kolkata";
    }
  })();

  const cacheSignature = crypto
    .createHash("sha256")
    .update(`${chatRoomIds.join(",")}|${latestMsg?._id || "empty"}|${safeTimeZone}|${cleanPrompt}`)
    .digest("hex")
    .slice(0, 16);
  const ragCacheKey = REDIS_KEYS.aiMemory(currentUserId, cacheSignature);

  // Skip Redis cache for live read-receipt / online-status queries so status is always fresh
  if (isRedisReady() && !plan.isStatusQuery) {
    try {
      const cached = await redis.get(ragCacheKey);
      if (cached) {
        if (cached.startsWith("{")) {
          const parsedCache = JSON.parse(cached);
          return {
            reply: parsedCache.reply,
            supportingMessages: parsedCache.supportingMessages || [],
            action: "NONE",
            cached: true,
          };
        }
        return { reply: cached, action: "NONE", cached: true };
      }
    } catch (err) {
      console.warn("⚠️ Redis AI RAG read error:", err.message);
    }
  }

  // Lazy auto-sync: Kick off backfill for unsynced rooms, but never block AI response > 2.5s
  if (isVectorReady() && !plan.isLatestQuery) {
    const unsyncedRooms = targetRooms.filter((r) => !r.isVectorSynced).slice(0, 2);
    if (unsyncedRooms.length > 0) {
      await Promise.race([
        Promise.all(
          unsyncedRooms.map((r) =>
            backfillRoomInVector(r._id).catch((err) =>
              console.warn("⚠️ Lazy room backfill error:", err.message)
            )
          )
        ),
        new Promise((resolve) => setTimeout(resolve, 2500)),
      ]);
    }
  }

  // Standard Hybrid RAG retrieval:
  // 1) Chronological / time / attachment queries -> MongoDB indexed query
  // 2) Any semantic / random topic question -> Upstash Vector Hybrid (Dense + BM25 + RRF) primary,
  //    with MongoDB keyword search only as a fallback when Vector DB isn't ready or returns < 3 hits
  const vectorActive = isVectorReady() && !plan.isLatestQuery;
  const vectorHits = vectorActive
    ? await hybridSearchVector({
        query: plan.searchQuery || prompt,
        chatRoomIds,
        senderId: senderIdFilter,
        messageType: plan.messageType,
        startMs,
        limit: 15,
      }).catch((err) => {
        console.warn("⚠️ Upstash Vector search fallback:", err.message);
        return [];
      })
    : [];

  const needsMongoFallback =
    !vectorActive || plan.messageType !== "any" || vectorHits.length < 3;

  const mongoHits = needsMongoFallback
    ? await searchMongoMessagesFallback({
        chatRoomIds,
        senderIdFilter,
        messageType: plan.messageType,
        startMs,
        keywords: plan.isLatestQuery ? [] : plan.keywords,
        limit: plan.isLatestQuery ? 25 : 14,
      })
    : [];

  // Merge (preserving Vector RRF rank priority first)
  const anchorMap = new Map();
  for (const hit of [...vectorHits, ...mongoHits]) {
    if (hit?.messageId && !anchorMap.has(hit.messageId)) {
      anchorMap.set(hit.messageId, hit);
    }
  }

  const rankedAnchors = Array.from(anchorMap.values()).slice(0, plan.isLatestQuery ? 25 : 12);

  // Expand non-chronological RAG hits with ±2/3 surrounding messages & reply targets
  // so revisions ("5 PM?" -> "Yes" / "Cancelled") are ALWAYS included!
  const contextNeighbors =
    !plan.isLatestQuery && rankedAnchors.length > 0
      ? await expandHitsWithSurroundingContext(rankedAnchors, chatRoomIds).catch(() => [])
      : [];

  const mergedMap = new Map();
  // Prefer MongoDB-enriched neighbor objects (include replyTo, isRead, readAt) over bare vector payload
  for (const hit of [...rankedAnchors, ...contextNeighbors]) {
    if (hit?.messageId) {
      const existing = mergedMap.get(hit.messageId);
      mergedMap.set(hit.messageId, existing ? { ...existing, ...hit } : hit);
    }
  }

  let evidence = Array.from(mergedMap.values())
    .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0))
    .slice(plan.isLatestQuery ? -25 : -28);

  // If targeted search found nothing, include latest 10 messages of the room as extra context
  if (evidence.length === 0 && targetRooms.length === 1) {
    const recentFallback = await searchMongoMessagesFallback({
      chatRoomIds,
      senderIdFilter: null,
      messageType: "any",
      startMs: null,
      keywords: [],
      limit: 10,
    });
    evidence = recentFallback.sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0));
  }

  if (evidence.length === 0) {
    return {
      reply:
        "I searched your chat history and couldn't find any messages matching that yet.",
      action: "NONE",
    };
  }

  // Fetch live friend presence if user is asking about seen / online / last seen status
  let friendStatusLine = "";
  if (plan.isStatusQuery && targetFriend?._id) {
    const liveFriend = await User.findById(targetFriend._id)
      .select("username isOnline lastSeen")
      .lean()
      .catch(() => null);
    if (liveFriend) {
      const lastSeenStr = liveFriend.lastSeen
        ? new Date(liveFriend.lastSeen).toLocaleString("en-IN", {
            timeZone: safeTimeZone,
            day: "numeric",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })
        : "Unknown";
      friendStatusLine = `\nLive account status of ${liveFriend.username}: ${
        liveFriend.isOnline ? "Currently Online" : `Offline (last seen: ${lastSeenStr})`
      }`;
    }
  }

  // Format retrieved messages with clear sender labels, exact local dates, and live read receipts
  const formattedEvidence = evidence
    .map((m) => {
      const isMe = String(m.senderId) === currentUserId;
      const who = isMe ? `You (${user.username})` : m.senderName || "Friend";
      const when = m.createdAt
        ? new Date(Number(m.createdAt)).toLocaleString("en-IN", {
            timeZone: safeTimeZone,
            day: "numeric",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
          })
        : "Unknown date";
      let statusTag = "";
      if (typeof m.isRead === "boolean") {
        if (m.isRead) {
          const readTime = m.readAt
            ? ` at ${new Date(Number(m.readAt)).toLocaleString("en-IN", {
                timeZone: safeTimeZone,
                day: "numeric",
                month: "short",
                hour: "2-digit",
                minute: "2-digit",
              })}`
            : "";
          statusTag = ` [Status: Seen${readTime}]`;
        } else {
          statusTag = ` [Status: Not seen yet]`;
        }
      }
      const replyContext = m.replyTo?.text
        ? ` (replying to ${m.replyTo.senderName || "message"}: "${m.replyTo.text.slice(0, 80)}")`
        : "";
      return `[${when}] ${who}${replyContext}: ${m.message}${statusTag}`;
    })
    .join("\n");

  const todayStr = new Date().toLocaleDateString("en-IN", {
    timeZone: safeTimeZone,
    day: "numeric",
    month: "short",
    year: "numeric",
  });

  const groundedPrompt = `Today's date: ${todayStr}
Logged-in user: ${user.username}${friendStatusLine}
User's question: "${prompt}"

Retrieved chat messages (chronological):
${formattedEvidence}

Instructions:
- Answer the user's question strictly using ONLY the retrieved chat messages and status above.
- Pay careful attention to chronological order, replies, corrections ("instead", "make it", "?"), confirmations ("Yes", "Okay", "Done"), and cancellations ("No", "Cancelled"). Always report the FINAL agreed decision first, and briefly mention if an earlier proposal was changed or cancelled.
- Include exact dates/times when answering "when" or "did he/she/I" questions.
- If the user asks whether a message was seen/read, check the [Status: Seen ...] or [Status: Not seen yet] tag on the messages sent by "You (${user.username})".
- Clearly distinguish between what "You (${user.username})" sent vs what the friend sent.
- If the retrieved messages do NOT contain the answer, clearly say you couldn't find a record of it in the chat. Never guess or invent dates.`;

  // Build clickable supporting evidence chips (prioritize top anchors/final messages, max 4)
  const evidenceSourceList = (rankedAnchors.length > 0 ? rankedAnchors.slice(0, 4) : evidence.slice(-4))
    .map((m) => evidence.find((e) => e.messageId === m.messageId) || m)
    .sort((a, b) => Number(a.createdAt || 0) - Number(b.createdAt || 0))
    .map((m) => {
      const room = userRooms.find((r) => String(r._id) === String(m.chatRoomId));
      const peerId = room?.members?.find((id) => String(id) !== currentUserId);
      return {
        messageId: m.messageId,
        chatRoomId: m.chatRoomId,
        peerId: peerId ? String(peerId) : null,
        senderName: String(m.senderId) === currentUserId ? "You" : m.senderName || "Friend",
        message: (m.message || "").slice(0, 90),
        createdAt: m.createdAt,
      };
    });

  const aiResponse = await queryGeminiOrFallback({
    prompt: groundedPrompt,
    systemInstruction:
      "You are Arthur AI, a truthful chat-memory assistant. Answer concisely and strictly from retrieved messages.",
    fallbackReply: `Here are the closest matching messages I found:\n\n${evidence
      .slice(-5)
      .map((m) => `• **${m.senderName}**: ${m.message}`)
      .join("\n")}`,
  });

  // If Gemini hit free-tier 429 quota, still show the retrieved timestamped chat matches instead of failing empty
  if (aiResponse?.reply?.startsWith("⚠️") && evidence.length > 0) {
    const previewLines = evidence
      .slice(-6)
      .map((m) => {
        const isMe = String(m.senderId) === currentUserId;
        const who = isMe ? `You (${user.username})` : m.senderName || "Friend";
        const when = m.createdAt
          ? new Date(Number(m.createdAt)).toLocaleString("en-IN", {
              timeZone: safeTimeZone,
              day: "numeric",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            })
          : "";
        return `• **[${when}] ${who}:** ${m.message}`;
      })
      .join("\n");

    return {
      reply: `⚠️ **Gemini quota is temporarily busy**, but here are the matching messages from your chat:\n\n${previewLines}`,
      supportingMessages: evidenceSourceList,
      action: "NONE",
    };
  }

  const hasApiKey = Boolean(process.env.GEMINI_API_KEY?.replace(/["'\r\n]/g, "").trim());
  if (
    isRedisReady() &&
    !plan.isStatusQuery &&
    hasApiKey &&
    aiResponse?.reply &&
    !aiResponse.reply.startsWith("⚠️")
  ) {
    try {
      await redis.set(
        ragCacheKey,
        JSON.stringify({
          reply: aiResponse.reply,
          supportingMessages: evidenceSourceList,
        }),
        "EX",
        REDIS_TTLS.AI_MEMORY
      );
    } catch (err) {
      console.warn("⚠️ Redis AI RAG write error:", err.message);
    }
  }

  return {
    ...aiResponse,
    supportingMessages: evidenceSourceList,
  };
};

/**
 * Helper to call Gemini API or return fallback reply if API key is not configured
 * The Multi-Tier Gemini API Pipeline (queryGeminiOrFallback)
 */
const queryGeminiOrFallback = async ({ prompt, systemInstruction, fallbackReply }) => {
  // Support comma-separated GEMINI_API_KEY or optional GEMINI_API_KEY_BACKUP for quota rotation
  const rawKeys = [
    ...(process.env.GEMINI_API_KEY || "").split(","),
    ...(process.env.GEMINI_API_KEY_BACKUP || "").split(","),
  ]
    .map((k) => k.replace(/["'\r\n]/g, "").trim())
    .filter(Boolean);

  if (rawKeys.length > 0) {
    const fullPrompt = systemInstruction
      ? `${systemInstruction}\n\nUser Question: ${prompt}`
      : prompt;

    // Each model has a separate free-tier quota bucket, so rotate across models on 429
    const modelsToTry = [
      "gemini-3.5-flash",
      "gemini-3.5-flash-lite",
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
    ];
    let lastError = null;
    const rateLimitedModels = new Set();

    for (const apiKey of rawKeys) {
      rateLimitedModels.clear();

      // TIER 1: Official Google Generative AI SDK (8s timeout guard per model)
      for (const modelName of modelsToTry) {
        try {
          const genAI = new GoogleGenerativeAI(apiKey);
          const model = genAI.getGenerativeModel({ model: modelName });

          const result = await Promise.race([
            model.generateContent(fullPrompt),
            new Promise((_, reject) =>
              setTimeout(() => reject(new Error(`Gemini SDK (${modelName}) timeout`)), 8000)
            ),
          ]);
          const text = result.response.text();

          if (text) {
            return {
              reply: text,
              action: "NONE",
            };
          }
        } catch (error) {
          console.error(`Gemini SDK (${modelName}) Error:`, error.message);
          lastError = error;
          if (
            error?.status === 429 ||
            error?.message?.includes("429") ||
            error?.message?.includes("quota")
          ) {
            // Only skip Tier 2 for THIS model; keep trying the NEXT model's separate quota
            rateLimitedModels.add(modelName);
          }
        }
      }

      // TIER 2: Direct Raw HTTPS REST API Fallback (skip models already 429'd on this key)
      for (const modelName of modelsToTry) {
        if (rateLimitedModels.has(modelName)) continue;

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);
        try {
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
          const res = await fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [{ parts: [{ text: fullPrompt }] }],
            }),
            signal: controller.signal,
          });

          const data = await res.json();
          if (res.ok && data.candidates?.[0]?.content?.parts?.[0]?.text) {
            return {
              reply: data.candidates[0].content.parts[0].text,
              action: "NONE",
            };
          }
          if (res.status === 429) {
            lastError = { status: 429, message: data?.error?.message || "429 quota exceeded" };
          }
        } catch (e) {
          console.error(`Gemini REST (${modelName}) Error:`, e.message);
        } finally {
          clearTimeout(timer);
        }
      }
    }

    // Handle Quota Exhaustion (HTTP 429) gracefully
    if (
      lastError?.status === 429 ||
      lastError?.message?.includes("429") ||
      lastError?.message?.includes("quota")
    ) {
      return {
        reply: `⚠️ **Rate Limit Exceeded**: Google's free tier rate limit for Gemini Flash was reached. Please retry in a few minutes!`,
        action: "NONE",
      };
    }

    return {
      reply: `⚠️ **Gemini API Error**: ${lastError?.message || "Unable to reach Gemini API"}\n\nPlease check your key status at **[Google AI Studio](https://aistudio.google.com/app/apikey)**.`,
      action: "NONE",
    };
  }

  // TIER 3: Local Rule-Based Fallback (If no API key provided)
  return {
    reply: fallbackReply || getFallbackAnswer(prompt),
    action: "NONE",
  };
};

/**
 * Fallback answers when GEMINI_API_KEY is not set in .env
 */
const getFallbackAnswer = (cleanPrompt) => {
  if (cleanPrompt.includes("hello") || cleanPrompt.includes("hi") || cleanPrompt.includes("hey")) {
    return "Hello! 👋 I'm **Arthur AI**, your intelligent floating assistant! You can ask me questions, ask me to show your friends, unfriend someone, or summarize your active chat!";
  }
  if (cleanPrompt.includes("who are you") || cleanPrompt.includes("what can you do")) {
    return (
      "I am **Arthur AI 🤖**! Here is what I can do for you:\n\n" +
      "1. 👥 **Show my friends** - View your friend list & online status.\n" +
      "2. ❌ **Unfriend [username]** - Remove a friend automatically.\n" +
      "3. ➕ **Add user [username]** - Send a friend request.\n" +
      "4. 📝 **Summarize chat** - Summarize active chat history.\n" +
      "5. 🧠 **Chat Memory Search** - Ask about past wishes, dates, files, or conversations!\n\n" +
      "*(Tip: Set `GEMINI_API_KEY` in `server/.env` for unlimited Gemini AI responses!)*"
    );
  }
  if (cleanPrompt.includes("help") || cleanPrompt.includes("app")) {
    return "**Arthur Chat Features:**\n• Real-Time Messaging & Read Receipts\n• Passwordless Email OTP Login\n• Image & File Sharing\n• Unsend & Pin Messages\n• Admin Command Center (/admin)\n• Floating AI Assistant (Arthur AI)";
  }
  return `I received your message: "${cleanPrompt}". You can command me to **show my friends**, **unfriend [name]**, **add user [name]**, or **summarize chat**! Add your \`GEMINI_API_KEY\` in \`server/.env\` for full AI answers! 🚀`;
};
