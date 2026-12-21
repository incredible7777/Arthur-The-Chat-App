import React, { useState, useEffect, useRef } from "react";
import {
  Send,
  UserPlus,
  ArrowLeft,
  CheckCheck,
  Check,
  Image as ImageIcon,
  X,
  AlertTriangle,
  Trash2,
  Paperclip,
  FileText,
  Download,
  Pin,
  Search,
  ChevronDown,
  ChevronUp,
  CornerUpLeft,
  Clock,
} from "lucide-react";
import { ArthurMark } from "../Brand";
import { AssistantButton } from "./ArthurAI";
import { getSocket } from "../../services/socketservice";

const QUICK_EMOJIS = ["❤️", "👍", "😂", "🔥", "😮"];

const toLocalDateTimeInput = (date) => {
  const pad = (n) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours()
  )}:${pad(date.getMinutes())}`;
};

const messageDay = (date) => {
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return "Today";
  today.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Yesterday";
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};

const formatBytes = (bytes) => {
  if (!bytes || bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + " " + sizes[i];
};

const ChatArea = ({
  currentUser,
  activeChat,
  activeRoom,
  messages,
  scheduledMessages = [],
  hasMoreMessages = false,
  loadingOlder = false,
  onLoadOlderMessages,
  targetScrollMsgId = null,
  onClearTargetScrollMsgId,
  isTyping,
  onSendMessage,
  onScheduleMessage,
  onCancelScheduledMessage,
  onUnsendMessage,
  onTogglePinMessage,
  onToggleReaction,
  onBack,
  onOpenAddFriend,
  onReportUser,
  onOpenFriendProfile,
  onToggleAi,
  isAiOpen,
}) => {
  const [text, setText] = useState("");
  const [selectedImage, setSelectedImage] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null); // { fileUrl, fileName, fileSize }
  const [replyingTo, setReplyingTo] = useState(null); // { messageId, senderName, text }
  const [previewModalImage, setPreviewModalImage] = useState(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [showSearch, setShowSearch] = useState(false);
  const [showPinnedDropdown, setShowPinnedDropdown] = useState(false);
  const [showScheduledDropdown, setShowScheduledDropdown] = useState(false);
  const [showSchedulePicker, setShowSchedulePicker] = useState(false);
  const [scheduledDateTime, setScheduledDateTime] = useState("");
  const [exactScheduledIso, setExactScheduledIso] = useState(null);
  const [selectedSchedulePreset, setSelectedSchedulePreset] = useState(null);
  const [scheduleLoading, setScheduleLoading] = useState(false);
  const [scheduleError, setScheduleError] = useState("");
  const [highlightedMsgId, setHighlightedMsgId] = useState(null);
  const [activeMobileActionMsgId, setActiveMobileActionMsgId] = useState(null);
  const messagesContainerRef = useRef(null);
  const prevRoomIdRef = useRef(null);
  const prevLastMsgIdRef = useRef(null);
  const prevScrollHeightRef = useRef(null);
  const messagesEndRef = useRef(null);
  const fileInputRef = useRef(null);
  const docInputRef = useRef(null);
  const typingTimeoutRef = useRef(null);

  // Gesture refs for swipe & long-press
  const touchStartXRef = useRef(0);
  const touchStartYRef = useRef(0);
  const longPressTimerRef = useRef(null);

  // Smart scroll: scroll to bottom on new messages/room switch,
  // but preserve reading offset when prepending older paginated messages
  useEffect(() => {
    const container = messagesContainerRef.current;
    const roomId = activeRoom?._id || null;
    const lastMsg = messages[messages.length - 1];
    const lastMsgId = lastMsg?._id || lastMsg?.createdAt || null;

    if (prevScrollHeightRef.current !== null && container && prevRoomIdRef.current === roomId) {
      const addedHeight = container.scrollHeight - prevScrollHeightRef.current;
      container.scrollTop += addedHeight;
      prevScrollHeightRef.current = null;
    } else if (prevRoomIdRef.current !== roomId || prevLastMsgIdRef.current !== lastMsgId || isTyping) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }

    prevRoomIdRef.current = roomId;
    prevLastMsgIdRef.current = lastMsgId;
  }, [messages, isTyping, activeRoom?._id]);

  // Reset scheduler popovers when switching chat rooms
  useEffect(() => {
    setShowSchedulePicker(false);
    setShowScheduledDropdown(false);
    setScheduleError("");
  }, [activeRoom?._id]);

  // Smooth scroll & trace directly to target pinned or AI-cited message
  const scrollToMessage = (msgId) => {
    const el = document.getElementById(`msg-${msgId}`);
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      setHighlightedMsgId(msgId);
      setTimeout(() => setHighlightedMsgId(null), 2500);
    }
  };

  // Triggered when user clicks an evidence message in Arthur AI
  useEffect(() => {
    if (!targetScrollMsgId) return;
    const el = document.getElementById(`msg-${targetScrollMsgId}`);
    if (el) {
      scrollToMessage(targetScrollMsgId);
      onClearTargetScrollMsgId?.();
    }
  }, [targetScrollMsgId, messages, onClearTargetScrollMsgId]);

  const handleLoadOlderClick = () => {
    if (messagesContainerRef.current) {
      prevScrollHeightRef.current = messagesContainerRef.current.scrollHeight;
    }
    onLoadOlderMessages?.();
  };

  // Emit typing indicator socket events
  const handleInputChange = (e) => {
    setText(e.target.value);
    const socket = getSocket();

    if (socket && activeChat && activeRoom) {
      socket.emit("typing", {
        chatRoomId: activeRoom._id,
        receiverId: activeChat._id,
        username: currentUser?.username,
      });

      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => {
        socket.emit("stopTyping", {
          chatRoomId: activeRoom._id,
          receiverId: activeChat._id,
        });
      }, 2000);
    }
  };

  // Handle Photo attachment selection
  const handleImageSelect = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onloadend = () => {
      setSelectedImage(reader.result);
      setSelectedFile(null);
    };
    reader.readAsDataURL(file);
  };

  // Handle File / Document attachment selection
  const handleDocSelect = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    if (file.size > 10 * 1024 * 1024) {
      alert("File size must be smaller than 10MB");
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      setSelectedFile({
        fileUrl: reader.result,
        fileName: file.name,
        fileSize: file.size,
      });
      setSelectedImage(null);
    };
    reader.readAsDataURL(file);
  };

  // Send message submit handler
  const handleSubmit = (e) => {
    e.preventDefault();
    if (!text.trim() && !selectedImage && !selectedFile) return;

    onSendMessage(text.trim(), selectedImage, selectedFile, replyingTo);
    setText("");
    setSelectedImage(null);
    setSelectedFile(null);
    setReplyingTo(null);

    const socket = getSocket();
    if (socket && activeChat && activeRoom) {
      socket.emit("stopTyping", {
        chatRoomId: activeRoom._id,
        receiverId: activeChat._id,
      });
    }
  };

  // Open/toggle Time-Capsule scheduler popover
  const handleToggleSchedulePicker = () => {
    setScheduleError("");
    if (!showSchedulePicker && !scheduledDateTime) {
      const defaultDate = new Date(Date.now() + 15 * 60 * 1000);
      setScheduledDateTime(toLocalDateTimeInput(defaultDate));
      setExactScheduledIso(null);
      setSelectedSchedulePreset(null);
    }
    setShowSchedulePicker((prev) => !prev);
  };

  // Apply quick preset time for Time-Capsule
  const applySchedulePreset = (presetKey, targetDate) => {
    setScheduleError("");
    setSelectedSchedulePreset(presetKey);
    setScheduledDateTime(toLocalDateTimeInput(targetDate));
    setExactScheduledIso(targetDate.toISOString());
  };

  // Submit Time-Capsule to BullMQ delayed queue
  const handleScheduleSubmit = async () => {
    if (!onScheduleMessage) return;
    if (!text.trim() && !selectedImage && !selectedFile) {
      setScheduleError("Write a message or attach a file first.");
      return;
    }

    const targetIso =
      exactScheduledIso || (scheduledDateTime ? new Date(scheduledDateTime).toISOString() : null);

    if (!targetIso) {
      setScheduleError("Please choose an unlock date & time.");
      return;
    }

    try {
      setScheduleLoading(true);
      setScheduleError("");
      await onScheduleMessage(text.trim(), selectedImage, selectedFile, replyingTo, targetIso);
      setText("");
      setSelectedImage(null);
      setSelectedFile(null);
      setReplyingTo(null);
      setShowSchedulePicker(false);
      setExactScheduledIso(null);
      setSelectedSchedulePreset(null);
      setShowScheduledDropdown(true);
    } catch (err) {
      setScheduleError(err.response?.data?.message || "Failed to schedule Time-Capsule.");
    } finally {
      setScheduleLoading(false);
    }
  };

  // Long press timer start
  const handleTouchStart = (m, senderName, e) => {
    touchStartXRef.current = e.touches ? e.touches[0].clientX : e.clientX;
    touchStartYRef.current = e.touches ? e.touches[0].clientY : e.clientY;

    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    longPressTimerRef.current = setTimeout(() => {
      if (navigator.vibrate) navigator.vibrate(40);
      setActiveMobileActionMsgId(m._id);
    }, 450);
  };

  // Touch end / Swipe detection
  const handleTouchEnd = (m, senderName, e) => {
    if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);

    const endX = e.changedTouches ? e.changedTouches[0].clientX : e.clientX;
    const endY = e.changedTouches ? e.changedTouches[0].clientY : e.clientY;
    const diffX = endX - touchStartXRef.current;
    const diffY = endY - touchStartYRef.current;

    // Trigger swipe to reply if horizontal drag > 50px
    if (Math.abs(diffX) > 50 && Math.abs(diffY) < 30) {
      if (navigator.vibrate) navigator.vibrate(25);
      setReplyingTo({
        messageId: m._id,
        senderName: senderName,
        text: m.message || m.fileName || (m.image ? "Photo attachment" : "Attachment"),
      });
      setActiveMobileActionMsgId(null);
    }
  };

  if (!activeChat) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center bg-paper px-6 text-center">
        <ArthurMark className="mb-6 w-24" />
        <h2 className="text-3xl font-bold tracking-tight">Your conversations</h2>
        <p className="mb-6 mt-2 text-sm text-muted">Select a friend to start chatting.</p>
        <button type="button" className="action action-primary" onClick={onOpenAddFriend}>
          <UserPlus size={17} /> Add a friend
        </button>
      </div>
    );
  }

  // Filter messages based on search query
  const filteredMessages = searchQuery.trim()
    ? messages.filter((m) => m.message?.toLowerCase().includes(searchQuery.toLowerCase()) || m.fileName?.toLowerCase().includes(searchQuery.toLowerCase()))
    : messages;

  const pinnedMessages = messages.filter((m) => m.isPinned && !m.isDeleted);

  return (
    <div className="w-full h-full flex flex-col bg-paper relative overflow-hidden">

      <header className="flex min-h-[72px] shrink-0 items-center justify-between gap-2 border-b border-line bg-ivory px-2 sm:px-6">
        <div className="flex min-w-0 items-center gap-1">
          {onBack && (
            <button onClick={onBack} title="Back to contacts" className="icon-button md:hidden">
              <ArrowLeft size={20} />
            </button>
          )}
          <button
            onClick={() => onOpenFriendProfile?.(activeChat)}
            title="View profile"
            className="flex min-w-0 items-center gap-2 text-left sm:gap-3"
          >
            <img src={activeChat.avatar} alt="" className="size-10 rounded-full bg-surface object-cover" />
            <span className="min-w-0">
              <span className="block truncate font-semibold">{activeChat.username}</span>
              <span className="block text-xs text-muted">
                {isTyping ? <span className="text-accent-dark">Typing…</span> :
                  activeChat.isOnline ? <span className="text-success">Online</span> : "Offline"}
              </span>
            </span>
          </button>
        </div>
        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1.5">
          <AssistantButton onClick={onToggleAi} isOpen={isAiOpen} />
          <button onClick={() => setShowSearch(!showSearch)} title="Search messages" aria-expanded={showSearch} className="icon-button aria-expanded:bg-accent-light aria-expanded:text-accent-dark">
            <Search size={19} />
          </button>
          <button onClick={() => onReportUser(activeChat)} title="Report user" className="icon-button">
            <AlertTriangle size={18} />
          </button>
        </div>
      </header>

      {/* Search bar (when toggled) */}
      {showSearch && (
        <div className="bg-surface border-b border-line p-2.5 px-4 sm:px-6 flex items-center gap-3 animate-fadeIn flex-shrink-0">
          <Search className="w-4 h-4 text-muted" />
          <input
            type="text"
            placeholder="Search messages in this chat…"
            aria-label="Search messages"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="flex-1 bg-transparent text-ink text-sm outline-none placeholder:text-muted"
            autoFocus
          />
          {searchQuery && (
            <button aria-label="Clear search" onClick={() => setSearchQuery("")} className="text-muted hover:text-ink p-1">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Pinned messages header & dropdown */}
      {pinnedMessages.length > 0 && (
        <div className="bg-amber-50 border-b border-line transition-all flex-shrink-0">
          <div className="px-4 sm:px-6 py-2 flex items-center justify-between text-xs">
            <div
              onClick={() => scrollToMessage(pinnedMessages[pinnedMessages.length - 1]._id)}
              className="flex items-center gap-2 text-ink truncate flex-1 cursor-pointer hover:text-amber-800 transition-colors"
            >
              <Pin className="w-3.5 h-3.5 text-amber-800 flex-shrink-0" />
              <span className="font-semibold text-amber-800 flex-shrink-0">Pinned ({pinnedMessages.length}):</span>
              <span className="truncate italic">"{pinnedMessages[pinnedMessages.length - 1].message || pinnedMessages[pinnedMessages.length - 1].fileName || "Attachment"}"</span>
            </div>

            <button
              onClick={() => setShowPinnedDropdown(!showPinnedDropdown)}
              title="Expand all pinned messages"
              className="text-muted hover:text-ink p-1.5 ml-2 cursor-pointer flex items-center gap-1 font-medium touch-manipulation"
            >
              {showPinnedDropdown ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
          </div>

          {/* Expanded Full List of Pinned Messages */}
          {showPinnedDropdown && (
            <div className="px-4 sm:px-6 pb-3 pt-1 space-y-2 border-t border-line max-h-48 overflow-y-auto">
              {pinnedMessages.map((pm) => (
                <div
                  key={pm._id}
                  className="flex items-center justify-between p-2 rounded-lg bg-ivory border border-line text-xs hover:border-amber-500/40 transition-all group"
                >
                  <div
                    onClick={() => {
                      scrollToMessage(pm._id);
                      setShowPinnedDropdown(false);
                    }}
                    className="flex items-center gap-2 flex-1 truncate cursor-pointer"
                  >
                    <Pin className="w-3 h-3 text-amber-800 flex-shrink-0" />
                    <span className="text-ink font-medium truncate">{pm.message || pm.fileName || "Attachment"}</span>
                  </div>

                  <div className="flex items-center gap-2 ml-2">
                    <button
                      onClick={() => {
                        scrollToMessage(pm._id);
                        setShowPinnedDropdown(false);
                      }}
                      className="px-2.5 py-1 rounded bg-accent-light text-accent-dark hover:bg-accent hover:text-ivory text-xs font-medium transition-colors cursor-pointer touch-manipulation"
                    >
                      Jump
                    </button>
                    <button
                      onClick={() => onTogglePinMessage(pm._id)}
                      title="Unpin"
                      className="p-1 text-muted hover:text-red-700 transition-colors cursor-pointer touch-manipulation"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Pending time-capsules banner */}
      {scheduledMessages.length > 0 && (
        <div className="bg-success-light border-b border-success/25 flex-shrink-0">
          <div className="px-4 sm:px-6 py-2 flex items-center justify-between text-xs">
            <div
              onClick={() => setShowScheduledDropdown(!showScheduledDropdown)}
              className="flex items-center gap-2 text-success truncate flex-1 cursor-pointer hover:text-success"
            >
              <Clock className="w-3.5 h-3.5 text-success flex-shrink-0" />
              <span className="font-semibold text-success flex-shrink-0">
                Time-Capsules ({scheduledMessages.length}):
              </span>
              <span className="truncate italic text-ink">
                Next unlocks{" "}
                {new Date(scheduledMessages[0].scheduledFor).toLocaleString([], {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            </div>

            <button
              type="button"
              onClick={() => setShowScheduledDropdown(!showScheduledDropdown)}
              title="View scheduled Time-Capsules"
              className="text-muted hover:text-ink p-1.5 ml-2 cursor-pointer flex items-center gap-1"
            >
              {showScheduledDropdown ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </button>
          </div>

          {showScheduledDropdown && (
            <div className="px-4 sm:px-6 pb-3 pt-1 space-y-2 border-t border-success/20 max-h-48 overflow-y-auto">
              {scheduledMessages.map((sm) => (
                <div
                  key={sm._id}
                  className="flex items-center justify-between p-2.5 rounded-lg bg-ivory border border-line text-xs gap-3"
                >
                  <div className="min-w-0 flex-1">
                    <p className="text-ink font-medium truncate">
                      {sm.message || sm.fileName || (sm.image ? "Photo attachment" : "Attachment")}
                    </p>
                    <p className="text-xs text-success mt-0.5">
                      Unlocks: {new Date(sm.scheduledFor).toLocaleString()}
                    </p>
                  </div>

                  {onCancelScheduledMessage && (
                    <button
                      type="button"
                      onClick={() => onCancelScheduledMessage(sm._id)}
                      title="Cancel Time-Capsule"
                      className="p-1.5 text-muted hover:text-red-700 hover:bg-rose-500/10 rounded-lg transition-colors cursor-pointer flex-shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Messages container */}
      <div ref={messagesContainerRef} className="flex-1 overflow-y-auto px-4 py-6 sm:px-7 space-y-3">
        {hasMoreMessages && !searchQuery.trim() && (
          <div className="flex justify-center pb-2">
            <button
              type="button"
              onClick={handleLoadOlderClick}
              disabled={loadingOlder}
              className="px-3.5 py-1.5 rounded-full bg-ivory border border-line text-xs font-semibold text-ink hover:bg-surface disabled:opacity-50 cursor-pointer shadow-sm"
            >
              {loadingOlder ? "Loading older messages…" : "Load older messages"}
            </button>
          </div>
        )}
        {filteredMessages.length === 0 ? (
          <div className="text-center py-12 text-muted text-xs">
            {searchQuery ? "No messages found matching your search." : "Say hello to start the conversation."}
          </div>
        ) : (
          filteredMessages.map((m, index) => {
            const effectiveTime = m.deliveredAt || m.createdAt;
            const date = effectiveTime && new Date(effectiveTime);
            const previous = filteredMessages[index - 1];
            const prevTime = previous ? previous.deliveredAt || previous.createdAt : null;
            const newDay = date && (!prevTime || date.toDateString() !== new Date(prevTime).toDateString());
            const senderId = typeof m.sender === "object" ? m.sender?._id || m.sender?.id : m.sender;
            const currentUserId = typeof currentUser === "object" ? currentUser?._id || currentUser?.id : currentUser;
            const isMe = String(senderId) === String(currentUserId);
            const senderName = isMe ? "You" : (typeof m.sender === "object" ? m.sender?.username : activeChat.username);
            const isHighlighted = highlightedMsgId === m._id;
            const isMobileActionOpen = activeMobileActionMsgId === m._id;

            return (
              <div
                key={m._id || m.createdAt}
                id={`msg-${m._id}`}
                className={`flex flex-col ${isMe ? "items-end" : "items-start"} space-y-1 relative`}
              >
                {newDay && (
                  <div className="self-center pb-4 pt-1 text-xs font-medium text-muted">
                    {messageDay(date)}
                  </div>
                )}
                <div
                  onTouchStart={(e) => handleTouchStart(m, senderName, e)}
                  onTouchEnd={(e) => handleTouchEnd(m, senderName, e)}
                  onMouseDown={(e) => handleTouchStart(m, senderName, e)}
                  onMouseUp={(e) => handleTouchEnd(m, senderName, e)}
                  onClick={() => setActiveMobileActionMsgId(isMobileActionOpen ? null : m._id)}
                  className={`group relative max-w-[88%] sm:max-w-[70%] px-4 py-3 rounded-[10px] text-[15px] leading-relaxed shadow-sm transition-colors cursor-pointer touch-pan-y ${
                    isHighlighted ? "ring-2 ring-accent ring-offset-2 ring-offset-paper" : ""
                  } ${
                    m.isDeleted
                      ? "bg-surface text-muted border border-line italic"
                      : isMe
                      ? "bg-accent text-ivory rounded-br-sm"
                      : "bg-ivory text-ink border border-line rounded-bl-sm"
                  }`}
                >
                  {/* Pinned Indicator Icon */}
                  {m.isPinned && (
                    <div className="absolute -top-2 -left-2 p-1 rounded-full bg-amber-500 text-ink shadow-sm">
                      <Pin className="w-2.5 h-2.5" />
                    </div>
                  )}

                  {/* Quoted Reply Preview Inside Message Bubble */}
                  {m.replyTo && !m.isDeleted && (
                    <div
                      onClick={(e) => {
                        e.stopPropagation();
                        scrollToMessage(m.replyTo.messageId);
                      }}
                      className="mb-2 p-2 rounded-lg bg-paper text-ink border-l-4 border-outline text-xs cursor-pointer hover:bg-ivory transition-colors"
                    >
                      <p className="font-semibold text-amber-800 text-xs flex items-center gap-1">
                        <CornerUpLeft className="w-3 h-3" /> Replying to {m.replyTo.senderName}
                      </p>
                      <p className="truncate text-ink text-xs italic">{m.replyTo.text}</p>
                    </div>
                  )}

                  {/* Action Bar (Reply, React, Pin, Delete) - Visible on Hover OR Tap OR Long Press */}
                  {!m.isDeleted && (
                    <div
                      className={`absolute top-0 -translate-y-full mb-1 flex items-center gap-1 bg-ivory border border-line p-1 rounded-lg shadow-sm z-20 transition-opacity ${
                        isMobileActionOpen ? "opacity-100 pointer-events-auto" : "opacity-0 group-hover:opacity-100 focus-within:opacity-100 pointer-events-none group-hover:pointer-events-auto"
                      } ${isMe ? "right-0" : "left-0"}`}
                    >
                      {/* Quick Emoji Reaction Buttons */}
                      {QUICK_EMOJIS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleReaction(m._id, emoji);
                            setActiveMobileActionMsgId(null);
                          }}
                          className="hover:scale-110 transition-transform p-1 sm:p-1.5 cursor-pointer text-sm touch-manipulation"
                        >
                          {emoji}
                        </button>
                      ))}

                      {/* Reply Action Button ↩️ */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setReplyingTo({
                            messageId: m._id,
                            senderName: senderName,
                            text: m.message || m.fileName || (m.image ? "Photo attachment" : "Attachment"),
                          });
                          setActiveMobileActionMsgId(null);
                        }}
                        title="Reply to Message"
                        className="p-1.5 rounded hover:bg-accent-light text-muted hover:text-accent-dark transition-colors cursor-pointer touch-manipulation"
                      >
                        <CornerUpLeft className="w-3.5 h-3.5" />
                      </button>

                      {/* Pin Toggle Action Button */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onTogglePinMessage(m._id);
                          setActiveMobileActionMsgId(null);
                        }}
                        title={m.isPinned ? "Unpin Message" : "Pin Message"}
                        className={`p-1.5 rounded hover:bg-accent-light transition-colors cursor-pointer touch-manipulation ${
                          m.isPinned ? "text-amber-800" : "text-muted hover:text-ink"
                        }`}
                      >
                        <Pin className="w-3.5 h-3.5" />
                      </button>

                      {/* Unsend Action (If Sender) */}
                      {isMe && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (window.confirm("Unsend this message for everyone?")) {
                              onUnsendMessage(m._id);
                              setActiveMobileActionMsgId(null);
                            }
                          }}
                          title="Unsend Message"
                          className="p-1.5 text-muted hover:text-red-700 hover:bg-accent-light rounded transition-colors cursor-pointer touch-manipulation"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}

                  {/* Image Attachment Rendering */}
                  {m.image && !m.isDeleted && (
                    <div className="mb-2.5 rounded-lg overflow-hidden cursor-pointer">
                      <img
                        src={m.image}
                        alt="Attachment"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPreviewModalImage(m.image);
                        }}
                        className="max-h-60 w-full object-cover rounded-lg hover:opacity-95 transition-opacity"
                      />
                    </div>
                  )}

                  {/* Document / File Attachment Rendering */}
                  {m.fileUrl && !m.isDeleted && (
                    <div className="mb-2.5 p-3 rounded-lg bg-paper border border-line flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="p-2 rounded-lg bg-accent-light text-accent-dark">
                          <FileText className="w-5 h-5" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-ink truncate">{m.fileName || "Attachment File"}</p>
                          <p className="text-xs text-muted">{formatBytes(m.fileSize)}</p>
                        </div>
                      </div>

                      <a
                        href={m.fileUrl}
                        download={m.fileName || "attachment"}
                        onClick={(e) => e.stopPropagation()}
                        className="p-2 bg-accent hover:bg-accent-dark text-ivory rounded-lg transition-colors flex-shrink-0 touch-manipulation"
                        title="Download File"
                      >
                        <Download className="w-4 h-4" />
                      </a>
                    </div>
                  )}

                  {/* Message Text */}
                  <p className="whitespace-pre-wrap break-words">{m.message}</p>

                  {/* Reactions List */}
                  {m.reactions && m.reactions.length > 0 && !m.isDeleted && (
                    <div className="flex flex-wrap gap-1 mt-2 pt-1 border-t border-ink/10">
                      {m.reactions.map((r, i) => (
                        <span
                          key={i}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-ivory border border-line text-xs font-medium"
                        >
                          {r.emoji}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Message Timestamp & Read Receipt */}
                <div className="flex items-center gap-1 text-xs text-muted px-1">
                  <span>
                    {effectiveTime
                      ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                      : "Just now"}
                  </span>

                  {isMe && !m.isDeleted && (
                    <span className="ml-1">
                      {m.isRead ? (
                        <CheckCheck className="w-3.5 h-3.5 text-success inline" title="Seen" />
                      ) : (
                        <Check className="w-3.5 h-3.5 text-muted inline" title="Sent" />
                      )}
                    </span>
                  )}
                </div>
              </div>
            );
          })
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Reply preview bar before sending */}
      {replyingTo && (
        <div className="px-4 sm:px-6 py-2 bg-ivory border-t border-line flex items-center justify-between border-l-4 border-accent animate-in slide-in-from-bottom-2 flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <CornerUpLeft className="w-4 h-4 text-accent-dark flex-shrink-0" />
            <div className="min-w-0 text-xs">
              <p className="font-semibold text-accent-dark">Replying to {replyingTo.senderName}</p>
              <p className="text-ink truncate max-w-sm italic">{replyingTo.text}</p>
            </div>
          </div>

          <button
            aria-label="Cancel reply"
            onClick={() => setReplyingTo(null)}
            className="p-1 text-muted hover:text-ink rounded-lg hover:bg-accent-light transition-colors touch-manipulation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Preview attachment bar before sending */}
      {(selectedImage || selectedFile) && (
        <div className="px-4 sm:px-6 py-2 bg-ivory border-t border-line flex items-center justify-between flex-shrink-0">
          {selectedImage ? (
            <div className="flex items-center gap-3">
              <img src={selectedImage} alt="Preview" className="w-10 h-10 object-cover rounded-lg border border-line" />
              <span className="text-xs text-ink">Photo attached</span>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <FileText className="w-6 h-6 text-accent-dark" />
              <div className="text-xs">
                <p className="font-semibold text-ink truncate max-w-[60vw] sm:max-w-xs">{selectedFile.fileName}</p>
                <p className="text-xs text-muted">{formatBytes(selectedFile.fileSize)}</p>
              </div>
            </div>
          )}

          <button
            aria-label="Remove attachment"
            onClick={() => {
              setSelectedImage(null);
              setSelectedFile(null);
            }}
            className="p-1 text-muted hover:text-red-700 rounded-lg hover:bg-accent-light transition-colors touch-manipulation"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Time-capsule scheduler popover */}
      {showSchedulePicker && (
        <div className="px-4 sm:px-6 py-3 bg-ivory border-t border-success/30 space-y-2.5 flex-shrink-0">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-success flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5" /> Schedule a message
            </span>
            <button
              type="button"
              aria-label="Close scheduler"
              onClick={() => setShowSchedulePicker(false)}
              className="p-1 text-muted hover:text-ink rounded-lg cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {[
              {
                key: "15s",
                label: "In 15 seconds",
                getDate: () => new Date(Date.now() + 15 * 1000),
              },
              {
                key: "1m",
                label: "In 1 min",
                getDate: () => new Date(Date.now() + 60 * 1000),
              },
              {
                key: "1h",
                label: "In 1 hour",
                getDate: () => new Date(Date.now() + 60 * 60 * 1000),
              },
              {
                key: "tomorrow9am",
                label: "Tomorrow 9 AM",
                getDate: () => {
                  const tmrw = new Date();
                  tmrw.setDate(tmrw.getDate() + 1);
                  tmrw.setHours(9, 0, 0, 0);
                  return tmrw;
                },
              },
            ].map((preset) => {
              const isSelected = selectedSchedulePreset === preset.key;
              return (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => applySchedulePreset(preset.key, preset.getDate())}
                  className={`px-2.5 py-1 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                    isSelected
                      ? "bg-success-light text-success border-success/30"
                      : "bg-surface text-ink border-line hover:bg-success-light hover:text-success hover:border-success/30"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
            <input
              type="datetime-local"
              aria-label="Delivery date and time"
              value={scheduledDateTime}
              onChange={(e) => {
                setScheduledDateTime(e.target.value);
                setExactScheduledIso(null);
                setSelectedSchedulePreset(null);
                setScheduleError("");
              }}
              className="flex-1 py-2 px-3 rounded-lg bg-surface border border-line text-ink text-xs outline-none focus:border-success"
            />
            <button
              type="button"
              onClick={handleScheduleSubmit}
              disabled={scheduleLoading || (!text.trim() && !selectedImage && !selectedFile)}
              className="px-4 py-2 bg-success hover:bg-emerald-800 disabled:opacity-50 text-ivory text-xs font-semibold rounded-lg transition-colors cursor-pointer flex items-center justify-center gap-1.5"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{scheduleLoading ? "Scheduling…" : "Schedule message"}</span>
            </button>
          </div>

          {scheduleError && <p className="text-xs text-red-700">{scheduleError}</p>}
        </div>
      )}

      {/* Chat input form */}
      <form onSubmit={handleSubmit} className="mx-3 mb-3 sm:mx-6 sm:mb-5 mt-2 p-2 bg-ivory shadow-sm rounded-xl border border-line flex items-center gap-0 sm:gap-2 shrink-0 focus-within:border-accent/50">
        {/* Photo Upload Button */}
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          title="Attach Image"
          className="p-2 sm:p-2.5 text-muted hover:text-accent-dark hover:bg-accent-light rounded-lg transition-colors cursor-pointer touch-manipulation"
        >
          <ImageIcon className="w-5 h-5" />
        </button>
        <input ref={fileInputRef} type="file" accept="image/*" className="hidden" onChange={handleImageSelect} />

        {/* File / Document Upload Button */}
        <button
          type="button"
          onClick={() => docInputRef.current?.click()}
          title="Attach Document / File"
          className="p-2 sm:p-2.5 text-muted hover:text-accent-dark hover:bg-accent-light rounded-lg transition-colors cursor-pointer touch-manipulation"
        >
          <Paperclip className="w-5 h-5" />
        </button>
        <input ref={docInputRef} type="file" className="hidden" onChange={handleDocSelect} />

        {/* Message Input Box */}
        <input
          type="text"
          aria-label="Message"
          placeholder={`Message ${activeChat.username}...`}
          value={text}
          onChange={handleInputChange}
          className="min-w-0 flex-1 bg-transparent py-2.5 px-1.5 text-base sm:text-[15px] outline-none"
        />

        {/* Schedule Time-Capsule Button */}
        {onScheduleMessage && (
          <button
            type="button"
            onClick={handleToggleSchedulePicker}
            title="Schedule a message"
            aria-expanded={showSchedulePicker}
            className={`p-2 sm:p-2.5 rounded-lg transition-colors cursor-pointer touch-manipulation ${
              showSchedulePicker
                ? "bg-success-light text-success border border-success/40"
                : "text-muted hover:text-success hover:bg-success-light"
            }`}
          >
            <Clock className="w-5 h-5" />
          </button>
        )}

        {/* Send Button */}
        <button
          type="submit"
          aria-label="Send message"
          disabled={!text.trim() && !selectedImage && !selectedFile}
          className="p-3 bg-accent hover:bg-accent-dark text-ivory rounded-lg transition-colors disabled:opacity-50 flex-shrink-0 cursor-pointer touch-manipulation"
        >
          <Send className="w-4 h-4 sm:w-5 sm:h-5" />
        </button>
      </form>

      {/* Full Screen Image Lightbox View */}
      {previewModalImage && (
        <div
          className="fixed inset-0 z-50 bg-ink/90 backdrop-blur-md flex items-center justify-center p-4"
          onClick={() => setPreviewModalImage(null)}
        >
          <button
            aria-label="Close photo"
            onClick={() => setPreviewModalImage(null)}
            className="absolute top-4 right-4 p-2 bg-ink/75 text-ivory rounded-full touch-manipulation"
          >
            <X className="w-6 h-6" />
          </button>
          <img src={previewModalImage} alt="Full View" className="max-w-full max-h-[90vh] object-contain rounded-lg shadow-panel" />
        </div>
      )}
    </div>
  );
};

export default ChatArea;
