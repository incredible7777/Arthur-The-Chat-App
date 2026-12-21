import React, { useState, useRef, useEffect } from "react";
import { AssistantButton, BotIcon } from "./ArthurAI";
import { Send, Trash2, X, Loader2, Users, FileText, HelpCircle } from "lucide-react";
import API from "../../services/api";

const AiChatWidget = ({
  currentUser,
  friends = [],
  activeChatMessages = [],
  activeChatId = null,
  activeRoomId = null,
  onJumpToMessage,
  onRefreshFriends,
  isOpen,
  onToggle,
  hasActiveChat,
}) => {
  const [inputPrompt, setInputPrompt] = useState("");
  const [loading, setLoading] = useState(false);

  const username = currentUser?.username || "there";
  const [messages, setMessages] = useState([
    {
      id: "welcome",
      sender: "ai",
      text: `${username}, I can summarize your chat, draft a reply, or check who’s online.`,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    },
  ]);

  // Keep the greeting in sync with profile changes.
  useEffect(() => {
    if (currentUser?.username) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === "welcome"
            ? {
                ...m,
                text: `${currentUser.username}, I can summarize your chat, draft a reply, or check who’s online.`,
              }
            : m
        )
      );
    }
  }, [currentUser?.username]);

  const messagesEndRef = useRef(null);

  // Auto-scroll to bottom of AI chat window
  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages, isOpen, loading]);

  const handleSend = async (promptToSend) => {
    const text = promptToSend || inputPrompt;
    if (!text.trim() || loading) return;

    const userMessage = {
      id: Date.now().toString(),
      sender: "user",
      text,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    setMessages((prev) => [...prev, userMessage]);
    if (!promptToSend) setInputPrompt("");
    setLoading(true);

    try {
      // Strip heavy base64 image/fileUrl blobs before calling AI (keeps payload < 5KB instead of MBs!)
      const lightweightChatMessages = (activeChatMessages || []).slice(-20).map((m) => ({
        _id: m._id,
        chatRoomId: m.chatRoomId,
        sender: typeof m.sender === "object" ? { username: m.sender?.username, _id: m.sender?._id } : m.sender,
        message: m.message,
        fileName: m.fileName,
        messageType: m.messageType,
        createdAt: m.createdAt,
      }));

      const res = await API.post("/ai/chat", {
        prompt: text,
        friends,
        activeChatMessages: lightweightChatMessages,
        activeChatId,
        activeRoomId,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Kolkata",
      });

      const aiReply = {
        id: (Date.now() + 1).toString(),
        sender: "ai",
        text: res.data.reply || "Sorry, I couldn't process that.",
        friendsData: res.data.friendsData || null,
        supportingMessages: res.data.supportingMessages || [],
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };

      setMessages((prev) => [...prev, aiReply]);

      // If AI performed friend modification, refresh global app friends
      if (res.data.action === "REMOVE_FRIEND" || res.data.action === "ADD_FRIEND") {
        if (onRefreshFriends) onRefreshFriends();
      }
    } catch (err) {
      console.error("AI Request Failed:", err);
      let errorMsg = err.response?.data?.message || err.response?.data?.reply || err.message || "Failed to reach AI server";
      if (err.response?.status === 401) {
        errorMsg = "Your session expired. Please sign out and sign back in to activate Arthur AI!";
      }

      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          sender: "ai",
          text: errorMsg,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleClearChat = () => {
    setMessages([
      {
        id: Date.now().toString(),
        sender: "ai",
        text: `Chat cleared. What do you need, ${username}?`,
        timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      },
    ]);
  };

  // Helper to format simple markdown (bold **text**, line breaks, bullet points)
  const formatText = (content) => {
    if (!content) return "";
    const lines = content.split("\n");
    return lines.map((line, idx) => {
      // Replace **text** with <strong>text</strong>
      const parts = line.split(/(\*\*.*?\*\*)/g);
      const formattedLine = parts.map((part, pIdx) => {
        if (part.startsWith("**") && part.endsWith("**")) {
          return <strong key={pIdx} className="font-semibold">{part.slice(2, -2)}</strong>;
        }
        return part;
      });

      return (
        <React.Fragment key={idx}>
          {formattedLine}
          {idx < lines.length - 1 && <br />}
        </React.Fragment>
      );
    });
  };

  useEffect(() => {
    if (!isOpen) return;
    const handleEscape = (event) => {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) onToggle(false);
    };
    document.addEventListener("keydown", handleEscape);
    return () => document.removeEventListener("keydown", handleEscape);
  }, [isOpen, onToggle]);

  if (!isOpen) {
    return hasActiveChat ? null : (
      <AssistantButton floating isOpen={false} onClick={() => onToggle(true)} />
    );
  }

  return (
    <aside
      aria-label="Arthur AI"
      className={`fixed z-40 top-[78px] right-3 sm:right-6 w-[min(390px,calc(100vw-24px))] h-[min(540px,calc(100dvh-90px))] bg-ivory border border-line rounded-lg shadow-panel flex flex-col overflow-hidden ${
        hasActiveChat ? "" : "md:top-auto md:bottom-6"
      }`}
    >
      {/* Header */}
      <div className="flex items-center justify-between bg-ink p-4 text-ivory">
        <div className="flex items-center gap-3">
          <BotIcon size={34} />
          <h3 className="text-base font-bold tracking-tight">Arthur AI</h3>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={handleClearChat}
            title="Clear assistant history"
            className="icon-button text-line hover:text-red-300 hover:bg-ivory/10"
          >
            <Trash2 className="w-4 h-4" />
          </button>
          <button
            onClick={() => onToggle(false)}
            title="Close assistant"
            className="icon-button text-line hover:text-ivory hover:bg-ivory/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
        {messages.map((m) => (
          <div
            key={m.id}
            className={`flex gap-2.5 ${m.sender === "user" ? "justify-end" : "justify-start"}`}
          >
            {m.sender === "ai" && (
              <div className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-md bg-ink">
                <BotIcon size={22} />
              </div>
            )}

            <div
              className={`max-w-[82%] px-3.5 py-2.5 rounded-lg text-sm leading-relaxed break-words ${
                m.sender === "user"
                  ? "bg-ink text-ivory rounded-br-sm"
                  : "bg-surface text-ink border border-line rounded-bl-none"
              }`}
            >
              <div>{formatText(m.text)}</div>

              {/* Render Friend List Cards if available */}
              {m.friendsData && m.friendsData.length > 0 && (
                <div className="mt-2.5 pt-2 border-t border-line space-y-1.5">
                  {m.friendsData.map((f) => (
                    <div key={f._id} className="flex items-center justify-between bg-ivory p-1.5 rounded-lg border border-line">
                      <div className="flex items-center gap-2">
                        <img src={f.avatar} alt={f.username} className="w-6 h-6 rounded-full" />
                        <span className="text-xs font-semibold text-ink">{f.username}</span>
                      </div>
                      <span className={`text-xs font-medium px-1.5 py-0.5 rounded ${f.isOnline ? "bg-success-light text-success" : "bg-surface text-muted"}`}>
                        {f.isOnline ? "Online" : "Offline"}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Clickable Supporting Evidence (Jump directly to message in chat) */}
              {m.supportingMessages && m.supportingMessages.length > 0 && (
                <div className="mt-2.5 pt-2 border-t border-line space-y-1">
                  <p className="text-[11px] font-semibold text-muted uppercase tracking-wide">
                    Supporting messages
                  </p>
                  {m.supportingMessages.map((src) => (
                    <button
                      key={src.messageId}
                      type="button"
                      onClick={() => onJumpToMessage?.(src)}
                      className="w-full text-left px-2.5 py-1.5 rounded-md bg-ivory hover:bg-accent-light border border-line text-xs transition-colors cursor-pointer block"
                    >
                      <span className="font-semibold text-accent-dark">{src.senderName}: </span>
                      <span className="text-ink truncate">{src.message}</span>
                    </button>
                  ))}
                </div>
              )}

              <span className="block text-xs opacity-75 mt-1 text-right">{m.timestamp}</span>
            </div>
          </div>
        ))}

        {loading && (
          <div className="flex gap-2.5 justify-start">
            <div className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-md bg-ink">
              <BotIcon size={22} />
            </div>
            <div className="bg-surface border border-line text-muted text-xs px-3.5 py-2.5 rounded-lg rounded-bl-none flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-accent-dark" />
              <span>Thinking…</span>
            </div>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Quick Suggestion Chips */}
      <div className="flex flex-wrap gap-1.5 border-t border-line bg-ivory p-2.5">
        <button
          onClick={() => handleSend("Show my friends")}
          className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs font-semibold hover:bg-surface"
        >
          <Users className="w-3 h-3" /> Friends
        </button>
        <button
          disabled={!hasActiveChat}
          onClick={() => handleSend("Summarize active chat")}
          className="disabled:hidden inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs font-semibold hover:bg-surface"
        >
          <FileText className="w-3 h-3" /> Summarize
        </button>
        <button
          onClick={() => handleSend("What can you do?")}
          className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1.5 text-xs font-semibold hover:bg-surface"
        >
          <HelpCircle className="w-3 h-3" /> Help
        </button>
      </div>

      {/* Input Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend();
        }}
        className="p-3 bg-surface border-t border-line flex items-center gap-2"
      >
        <input
          type="text"
          value={inputPrompt}
          onChange={(e) => setInputPrompt(e.target.value)}
          placeholder="Ask Arthur AI…"
          aria-label="Ask Arthur AI"
          className="min-w-0 flex-1 bg-ivory border border-line focus:border-accent rounded-lg px-3 py-2 text-sm text-ink placeholder-muted focus:outline-none transition-colors"
        />
        <button
          type="submit"
          aria-label="Send prompt"
          disabled={!inputPrompt.trim() || loading}
          className="p-2 bg-accent hover:bg-accent-dark disabled:opacity-50 text-ivory rounded-lg transition-all shadow-sm cursor-pointer"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </aside>
  );
};

export default AiChatWidget;
