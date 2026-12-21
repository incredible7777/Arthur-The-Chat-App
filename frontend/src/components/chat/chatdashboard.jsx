import React, { useState, useEffect, useCallback } from "react";
import Sidebar from "./sidebar";
import ChatArea from "./chatarea";
import AddFriendModal from "./addfriendmodal";
import ReportModal from "./ReportModal";
import ProfileModal from "./ProfileModal";
import AiChatWidget from "./AiChatWidget";
import { useAuth } from "../../contexts/authcontext";
import { getSocket } from "../../services/socketservice";
import API from "../../services/api";
import { acceptFriendRequestApi, rejectFriendRequestApi, removeFriendApi } from "../../services/authservice";

const ChatDashboard = () => {
  const { user, setUser, logout } = useAuth();
  const [friends, setFriends] = useState([]);
  const [friendRequests, setFriendRequests] = useState([]);
  const [activeChat, setActiveChat] = useState(null);
  const [activeRoom, setActiveRoom] = useState(null);
  const [messages, setMessages] = useState([]);
  const [hasMoreMessages, setHasMoreMessages] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [targetScrollMsgId, setTargetScrollMsgId] = useState(null);
  const [showAddFriend, setShowAddFriend] = useState(false);
  const [reportModalUser, setReportModalUser] = useState(null);
  const [profileModalData, setProfileModalData] = useState(null); // { targetUser, isSelf }
  const [isTyping, setIsTyping] = useState(false);
  const [typingUsers, setTypingUsers] = useState({});
  const [unreadCounts, setUnreadCounts] = useState({});
  const [scheduledMessages, setScheduledMessages] = useState([]);
  const [isAiOpen, setIsAiOpen] = useState(false);

  // Fetch initial profile, friends, & unread message counts
  const fetchData = useCallback(async () => {
    try {
      const res = await API.get("/user/me");
      setFriends(res.data.friends || []);
      setFriendRequests(res.data.friendRequests?.filter((r) => r.status === "pending") || []);

      const unreadRes = await API.get("/message/unread-counts");
      setUnreadCounts(unreadRes.data || {});
    } catch (err) {
      console.error("Failed to load user data", err);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  // Listen to Socket.IO real-time events
  useEffect(() => {
    const socket = getSocket();
    if (!socket) return;

    // Real-time incoming direct message listener
    socket.on("getMessage", (data) => {
      const senderId = String(
        typeof data.sender === "object" ? data.sender._id || data.sender.id : data.sender
      );

      if (senderId) {
        setTypingUsers((prev) => ({ ...prev, [senderId]: false }));
      }

      if (activeRoom && String(data.chatRoomId) === String(activeRoom._id)) {
        setMessages((prev) => {
          if (data._id && prev.some((m) => m._id === data._id)) return prev;
          return [...prev, { ...data, isRead: true }];
        });
        setIsTyping(false); // Reset typing indicator when message arrives
        
        // Auto-mark incoming message as read since chat is currently active
        API.post("/message/read", { chatRoomId: activeRoom._id });
        if (activeChat) {
          socket.emit("markAsRead", { chatRoomId: activeRoom._id, senderId: activeChat._id });
        }
      } else if (senderId && senderId !== String(user?._id || user?.id)) {
        // Increment unread count for friend if chat room is not currently active
        setUnreadCounts((prev) => {
          const current = prev[senderId] || 0;
          return { ...prev, [senderId]: current + 1 };
        });
      }
    });

    // Real-time read receipt listener 👁️
    socket.on("messagesSeen", ({ chatRoomId }) => {
      if (activeRoom && chatRoomId === activeRoom._id) {
        setMessages((prev) =>
          prev.map((m) => ({ ...m, isRead: true }))
        );
      }
    });

    // Real-time message unsend listener 🗑️
    socket.on("messageDeleted", ({ chatRoomId, messageId }) => {
      if (activeRoom && chatRoomId === activeRoom._id) {
        setMessages((prev) =>
          prev.map((m) => (m._id === messageId ? { ...m, isDeleted: true, message: "This message was unsent", image: null, fileUrl: null } : m))
        );
      }
    });

    // Real-time message pin listener 📌
    socket.on("messagePinned", ({ chatRoomId, messageId, isPinned }) => {
      if (activeRoom && chatRoomId === activeRoom._id) {
        setMessages((prev) =>
          prev.map((m) => (m._id === messageId ? { ...m, isPinned } : m))
        );
      }
    });

    // Real-time message reaction listener 🎭
    socket.on("messageReacted", ({ chatRoomId, messageId, reactions }) => {
      if (activeRoom && chatRoomId === activeRoom._id) {
        setMessages((prev) =>
          prev.map((m) => (m._id === messageId ? { ...m, reactions } : m))
        );
      }
    });

    // Real-time typing indicators ✍️
    socket.on("userTyping", ({ chatRoomId, senderId }) => {
      if (senderId) {
        setTypingUsers((prev) => ({ ...prev, [senderId]: true }));
      }
      if (activeRoom && chatRoomId === activeRoom._id) {
        setIsTyping(true);
      }
    });

    socket.on("userStopTyping", ({ chatRoomId, senderId }) => {
      if (senderId) {
        setTypingUsers((prev) => ({ ...prev, [senderId]: false }));
      }
      if (activeRoom && chatRoomId === activeRoom._id) {
        setIsTyping(false);
      }
    });

    // Real-time friend online status listener 🟢
    socket.on("friendOnline", ({ userId }) => {
      setFriends((prev) =>
        prev.map((f) => (f._id === userId ? { ...f, isOnline: true } : f))
      );
      if (activeChat && activeChat._id === userId) {
        setActiveChat((prev) => ({ ...prev, isOnline: true }));
      }
    });

    // Real-time friend offline status listener 🔴
    socket.on("friendOffline", ({ userId }) => {
      setFriends((prev) =>
        prev.map((f) => (f._id === userId ? { ...f, isOnline: false } : f))
      );
      if (activeChat && activeChat._id === userId) {
        setActiveChat((prev) => ({ ...prev, isOnline: false }));
      }
    });

    // Real-time Time-Capsule unlocked & delivered to sender ⏳
    socket.on("scheduledMessageDelivered", (deliveredMsg) => {
      setScheduledMessages((prev) => prev.filter((m) => m._id !== deliveredMsg._id));
      if (activeRoom && String(deliveredMsg.chatRoomId) === String(activeRoom._id)) {
        setMessages((prev) => {
          if (deliveredMsg._id && prev.some((m) => m._id === deliveredMsg._id)) return prev;
          return [...prev, deliveredMsg];
        });
      }
    });

    // Temporary 24h Guest expiration notice 🧹
    socket.on("guestExpired", ({ message }) => {
      alert(message || "Your 24-hour temporary Guest session has expired.");
      logout();
    });

    // Real-time Admin Ban kick 🚫
    socket.on("accountBanned", ({ message }) => {
      const banMsg = message || "Your account has been banned by an administrator.";
      sessionStorage.setItem("banNotice", banMsg);
      logout();
    });

    // Real-time Friend Request received 🔔
    socket.on("friendRequestReceived", (newRequest) => {
      const incomingSenderId = String(newRequest?.sender?._id || "");
      if (!incomingSenderId) return;
      setFriendRequests((prev) => {
        if (prev.some((r) => String(r.sender?._id) === incomingSenderId)) return prev;
        return [newRequest, ...prev];
      });
    });

    // Real-time Friend Request accepted (updates both sender & acceptor) 🤝
    socket.on("friendRequestAccepted", ({ friend, acceptedSenderId }) => {
      if (!friend?._id) return;
      const friendIdStr = String(friend._id);
      setFriends((prev) => {
        if (prev.some((f) => String(f._id) === friendIdStr)) return prev;
        return [...prev, friend];
      });
      const reqSenderId = String(acceptedSenderId || friendIdStr);
      setFriendRequests((prev) =>
        prev.filter((r) => String(r.sender?._id) !== reqSenderId)
      );
    });

    // Real-time Friend Request rejected (syncs across user's open tabs)
    socket.on("friendRequestRejected", ({ senderId }) => {
      if (!senderId) return;
      const senderStr = String(senderId);
      setFriendRequests((prev) =>
        prev.filter((r) => String(r.sender?._id) !== senderStr)
      );
    });

    // Real-time Unfriend / Friendship removed
    socket.on("friendRemoved", ({ userId: removedUserId }) => {
      if (!removedUserId) return;
      const removedStr = String(removedUserId);
      setFriends((prev) => prev.filter((f) => String(f._id) !== removedStr));
      if (activeChat && String(activeChat._id) === removedStr) {
        setActiveChat(null);
        setActiveRoom(null);
      }
    });

    return () => {
      socket.off("getMessage");
      socket.off("messagesSeen");
      socket.off("messageDeleted");
      socket.off("messagePinned");
      socket.off("messageReacted");
      socket.off("userTyping");
      socket.off("userStopTyping");
      socket.off("friendOnline");
      socket.off("friendOffline");
      socket.off("scheduledMessageDelivered");
      socket.off("guestExpired");
      socket.off("accountBanned");
      socket.off("friendRequestReceived");
      socket.off("friendRequestAccepted");
      socket.off("friendRequestRejected");
      socket.off("friendRemoved");
    };
  }, [activeRoom, activeChat, logout, user?._id, user?.id]);

  // Select a friend to chat with & mark messages as read
  const handleSelectChat = async (friend) => {
    setActiveChat(friend);
    setIsTyping(false);
    
    // Clear unread count for selected friend in local state
    const friendIdStr = String(friend._id || friend.id);
    setUnreadCounts((prev) => ({ ...prev, [friend._id]: 0, [friendIdStr]: 0 }));

    try {
      // Get or create 1-on-1 chat room
      const roomRes = await API.post("/message/room", { receiverId: friend._id });
      setActiveRoom(roomRes.data);

      // Fetch paginated latest 50 messages & pending Time-Capsules for this room
      const [msgsRes, schedRes] = await Promise.all([
        API.get(`/message/${roomRes.data._id}?limit=50`),
        API.get(`/message/scheduled/${roomRes.data._id}`).catch(() => ({ data: [] })),
      ]);
      const loadedMsgs = Array.isArray(msgsRes.data)
        ? msgsRes.data
        : msgsRes.data?.messages || [];
      const hasMore = Boolean(!Array.isArray(msgsRes.data) && msgsRes.data?.hasMore);
      setMessages(loadedMsgs);
      setHasMoreMessages(hasMore);
      setScheduledMessages(schedRes.data || []);

      // Mark unread messages in this room as read
      await API.post("/message/read", { chatRoomId: roomRes.data._id });

      // Notify friend's socket in real-time & join socket room 👁️
      const socket = getSocket();
      if (socket) {
        socket.emit("joinRoom", { chatRoomId: roomRes.data._id });
        socket.emit("markAsRead", {
          chatRoomId: roomRes.data._id,
          senderId: friend._id,
        });
      }

      return { room: roomRes.data, messages: loadedMsgs, hasMore };
    } catch (err) {
      console.error("Error creating/fetching chat room:", err);
      return null;
    }
  };

  // Load older paginated messages before the oldest currently loaded message
  const handleLoadOlderMessages = async () => {
    if (!activeRoom?._id || loadingOlder || !hasMoreMessages || messages.length === 0) return;

    const oldestMsg = messages[0];
    const beforeCursor = oldestMsg?.createdAt;
    if (!beforeCursor) return;

    try {
      setLoadingOlder(true);
      const res = await API.get(
        `/message/${activeRoom._id}?before=${encodeURIComponent(beforeCursor)}&limit=50`
      );
      const olderMsgs = Array.isArray(res.data) ? res.data : res.data?.messages || [];
      setMessages((prev) => {
        const seen = new Set(prev.map((m) => String(m._id)));
        const uniqueOlder = olderMsgs.filter((m) => !seen.has(String(m._id)));
        return [...uniqueOlder, ...prev];
      });
      setHasMoreMessages(Boolean(!Array.isArray(res.data) && res.data?.hasMore));
    } catch (err) {
      console.error("Failed to load older messages:", err);
    } finally {
      setLoadingOlder(false);
    }
  };

  // Jump directly to a supporting message cited by Arthur AI (loads room/older pages if needed)
  const handleJumpToMessage = async (source) => {
    if (!source?.messageId) return;
    const msgIdStr = String(source.messageId);

    let currentRoomId = activeRoom?._id ? String(activeRoom._id) : null;
    let currentList = messages;
    let hasMoreCursor = hasMoreMessages;

    // Switch to the target friend's chat if user clicked evidence from another room
    if (source.chatRoomId && currentRoomId !== String(source.chatRoomId)) {
      const targetFriend = friends.find(
        (f) => String(f._id) === String(source.peerId)
      );
      if (targetFriend) {
        const switched = await handleSelectChat(targetFriend);
        if (switched) {
          currentRoomId = String(switched.room._id);
          currentList = switched.messages;
          hasMoreCursor = switched.hasMore;
        }
      }
    }

    // If the message is older than the latest 50 loaded messages, fetch older pages until found
    if (
      currentRoomId === String(source.chatRoomId) &&
      !currentList.some((m) => String(m._id) === msgIdStr) &&
      hasMoreCursor
    ) {
      for (let page = 0; page < 4 && hasMoreCursor; page++) {
        const oldest = currentList[0]?.createdAt;
        if (!oldest) break;
        try {
          const res = await API.get(
            `/message/${source.chatRoomId}?before=${encodeURIComponent(oldest)}&limit=50`
          );
          const older = Array.isArray(res.data) ? res.data : res.data?.messages || [];
          const seen = new Set(currentList.map((m) => String(m._id)));
          const uniqueOlder = older.filter((m) => !seen.has(String(m._id)));
          currentList = [...uniqueOlder, ...currentList];
          hasMoreCursor = Boolean(!Array.isArray(res.data) && res.data?.hasMore);
          setMessages(currentList);
          setHasMoreMessages(hasMoreCursor);
          if (currentList.some((m) => String(m._id) === msgIdStr)) break;
        } catch {
          break;
        }
      }
    }

    setTargetScrollMsgId(msgIdStr);
  };

  // Back to contact list on mobile
  const handleBackToContacts = () => {
    setActiveChat(null);
    setActiveRoom(null);
    setMessages([]);
    setHasMoreMessages(false);
    setScheduledMessages([]);
    setIsTyping(false);
  };

  const buildMessagePayload = (text, image = null, fileObj = null, replyTo = null) => ({
    chatRoomId: activeRoom._id,
    message: text,
    image: image || null,
    fileUrl: fileObj ? fileObj.fileUrl : null,
    fileName: fileObj ? fileObj.fileName : null,
    fileSize: fileObj ? fileObj.fileSize : null,
    messageType: image ? "image" : fileObj ? "file" : "text",
    replyTo: replyTo || null,
  });

  // Send message (text, image, document file, or reply) handler
  const handleSendMessage = async (text, image = null, fileObj = null, replyTo = null) => {
    if (!activeRoom || !activeChat) return;

    try {
      const payload = buildMessagePayload(text, image, fileObj, replyTo);
      const res = await API.post("/message/send", payload);

      setMessages((prev) => [...prev, res.data]);

      // Emit real-time message via Socket.IO
      const socket = getSocket();
      if (socket) {
        socket.emit("sendMessage", {
          ...payload,
          _id: res.data._id,
          createdAt: res.data.createdAt,
          receiverId: activeChat._id,
          sender: res.data.sender || user,
        });
      }
    } catch (err) {
      console.error("Failed to send message:", err);
    }
  };

  // Schedule Time-Capsule message via BullMQ delayed queue ⏳
  const handleScheduleMessage = async (
    text,
    image = null,
    fileObj = null,
    replyTo = null,
    scheduledFor
  ) => {
    if (!activeRoom || !activeChat) return;

    const payload = {
      ...buildMessagePayload(text, image, fileObj, replyTo),
      scheduledFor,
    };

    const res = await API.post("/message/schedule", payload);
    setScheduledMessages((prev) =>
      [...prev, res.data].sort(
        (a, b) => new Date(a.scheduledFor) - new Date(b.scheduledFor)
      )
    );
    return res.data;
  };

  // Cancel a pending Time-Capsule before it unlocks
  const handleCancelScheduledMessage = async (messageId) => {
    try {
      await API.delete(`/message/scheduled/${messageId}`);
      setScheduledMessages((prev) => prev.filter((m) => m._id !== messageId));
    } catch (err) {
      alert(err.response?.data?.message || "Failed to cancel Time-Capsule");
    }
  };

  // Unsend message handler 🗑️
  const handleUnsendMessage = async (messageId) => {
    try {
      await API.delete(`/message/delete/${messageId}`);
      setMessages((prev) =>
        prev.map((m) => (m._id === messageId ? { ...m, isDeleted: true, message: "This message was unsent", image: null, fileUrl: null } : m))
      );

      const socket = getSocket();
      if (socket && activeChat) {
        socket.emit("deleteMessage", {
          chatRoomId: activeRoom._id,
          receiverId: activeChat._id,
          messageId,
        });
      }
    } catch (err) {
      console.error("Failed to unsend message:", err);
    }
  };

  // Toggle Pin / Unpin message handler 📌
  const handleTogglePinMessage = async (messageId) => {
    try {
      const res = await API.post(`/message/pin/${messageId}`);
      setMessages((prev) =>
        prev.map((m) => (m._id === messageId ? { ...m, isPinned: res.data.isPinned } : m))
      );

      const socket = getSocket();
      if (socket && activeChat) {
        socket.emit("pinMessage", {
          chatRoomId: activeRoom._id,
          receiverId: activeChat._id,
          messageId,
          isPinned: res.data.isPinned,
        });
      }
    } catch (err) {
      console.error("Failed to pin/unpin message:", err);
    }
  };

  // Toggle emoji reaction handler 🎭
  const handleToggleReaction = async (messageId, emoji) => {
    try {
      const res = await API.post(`/message/react/${messageId}`, { emoji });
      setMessages((prev) =>
        prev.map((m) => (m._id === messageId ? { ...m, reactions: res.data.reactions } : m))
      );

      const socket = getSocket();
      if (socket && activeChat) {
        socket.emit("reactMessage", {
          chatRoomId: activeRoom._id,
          receiverId: activeChat._id,
          messageId,
          reactions: res.data.reactions,
        });
      }
    } catch (err) {
      console.error("Failed to toggle reaction:", err);
    }
  };

  // Accept Friend Request handler
  const handleAcceptRequest = async (senderId) => {
    try {
      await acceptFriendRequestApi(senderId);
      // Refresh profile & friends list
      const res = await API.get("/user/me");
      setFriends(res.data.friends || []);
      setFriendRequests(res.data.friendRequests?.filter((r) => r.status === "pending") || []);
    } catch (err) {
      alert("Failed to accept friend request");
    }
  };

  // Reject Friend Request handler
  const handleRejectRequest = async (senderId) => {
    try {
      await rejectFriendRequestApi(senderId);
      setFriendRequests((prev) =>
        prev.filter((r) => String(r.sender?._id) !== String(senderId))
      );
    } catch (err) {
      alert("Failed to reject friend request");
    }
  };

  // Remove Friend handler
  const handleRemoveFriend = async (targetUserId) => {
    try {
      await removeFriendApi(targetUserId);
      setFriends((prev) => prev.filter((f) => f._id !== targetUserId));
      if (activeChat && activeChat._id === targetUserId) {
        setActiveChat(null);
        setActiveRoom(null);
      }
    } catch (err) {
      alert("Failed to remove friend");
    }
  };

  return (
    <div className="fixed inset-0 w-full h-[100dvh] flex overflow-hidden bg-paper">
      {/* Sidebar */}
      <div className={`w-full md:w-80 lg:w-[350px] shrink-0 h-full ${activeChat ? "hidden md:flex" : "flex"}`}>
        <Sidebar
          user={user}
          friends={friends}
          friendRequests={friendRequests}
          activeChat={activeChat}
          typingUsers={typingUsers}
          unreadCounts={unreadCounts}
          onSelectChat={handleSelectChat}
          onAcceptRequest={handleAcceptRequest}
          onRejectRequest={handleRejectRequest}
          onRemoveFriend={handleRemoveFriend}
          onOpenAddFriend={() => setShowAddFriend(true)}
          onOpenProfile={() => setProfileModalData({ targetUser: user, isSelf: true })}
          onLogout={logout}
          isAiOpen={isAiOpen}
          onToggleAi={() => setIsAiOpen((prev) => !prev)}
        />
      </div>

      {/* Chat Area */}
      <div className={`min-w-0 w-full md:flex-1 h-full ${activeChat ? "flex" : "hidden md:flex"}`}>
        <ChatArea
          currentUser={user}
          activeChat={activeChat}
          activeRoom={activeRoom}
          messages={messages}
          scheduledMessages={scheduledMessages}
          hasMoreMessages={hasMoreMessages}
          loadingOlder={loadingOlder}
          onLoadOlderMessages={handleLoadOlderMessages}
          targetScrollMsgId={targetScrollMsgId}
          onClearTargetScrollMsgId={() => setTargetScrollMsgId(null)}
          isTyping={isTyping}
          onSendMessage={handleSendMessage}
          onScheduleMessage={handleScheduleMessage}
          onCancelScheduledMessage={handleCancelScheduledMessage}
          onUnsendMessage={handleUnsendMessage}
          onTogglePinMessage={handleTogglePinMessage}
          onToggleReaction={handleToggleReaction}
          onBack={handleBackToContacts}
          onOpenAddFriend={() => setShowAddFriend(true)}
          onReportUser={(targetUser) => setReportModalUser(targetUser)}
          onOpenFriendProfile={(friendUser) => setProfileModalData({ targetUser: friendUser, isSelf: false })}
          onToggleAi={() => setIsAiOpen((prev) => !prev)}
          isAiOpen={isAiOpen}
        />
      </div>

      {showAddFriend && <AddFriendModal onClose={() => setShowAddFriend(false)} />}
      {reportModalUser && <ReportModal reportedUser={reportModalUser} onClose={() => setReportModalUser(null)} />}
      {profileModalData && (
        <ProfileModal
          user={profileModalData.targetUser}
          friends={friends}
          isSelf={profileModalData.isSelf}
          onUpdateUser={(updatedUser) => {
            if (profileModalData.isSelf) {
              setUser(updatedUser);
            }
          }}
          onClose={() => setProfileModalData(null)}
        />
      )}

      {/* Assistant panel */}
      <AiChatWidget
        currentUser={user}
        friends={friends}
        activeChatMessages={messages}
        activeChatId={activeChat?._id || null}
        activeRoomId={activeRoom?._id || null}
        onJumpToMessage={handleJumpToMessage}
        onRefreshFriends={fetchData}
        isOpen={isAiOpen}
        onToggle={setIsAiOpen}
        hasActiveChat={Boolean(activeChat)}
      />
    </div>
  );
};

export default ChatDashboard;
