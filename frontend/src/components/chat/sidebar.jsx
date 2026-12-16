import React, { useState } from "react";
import { Check, Inbox, LogOut, Search, Settings, ShieldCheck, UserMinus, UserPlus, Users, X } from "lucide-react";
import { AssistantButton } from "./ArthurAI";
import Brand from "../Brand";

function Avatar({ person }) {
  return (
    <span className="relative shrink-0">
      <img src={person.avatar} alt="" className="size-11 rounded-full bg-surface object-cover" />
      <span className={`absolute bottom-0 right-0 size-3 rounded-full border-2 border-ivory ${person.isOnline ? "bg-emerald-500" : "bg-outline"}`} />
    </span>
  );
}

export default function Sidebar({
  user, friends, friendRequests, activeChat, typingUsers = {}, unreadCounts = {},
  onSelectChat, onAcceptRequest, onRejectRequest, onRemoveFriend, onOpenAddFriend, onOpenProfile,
  onLogout, onToggleAi, isAiOpen,
}) {
  const [tab, setTab] = useState("friends");
  const [query, setQuery] = useState("");
  const visibleFriends = friends.filter((friend) =>
    friend.username.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <aside className="flex h-full w-full flex-col border-r border-line bg-ivory">
      <header className="flex items-center justify-between bg-ink px-5 py-4">
        <Brand />
        <div className="flex items-center gap-2">
          {!activeChat && (
            <div className="md:hidden">
              <AssistantButton onClick={onToggleAi} isOpen={isAiOpen} />
            </div>
          )}
          <button className="icon-button bg-ivory/10 text-ivory hover:bg-ivory/20 hover:text-ivory" title="Add friend" onClick={onOpenAddFriend}>
            <UserPlus size={19} />
          </button>
        </div>
      </header>

      <nav className="flex gap-6 border-b border-line px-5" aria-label="Contacts">
        {["friends", "requests"].map((key) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            aria-pressed={tab === key}
            className={`flex gap-2 items-center border-b-2 py-3 text-sm font-semibold ${tab === key ? "border-accent text-accent-dark" : "border-transparent text-muted hover:text-ink"}`}
          >
            {key === "friends" ? (
              <>Friends <span className="text-xs">{friends.length}</span></>
            ) : (
              <>Requests {friendRequests.length > 0 && (
                <span className="rounded-full bg-accent px-1.5 text-xs text-ivory">{friendRequests.length}</span>
              )}</>
            )}
          </button>
        ))}
      </nav>

      {tab === "friends" && friends.length > 0 && (
        <div className="mx-4 mt-4 flex items-center gap-2.5 rounded-lg bg-surface px-3 text-muted focus-within:ring-1 focus-within:ring-accent">
          <Search size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="min-w-0 flex-1 bg-transparent py-3 text-sm text-ink outline-none"
            placeholder="Search friends"
            aria-label="Search friends"
          />
          {query && <button aria-label="Clear search" onClick={() => setQuery("")}><X size={16} /></button>}
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-3">
        {tab === "friends" ? (
          visibleFriends.length === 0 ? (
            <div className="px-3 py-12 text-center text-sm text-muted">
              <Users size={26} className="mx-auto mb-3 text-success" />
              {query ? "No friends found." : "Your friends will appear here."}
              <button onClick={onOpenAddFriend} className="mx-auto mt-4 flex items-center gap-2 font-semibold text-accent-dark">
                <UserPlus size={16} /> Add a friend
              </button>
            </div>
          ) : visibleFriends.map((friend) => {
            const selected = activeChat?._id === friend._id;
            const count = unreadCounts[friend._id] || 0;
            return (
              <div key={friend._id} className={`group flex items-center rounded-lg pr-2 ${selected ? "bg-accent-light" : "hover:bg-surface"}`}>
                <button
                  className="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-3 py-3.5 text-left"
                  onClick={() => onSelectChat(friend)}
                  aria-current={selected}
                >
                  <Avatar person={friend} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-semibold">{friend.username}</span>
                    <span className="text-[13px] text-muted">
                      {typingUsers[friend._id] ? <span className="text-accent-dark">Typing…</span> :
                        friend.isOnline ? <span className="text-success">Online</span> : "Offline"}
                    </span>
                  </span>
                  {!selected && count > 0 && (
                    <span className="rounded-full bg-accent px-2 py-1 text-xs font-semibold text-ivory" aria-label={`${count} unread messages`}>
                      {count > 99 ? "99+" : count}
                    </span>
                  )}
                </button>
                <button
                  title={`Remove ${friend.username} from friends`}
                  onClick={() => {
                    if (window.confirm(`Unfriend ${friend.username}?`)) onRemoveFriend(friend._id);
                  }}
                  className="icon-button md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 [@media(hover:none)]:opacity-100"
                >
                  <UserMinus size={16} />
                </button>
              </div>
            );
          })
        ) : friendRequests.length === 0 ? (
          <div className="py-12 text-center text-sm text-muted">
            <Inbox size={26} className="mx-auto mb-3 text-success" /> No pending requests.
          </div>
        ) : friendRequests.map(({ _id, sender }) => sender && (
          <div key={_id} className="flex items-center gap-2.5 p-3">
            <img src={sender.avatar} alt="" className="size-10 rounded-full bg-surface object-cover" />
            <span className="flex-1 truncate text-sm font-semibold">{sender.username}</span>
            <button onClick={() => onAcceptRequest(sender._id)} className="action action-primary px-3 py-2">
              <Check size={15} /> Accept
            </button>
            <button
              onClick={() => onRejectRequest && onRejectRequest(sender._id)}
              title={`Reject ${sender.username}`}
              aria-label={`Reject ${sender.username}`}
              className="icon-button border border-line text-muted hover:text-red-600 hover:border-red-300"
            >
              <X size={16} />
            </button>
          </div>
        ))}
      </div>

      <footer className="flex items-center border-t border-line p-4">
        <button onClick={onOpenProfile} className="flex min-w-0 flex-1 items-center gap-3 text-left" title="My profile">
          <img src={user.avatar} alt="" className="size-10 rounded-full bg-surface object-cover" />
          <span className="min-w-0">
            <span className="block truncate text-sm font-semibold">{user.username}</span>
            <span className="block truncate text-xs text-muted">{user.isGuest ? "Guest account" : user.email}</span>
          </span>
        </button>
        <button className="icon-button" title="Profile settings" onClick={onOpenProfile}><Settings size={17} /></button>
        <a className="icon-button" title="Admin" href="/admin"><ShieldCheck size={18} /></a>
        <button className="icon-button" title="Sign out" onClick={onLogout}><LogOut size={17} /></button>
      </footer>
    </aside>
  );
}
