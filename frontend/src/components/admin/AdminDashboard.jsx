import React, { useState, useEffect } from "react";
import { BarChart3, Users, UserCheck, AlertTriangle, MessageSquare, Trash2, Ban, Link, Unlink, LogOut, Key, ArrowRight, Search, RotateCcw } from "lucide-react";
import Brand from "../Brand";
import AuthLayout from "../accounts/AuthLayout";
import API from "../../services/api";

const AdminDashboard = () => {
  const [isAdminLoggedIn, setIsAdminLoggedIn] = useState(
    !!localStorage.getItem("adminToken")
  );
  const [adminKey, setAdminKey] = useState("");
  const [loginError, setLoginError] = useState("");

  const [activeTab, setActiveTab] = useState("overview"); // "overview", "users", "banned", "friendships", "reports"
  const [stats, setStats] = useState({ totalUsers: 0, onlineUsers: 0, bannedUsers: 0, totalMessages: 0, pendingReports: 0 });
  const [users, setUsers] = useState([]);
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(false);
  const [userFilter, setUserFilter] = useState("all"); // "all", "active", "banned", "guest"
  const [userSearch, setUserSearch] = useState("");

  // Friendship link state
  const [userA, setUserA] = useState("");
  const [userB, setUserB] = useState("");

  // Handle Admin Passkey Login
  const handleAdminLogin = async (e) => {
    e.preventDefault();
    try {
      setLoginError("");
      const res = await API.post("/admin/login", { key: adminKey });
      localStorage.setItem("adminToken", res.data.token);
      setIsAdminLoggedIn(true);
      fetchAdminData();
    } catch (err) {
      setLoginError(err.response?.data?.message || "Invalid Admin Passkey");
    }
  };

  const handleAdminLogout = () => {
    localStorage.removeItem("adminToken");
    setIsAdminLoggedIn(false);
    window.location.href = "/";
  };

  // Fetch admin dashboard data
  const fetchAdminData = async () => {
    try {
      setLoading(true);
      const [statsRes, usersRes, reportsRes] = await Promise.all([
        API.get("/admin/stats"),
        API.get("/admin/users"),
        API.get("/admin/reports"),
      ]);
      setStats(statsRes.data);
      setUsers(usersRes.data);
      setReports(reportsRes.data);
    } catch (err) {
      console.error("Failed to load admin data:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAdminLoggedIn) {
      fetchAdminData();
    }
  }, [isAdminLoggedIn]);

  // Toggle Ban User
  const handleToggleBan = async (userId) => {
    try {
      const res = await API.post(`/admin/ban/${userId}`);
      alert(res.data.message);
      fetchAdminData();
    } catch (err) {
      alert("Failed to change ban status");
    }
  };

  // Delete User
  const handleDeleteUser = async (userId, username) => {
    if (!window.confirm(`Are you sure you want to permanently delete ${username}?`)) return;
    try {
      await API.delete(`/admin/user/${userId}`);
      alert(`User ${username} deleted permanently`);
      fetchAdminData();
    } catch (err) {
      alert("Failed to delete user");
    }
  };

  // Break Friendship
  const handleRemoveFriendship = async (userAId, userBId) => {
    try {
      await API.post("/admin/friendship/remove", { userAId, userBId });
      alert("Friendship broken successfully");
      fetchAdminData();
    } catch (err) {
      alert("Failed to remove friendship");
    }
  };

  // Force Add Friendship
  const handleAddFriendship = async (e) => {
    e.preventDefault();
    if (!userA || !userB || userA === userB) {
      alert("Select two different users to connect");
      return;
    }
    try {
      await API.post("/admin/friendship/add", { userAId: userA, userBId: userB });
      alert("Friendship linked successfully!");
      setUserA("");
      setUserB("");
      fetchAdminData();
    } catch (err) {
      alert("Failed to link friendship");
    }
  };

  if (!isAdminLoggedIn) {
    return (
      <AuthLayout>
        <h1>Arthur admin</h1>
        <p className="auth-description">Enter your passkey to manage the community.</p>
        <form onSubmit={handleAdminLogin} className="auth-form">
          <label>
            Admin passkey
            <span className="auth-field">
              <Key size={18} />
              <input
                required
                type="password"
                className="field"
                placeholder="Enter your passkey"
                value={adminKey}
                onChange={(e) => setAdminKey(e.target.value)}
              />
            </span>
          </label>
          {loginError && <p role="alert" className="alert">{loginError}</p>}
          <button className="action action-primary">
            Open dashboard <ArrowRight size={18} />
          </button>
          <a href="/" className="text-center font-medium text-sm text-accent-dark">Back to chat</a>
        </form>
      </AuthLayout>
    );
  }

  const bannedUsersList = users.filter((u) => u.isBanned);

  const filteredUsers = users.filter((u) => {
    const matchesFilter =
      userFilter === "all" ||
      (userFilter === "banned" && u.isBanned) ||
      (userFilter === "active" && !u.isBanned) ||
      (userFilter === "guest" && u.isGuest);

    const query = userSearch.trim().toLowerCase();
    const matchesSearch =
      !query ||
      u.username?.toLowerCase().includes(query) ||
      u.email?.toLowerCase().includes(query);

    return matchesFilter && matchesSearch;
  });

  const tabs = [
    ["overview", "Overview", BarChart3],
    ["users", "Users", Users],
    ["banned", `Banned (${bannedUsersList.length})`, Ban],
    ["friendships", "Friendships", Link],
    ["reports", "Reports", AlertTriangle],
  ];

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="bg-ivory border-b border-line">
        <div className="bg-ink text-ivory">
          <div className="flex max-w-7xl mx-auto items-center justify-between px-4 sm:px-6 py-4">
            <div className="flex items-center gap-4">
              <Brand />
              <span className="hidden sm:inline-block text-sm text-line border-l border-ivory/20 pl-4">Administration</span>
            </div>
            <div className="flex items-center gap-3">
              <a href="/" className="text-sm font-medium hover:underline">Back to chat</a>
              <button onClick={handleAdminLogout} title="Sign out" className="icon-button text-ivory hover:bg-ivory/10 hover:text-ivory"><LogOut size={18} /></button>
            </div>
          </div>
        </div>
        <nav className="flex gap-5 sm:gap-9 px-4 sm:px-6 mx-auto max-w-7xl overflow-x-auto">
          {tabs.map(([key, label, Icon]) => (
            <button
              key={key}
              aria-pressed={activeTab === key}
              onClick={() => setActiveTab(key)}
              className={`flex items-center gap-2 text-sm font-semibold py-3 border-b-2 ${
                activeTab === key ? "border-accent text-accent-dark" : "border-transparent text-muted hover:text-ink"
              }`}
            >
              <Icon size={17} /> {label}
            </button>
          ))}
        </nav>
      </header>

      {/* Tab Contents */}
      <div className="px-4 py-7 sm:p-6 max-w-7xl w-full mx-auto space-y-6">
        <h1 className="text-3xl tracking-tight font-bold">{tabs.find(([key]) => key === activeTab)[1]}</h1>
        {loading && <p role="status" className="text-muted">Refreshing…</p>}

        {/* OVERVIEW TAB */}
        {activeTab === "overview" && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-5 bg-ivory rounded-lg border border-line flex items-center gap-4">
                <div className="p-3 bg-accent-light text-accent-dark rounded-lg border border-accent/20">
                  <Users className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-sm text-muted">Total Registered Users</p>
                  <h3 className="text-2xl font-bold text-ink">{stats.totalUsers}</h3>
                </div>
              </div>

              <div className="p-5 bg-ivory rounded-lg border border-line flex items-center gap-4">
                <div className="p-3 bg-success-light text-success rounded-lg border border-success/20">
                  <UserCheck className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-sm text-muted">Currently Online</p>
                  <h3 className="text-2xl font-bold text-success">{stats.onlineUsers}</h3>
                </div>
              </div>

              <div className="p-5 bg-ivory rounded-lg border border-line flex items-center gap-4">
                <div className="p-3 bg-accent-light text-accent-dark rounded-lg border border-accent/20">
                  <MessageSquare className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-sm text-muted">Total Messages Sent</p>
                  <h3 className="text-2xl font-bold text-ink">{stats.totalMessages}</h3>
                </div>
              </div>

              <div className="p-5 bg-ivory rounded-lg border border-line flex items-center gap-4">
                <div className="p-3 bg-amber-500/10 text-amber-800 rounded-lg border border-amber-500/20">
                  <AlertTriangle className="w-6 h-6" />
                </div>
                <div>
                  <p className="text-sm text-muted">Flagged Reports</p>
                  <h3 className="text-2xl font-bold text-amber-800">{stats.pendingReports}</h3>
                </div>
              </div>
            </div>

            {/* Quick Actions Card */}
            <div className="p-6 bg-ivory rounded-lg border border-line space-y-3">
              <h3 className="text-sm font-bold text-ink">Quick actions</h3>
              <p className="text-sm text-muted">Review accounts, manage banned users, and inspect connections.</p>
              <div className="flex flex-wrap gap-3 pt-2">
                <button onClick={() => setActiveTab("users")} className="px-4 py-2 bg-accent hover:bg-accent-dark text-ivory rounded-lg text-sm font-semibold">
                  Manage users
                </button>
                <button onClick={() => setActiveTab("banned")} className="px-4 py-2 bg-rose-50 hover:bg-rose-100 text-red-700 rounded-lg text-sm font-semibold border border-rose-500/30">
                  Review banned ({stats.bannedUsers ?? bannedUsersList.length})
                </button>
                <button onClick={() => setActiveTab("friendships")} className="px-4 py-2 bg-surface hover:bg-accent-light text-ink rounded-lg text-sm font-semibold border border-line">
                  Manage friendships
                </button>
              </div>
            </div>
          </div>
        )}

        {/* USERS MANAGEMENT TAB */}
        {activeTab === "users" && (
          <div className="bg-ivory rounded-lg border border-line overflow-hidden">
            <div className="p-4 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                {[
                  ["all", `All (${users.length})`],
                  ["active", `Active (${users.length - bannedUsersList.length})`],
                  ["banned", `Banned (${bannedUsersList.length})`],
                  ["guest", `Guest (${users.filter((u) => u.isGuest).length})`],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    onClick={() => setUserFilter(key)}
                    className={`px-3 py-1 rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                      userFilter === key
                        ? "bg-ink text-ivory border-ink"
                        : "bg-surface text-muted border-line hover:text-ink"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Search user or email..."
                  className="w-full pl-9 pr-3 py-1.5 text-sm field rounded-lg"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-paper text-muted border-b border-line">
                    <th className="p-3.5">User</th>
                    <th className="p-3.5">Type</th>
                    <th className="p-3.5">Status</th>
                    <th className="p-3.5">Friends Count</th>
                    <th className="p-3.5">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="p-8 text-center text-muted">
                        No users match the current filter.
                      </td>
                    </tr>
                  ) : filteredUsers.map((u) => (
                    <tr key={u._id} className="hover:bg-surface transition-colors">
                      <td className="p-3.5 flex items-center gap-3">
                        <img src={u.avatar} alt="avatar" className="w-8 h-8 rounded-full border border-line" />
                        <div>
                          <p className="font-semibold text-ink truncate">{u.username}</p>
                          <p className="text-xs text-muted truncate">{u.email || "Guest Account"}</p>
                        </div>
                      </td>
                      <td className="p-3.5">
                        {u.isGuest ? (
                          <span className="px-2 py-0.5 rounded text-xs bg-amber-500/10 text-amber-800 border border-amber-500/20 font-medium">
                            Guest
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-xs bg-accent-light text-accent-dark border border-accent/20 font-medium">
                            Verified User
                          </span>
                        )}
                      </td>
                      <td className="p-3.5">
                        {u.isBanned ? (
                          <div className="space-y-0.5">
                            <span className="inline-block px-2 py-0.5 rounded text-xs bg-rose-500/10 text-red-700 border border-rose-500/20 font-semibold">
                              Banned
                            </span>
                            {u.bannedAt && (
                              <p className="text-[11px] text-muted">
                                {new Date(u.bannedAt).toLocaleDateString()}
                              </p>
                            )}
                          </div>
                        ) : u.isOnline ? (
                          <span className="text-success font-medium flex items-center gap-1">
                            <span className="w-2 h-2 rounded-full bg-success animate-pulse" /> Online
                          </span>
                        ) : (
                          <span className="text-muted">Offline</span>
                        )}
                      </td>
                      <td className="p-3.5 font-medium text-ink">
                        {u.friends ? u.friends.length : 0} Friends
                      </td>
                      <td className="p-3.5 flex items-center gap-2">
                        <button
                          onClick={() => handleToggleBan(u._id)}
                          title={u.isBanned ? "Unban and restore user access from where they left off" : "Ban user and disconnect active sessions"}
                          className={`px-3 py-1 rounded-lg text-sm font-semibold flex items-center gap-1 cursor-pointer transition-colors ${
                            u.isBanned
                              ? "bg-success-light text-success border border-success/30 hover:bg-success-light"
                              : "bg-amber-600/20 text-amber-800 border border-amber-500/30 hover:bg-amber-600/30"
                          }`}
                        >
                          {u.isBanned ? <RotateCcw className="w-3.5 h-3.5" /> : <Ban className="w-3.5 h-3.5" />}
                          {u.isBanned ? "Unban" : "Ban"}
                        </button>

                        <button
                          onClick={() => handleDeleteUser(u._id, u.username)}
                          className="px-3 py-1 rounded-lg text-sm font-semibold bg-rose-50 text-red-700 border border-rose-500/30 hover:bg-rose-100 transition-colors cursor-pointer flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* BANNED ACCOUNTS REVIEW TAB */}
        {activeTab === "banned" && (
          <div className="bg-ivory rounded-lg border border-line overflow-hidden">
            <div className="p-4 border-b border-line flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-ink">Banned accounts review</h3>
                <p className="text-xs text-muted">
                  Banned users are blocked from signing in or messaging. Unbanning restores their friends, rooms, and chats from where they left off.
                </p>
              </div>
              <span className="text-sm font-semibold text-red-700">
                {bannedUsersList.length} Banned
              </span>
            </div>

            {bannedUsersList.length === 0 ? (
              <div className="p-10 text-center text-sm text-muted">
                No banned accounts right now.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-sm">
                  <thead>
                    <tr className="bg-paper text-muted border-b border-line">
                      <th className="p-3.5">User</th>
                      <th className="p-3.5">Type</th>
                      <th className="p-3.5">Banned On</th>
                      <th className="p-3.5">Preserved State</th>
                      <th className="p-3.5">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {bannedUsersList.map((u) => (
                      <tr key={u._id} className="hover:bg-surface transition-colors">
                        <td className="p-3.5 flex items-center gap-3">
                          <img src={u.avatar} alt="avatar" className="w-8 h-8 rounded-full border border-line" />
                          <div>
                            <p className="font-semibold text-ink truncate">{u.username}</p>
                            <p className="text-xs text-muted truncate">{u.email || "Guest Account"}</p>
                          </div>
                        </td>
                        <td className="p-3.5">
                          <span className="px-2 py-0.5 rounded text-xs bg-rose-500/10 text-red-700 border border-rose-500/20 font-medium">
                            {u.isGuest ? "Guest" : "Verified User"}
                          </span>
                        </td>
                        <td className="p-3.5 text-xs text-muted">
                          {u.bannedAt ? new Date(u.bannedAt).toLocaleString() : "Banned"}
                        </td>
                        <td className="p-3.5 text-xs font-medium text-ink">
                          {u.friends ? u.friends.length : 0} Friends preserved
                        </td>
                        <td className="p-3.5 flex items-center gap-2">
                          <button
                            onClick={() => handleToggleBan(u._id)}
                            className="px-3 py-1 rounded-lg text-sm font-semibold flex items-center gap-1.5 cursor-pointer bg-success-light text-success border border-success/30 hover:opacity-90 transition-opacity"
                          >
                            <RotateCcw className="w-3.5 h-3.5" /> Unban & Restore
                          </button>
                          <button
                            onClick={() => handleDeleteUser(u._id, u.username)}
                            className="px-3 py-1 rounded-lg text-sm font-semibold bg-rose-50 text-red-700 border border-rose-500/30 hover:bg-rose-100 transition-colors cursor-pointer flex items-center gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" /> Delete
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* FRIENDSHIPS GRAPH TAB */}
        {activeTab === "friendships" && (
          <div className="space-y-6">
            {/* Force Link Friendship Box */}
            <div className="p-6 bg-ivory rounded-lg border border-line space-y-4">
              <h3 className="text-sm font-bold text-ink flex items-center gap-2">
                <Link className="w-4 h-4 text-accent-dark" /> Connect two users
              </h3>
              <form onSubmit={handleAddFriendship} className="flex flex-col sm:flex-row items-center gap-3">
                <select
                  value={userA}
                  onChange={(e) => setUserA(e.target.value)}
                  className="w-full sm:w-1/3 py-2.5 px-3 rounded-lg field text-sm"
                >
                  <option value="">Select User 1...</option>
                  {users.map((u) => (
                    <option key={u._id} value={u._id}>
                      {u.username} ({u.email || "Guest"})
                    </option>
                  ))}
                </select>

                <span className="text-muted font-bold">⇄</span>

                <select
                  value={userB}
                  onChange={(e) => setUserB(e.target.value)}
                  className="w-full sm:w-1/3 py-2.5 px-3 rounded-lg field text-sm"
                >
                  <option value="">Select User 2...</option>
                  {users.map((u) => (
                    <option key={u._id} value={u._id}>
                      {u.username} ({u.email || "Guest"})
                    </option>
                  ))}
                </select>

                <button
                  type="submit"
                  className="w-full sm:w-auto py-2.5 px-5 bg-accent hover:bg-accent-dark text-ivory rounded-lg text-sm font-semibold cursor-pointer shadow-sm"
                >
                  Link as Friends
                </button>
              </form>
            </div>

            {/* Existing Friendships List */}
            <div className="bg-ivory rounded-lg border border-line p-6 space-y-4">
              <h3 className="text-sm font-bold text-ink">Current friendships</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {users.flatMap((u) =>
                  (u.friends || []).map((f) => {
                    if (u._id >= f._id) return null; // Avoid duplicate bidirectional rendering
                    return (
                      <div key={`${u._id}-${f._id}`} className="p-3.5 bg-surface rounded-lg border border-line flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <img src={u.avatar} alt="avatar" className="w-8 h-8 rounded-full" />
                          <div>
                            <p className="text-sm font-bold text-ink">{u.username}</p>
                            <p className="text-xs text-muted">{u.email || "Guest"}</p>
                          </div>
                          <span className="text-accent-dark font-bold text-sm mx-1">–</span>
                          <div>
                            <p className="text-sm font-bold text-ink">{f.username}</p>
                            <p className="text-xs text-muted">{f.email || "Guest"}</p>
                          </div>
                        </div>

                        <button
                          onClick={() => handleRemoveFriendship(u._id, f._id)}
                          title="Break Friendship"
                          className="p-1.5 text-red-700 hover:bg-rose-500/10 rounded-lg border border-rose-500/20 transition-colors cursor-pointer"
                        >
                          <Unlink className="w-4 h-4" />
                        </button>
                      </div>
                    );
                  })
                ).filter(Boolean)}
              </div>
            </div>
          </div>
        )}

        {/* REPORTS TAB */}
        {activeTab === "reports" && (
          <div className="bg-ivory rounded-lg border border-line overflow-hidden">
            <div className="p-4 border-b border-line flex items-center justify-between">
              <h3 className="text-sm font-bold text-ink">User reports</h3>
              <span className="text-sm text-muted">Total: {reports.length} Reports</span>
            </div>

            <div className="p-4 space-y-3">
              {reports.length === 0 ? (
                <div className="text-center py-10 text-sm text-muted">No user reports submitted.</div>
              ) : (
                reports.map((r) => (
                  <div key={r._id} className="p-4 bg-surface rounded-lg border border-line flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="px-2 py-0.5 rounded text-xs bg-rose-500/10 text-red-700 border border-rose-500/20 font-bold">
                          {r.reason}
                        </span>
                        <span className="text-sm text-muted">
                          Reported by <strong className="text-ink">{r.reporter?.username}</strong>
                        </span>
                      </div>
                      <p className="text-sm text-ink">
                        Target User: <strong className="text-amber-800">{r.reportedUser?.username}</strong> ({r.reportedUser?.email || "Guest"})
                      </p>
                      {r.details && <p className="text-sm text-muted italic">"{r.details}"</p>}
                    </div>

                    <button
                      onClick={() => handleToggleBan(r.reportedUser?._id)}
                      className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors cursor-pointer flex items-center gap-1.5 border ${
                        r.reportedUser?.isBanned
                          ? "bg-success-light text-success border-success/30 hover:opacity-90"
                          : "bg-rose-50 hover:bg-rose-100 text-red-700 border-rose-500/30"
                      }`}
                    >
                      {r.reportedUser?.isBanned ? <RotateCcw className="w-3.5 h-3.5" /> : <Ban className="w-3.5 h-3.5" />}
                      {r.reportedUser?.isBanned ? "Unban User" : "Ban Reported User"}
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

      </div>
    </div>
  );
};

export default AdminDashboard;
