import Dialog from "../Dialog";
import React, { useState } from "react";
import { Search, UserPlus, X, Check, Loader2 } from "lucide-react";
import { searchUsersApi, sendFriendRequestApi } from "../../services/authservice";

const AddFriendModal = ({ onClose }) => {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [loading, setLoading] = useState(false);
  const [requestedIds, setRequestedIds] = useState([]);
  const [message, setMessage] = useState("");

  const handleSearch = async (e) => {
    e.preventDefault();
    if (!query.trim()) return;

    try {
      setLoading(true);
      setMessage("");
      const data = await searchUsersApi(query);
      setResults(data);
      if (data.length === 0) setMessage("No users found matching your search.");
    } catch (err) {
      setMessage("Failed to search users.");
    } finally {
      setLoading(false);
    }
  };

  const handleSendRequest = async (userId) => {
    try {
      await sendFriendRequestApi(userId);
      setRequestedIds((prev) => [...prev, userId]);
    } catch (err) {
      alert(err.response?.data?.message || "Failed to send request");
    }
  };

  return (
    <Dialog label="Add a friend" onClose={onClose} className="max-w-md">
      <div className="p-5 sm:p-6 space-y-5">

        {/* Modal Header */}
        <div className="flex items-center justify-between">
          <h3 className="text-2xl font-bold tracking-tight text-ink flex items-center gap-2 min-w-0 break-all">
            <UserPlus className="w-4 h-4 text-accent-dark" /> Add a friend
          </h3>
          <button onClick={onClose} aria-label="Close" className="p-1 text-muted hover:text-ink rounded-lg transition-colors cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search Bar */}
        <form onSubmit={handleSearch} className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
          <input
            type="text"
            placeholder="Name or email"
            aria-label="Name or email"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="w-full pl-10 pr-24 py-3 rounded-lg field text-sm focus:ring-2 focus:ring-accent/20"
          />
          <button
            type="submit"
            disabled={loading}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 px-3 py-2 bg-accent hover:bg-accent-dark text-ivory text-sm font-medium rounded-lg transition-colors cursor-pointer disabled:opacity-50"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Search"}
          </button>
        </form>

        {/* Status Message */}
        {message && <p className="text-sm text-muted text-center py-2">{message}</p>}

        {/* Results List */}
        <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1">
          {results.map((u) => {
            const isSent = requestedIds.includes(u._id);
            return (
              <div key={u._id} className="flex items-center justify-between p-2.5 rounded-lg bg-surface border border-line">
                <div className="flex min-w-0 items-center gap-2.5 pr-2">
                  <img src={u.avatar} alt="" className="w-8 h-8 shrink-0 rounded-full border border-line" />
                  <div className="min-w-0 truncate">
                    <h4 className="text-sm font-medium text-ink truncate">{u.username}</h4>
                    {u.email && <p className="text-xs text-muted truncate">{u.email}</p>}
                  </div>
                </div>

                <button
                  onClick={() => handleSendRequest(u._id)}
                  disabled={isSent}
                  className={`shrink-0 px-2.5 py-2 rounded-lg text-sm font-medium transition-all flex items-center gap-1 cursor-pointer ${
                    isSent
                      ? "bg-success-light text-success border border-success/20 cursor-default"
                      : "bg-accent hover:bg-accent-dark text-ivory shadow-sm"
                  }`}
                >
                  {isSent ? (
                    <>
                      <Check className="w-3.5 h-3.5" /> Sent
                    </>
                  ) : (
                    <>
                      <UserPlus className="w-3.5 h-3.5" /> Add
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>

      </div>
    </Dialog>
  );
};

export default AddFriendModal;
