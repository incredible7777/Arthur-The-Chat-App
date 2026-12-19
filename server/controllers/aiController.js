import { processAiRequest } from "../services/aiService.js";
import User from "../models/user.js";

/**
 * Controller to handle AI Chatbot prompts and execute actions
 */
export const handleAiChat = async (req, res) => {
  try {
    const { prompt, friends, activeChatMessages, activeChatId, activeRoomId, timeZone } = req.body;
    const userId = req.user?.userId || req.user?.id;

    if (!prompt) {
      return res.status(400).json({ message: "Prompt is required" });
    }
    // Fetch user and populate their friends (exclude unnecessary large fields)
    let currentUser = null;
    if (userId && userId !== "guest_user") {
      try {
        currentUser = await User.findById(userId)
          .select("username avatar isBanned friends")
          .populate("friends", "username avatar isOnline");
      } catch (e) {
        console.warn("User lookup warning:", e.message);
      }
    }
    if (currentUser?.isBanned) {
      return res.status(403).json({
        banned: true,
        message: "Your account has been banned by an administrator.",
      });
    }
    // Pass data into the AI Service
    const result = await processAiRequest({
      prompt,
      user: currentUser,
      friends: friends || currentUser?.friends || [],
      activeChatMessages: activeChatMessages || [],
      activeChatId: activeChatId || null,
      activeRoomId: activeRoomId || null,
      timeZone: timeZone || "Asia/Kolkata",
    });

    // 1. Handle automated backend action: REMOVE_FRIEND
    if (result.action === "REMOVE_FRIEND" && result.targetUserId) {
      // Remove target from current user's friends list
      await User.findByIdAndUpdate(userId, { $pull: { friends: result.targetUserId } });
      // Remove current user from target's friends list
      await User.findByIdAndUpdate(result.targetUserId, { $pull: { friends: userId } });

      const emitToUser = req.app.get("emitToUser");
      if (emitToUser) {
        await emitToUser(result.targetUserId, "friendRemoved", { userId: String(userId) });
        await emitToUser(userId, "friendRemoved", { userId: String(result.targetUserId) });
      }

      result.reply = `✅ Successfully removed **${result.targetUsername}** from your friends list!`;
      // Return updated array so frontend can update state without a page reload
      result.updatedFriends = (friends || []).filter(
        (f) => String(f._id) !== String(result.targetUserId)
      );
    }

    // 2. Handle automated backend action: ADD_FRIEND
    if (result.action === "ADD_FRIEND" && result.targetUsername) {
      const targetUser = await User.findOne({
        username: new RegExp(`^${result.targetUsername}$`, "i"),
      });

      if (!targetUser) {
        result.reply = `❌ User **${result.targetUsername}** was not found. Please check the exact username.`;
        result.action = "NONE";
      } else if (String(targetUser._id) === String(userId)) {
        result.reply = `⚠️ You cannot send a friend request to yourself!`;
        result.action = "NONE";
      } else {
        // Check if already friends
        const isAlreadyFriend = currentUser.friends.some(
          (f) => String(f._id) === String(targetUser._id)
        );

        if (isAlreadyFriend) {
          result.reply = `🤝 **${targetUser.username}** is already in your friends list!`;
          result.action = "NONE";
        } else {
          // Add to pending friend request of target user
          const existingReq = targetUser.friendRequests.find(
            (r) => String(r.sender) === String(userId) && r.status === "pending"
          );

          if (!existingReq) {
            targetUser.friendRequests.push({ sender: userId, status: "pending" });
            await targetUser.save();

            const emitToUser = req.app.get("emitToUser");
            if (emitToUser && currentUser) {
              const createdReq = targetUser.friendRequests[targetUser.friendRequests.length - 1];
              await emitToUser(targetUser._id, "friendRequestReceived", {
                _id: createdReq?._id || userId,
                sender: {
                  _id: currentUser._id,
                  username: currentUser.username,
                  avatar: currentUser.avatar,
                  email: currentUser.email,
                },
                status: "pending",
                createdAt: createdReq?.createdAt || new Date().toISOString(),
              });
            }
          }

          result.reply = `📩 Friend request sent to **${targetUser.username}**! They will see it in their Requests tab.`;
        }
      }
    }

    return res.status(200).json(result);
  } catch (error) {
    console.error("AI Controller Error:", error);
    return res.status(500).json({
      reply: "Sorry, I encountered an internal error processing your request.",
      error: error.message,
    });
  }
};
