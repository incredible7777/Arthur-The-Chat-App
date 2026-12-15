import Dialog from "../Dialog";
import React, { useState } from "react";
import { X, Camera, User, Mail, Check, Save, RotateCw, Users } from "lucide-react";
import API from "../../services/api";

const PRESET_AVATARS = [
  "https://api.dicebear.com/7.x/avataaars/svg?seed=Felix",
  "https://api.dicebear.com/7.x/avataaars/svg?seed=Aneka",
  "https://api.dicebear.com/7.x/bottts/svg?seed=Robot1",
  "https://api.dicebear.com/7.x/bottts/svg?seed=CyberTech",
  "https://api.dicebear.com/7.x/fun-emoji/svg?seed=CoolEmoji",
  "https://api.dicebear.com/7.x/pixel-art/svg?seed=PixelMaster",
];

const ProfileModal = ({ user, friends = [], isSelf = true, onUpdateUser, onClose }) => {
  const [username, setUsername] = useState(user?.username || "");
  const [avatar, setAvatar] = useState(user?.avatar || "");
  const [customAvatarInput, setCustomAvatarInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [successMsg, setSuccessMsg] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [activeTab, setActiveTab] = useState("profile"); // "profile" | "friends"

  // Handle uploading base64 photo for DP
  const handleFileUpload = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      setErrorMsg("Image size must be smaller than 5MB");
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      setAvatar(reader.result);
      setErrorMsg("");
    };
    reader.readAsDataURL(file);
  };

  // Handle Save Profile
  const handleSaveProfile = async (e) => {
    e.preventDefault();
    if (!username.trim()) {
      setErrorMsg("Username cannot be empty");
      return;
    }

    try {
      setLoading(true);
      setErrorMsg("");
      setSuccessMsg("");

      const targetAvatar = customAvatarInput.trim() || avatar;
      const res = await API.put("/user/profile", {
        username: username.trim(),
        avatar: targetAvatar,
      });

      if (onUpdateUser) {
        onUpdateUser(res.data.user);
      }

      setSuccessMsg("Profile updated successfully!");
      setTimeout(() => setSuccessMsg(""), 3000);
    } catch (err) {
      setErrorMsg(err.response?.data?.message || "Failed to update profile");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog label="Profile" onClose={onClose} className="max-w-lg">
      <div className="overflow-hidden flex flex-col max-h-[90dvh]">

        {/* Profile banner */}
        <div className="relative h-24 shrink-0 bg-ink p-5 flex justify-between items-start">
          <div className="text-ivory text-sm font-semibold">
            {isSelf ? "My profile" : "Friend profile"}
          </div>

          <button
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-md bg-ivory/10 text-ivory hover:bg-ivory/20 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Profile Avatar Overlay */}
        <div className="relative px-3 sm:px-6 -mt-6 sm:-mt-8 flex justify-between items-end mb-4">
          <div className="relative group">
            <img
              src={avatar || user?.avatar}
              alt={username}
              className="size-20 sm:size-24 rounded-full border-4 border-ivory bg-surface object-cover shadow-sm"
            />
            {isSelf && (
              <label className="focus-within:ring-2 focus-within:ring-accent-dark absolute bottom-0 right-0 p-2 bg-accent hover:bg-accent-dark text-ivory rounded-full border border-line cursor-pointer shadow-sm transition-colors">
                <Camera className="w-4 h-4" />
                <input aria-label="Upload photo" type="file" accept="image/*" className="sr-only" onChange={handleFileUpload} />
              </label>
            )}
          </div>

          <div className="min-w-0 flex-1 pl-4 pb-1">
            <h2 className="truncate text-xl font-bold">{user.username}</h2>
            <p className="text-sm text-success">{isSelf || user.isOnline ? "Online" : "Offline"}</p>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-line px-3 sm:px-6">
          <button
            onClick={() => setActiveTab("profile")}
            className={`py-2.5 px-2 sm:px-4 text-sm font-semibold flex items-center gap-2 border-b-2 transition-colors cursor-pointer ${
              activeTab === "profile" ? "border-accent text-accent-dark" : "border-transparent text-muted hover:text-ink"
            }`}
          >
            <User className="w-3.5 h-3.5" /> Details
          </button>
          <button
            onClick={() => setActiveTab("friends")}
            className={`py-2.5 px-2 sm:px-4 text-sm font-semibold flex items-center gap-2 border-b-2 transition-colors cursor-pointer ${
              activeTab === "friends" ? "border-accent text-accent-dark" : "border-transparent text-muted hover:text-ink"
            }`}
          >
            <Users className="w-3.5 h-3.5" /> My friends ({friends.length})
          </button>
        </div>

        {/* Body Content */}
        <div className="flex-1 overflow-y-auto p-6 space-y-5">

          {successMsg && (
            <div className="p-3 text-sm rounded-lg bg-success-light border border-success/20 text-success flex items-center justify-center gap-2">
              <Check className="w-4 h-4" /> {successMsg}
            </div>
          )}

          {errorMsg && (
            <div className="p-3 text-sm rounded-lg bg-rose-500/10 border border-rose-500/20 text-red-700 text-center">
              {errorMsg}
            </div>
          )}

          {activeTab === "profile" ? (
            <form onSubmit={handleSaveProfile} className="space-y-4">

              {/* Username Input */}
              <div>
                <label htmlFor="profile-name" className="block text-sm font-medium text-ink mb-1.5">Display name</label>
                <div className="relative">
                  <User className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
                  <input
                    id="profile-name"
                    type="text"
                    disabled={!isSelf}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 rounded-lg field text-sm disabled:opacity-60"
                  />
                </div>
              </div>

              {/* Email (Read Only) */}
              <div>
                <label htmlFor="profile-email" className="block text-sm font-medium text-ink mb-1.5">Email address</label>
                <div className="relative">
                  <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted" />
                  <input
                    id="profile-email"
                    type="text"
                    disabled
                    value={user?.email || "Guest Account"}
                    className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-surface border border-line text-muted text-sm cursor-not-allowed"
                  />
                </div>
              </div>

              {/* Avatar Preset Selector (If Self) */}
              {isSelf && (
                <div className="space-y-2 pt-1">
                  <label className="block text-sm font-medium text-ink">Choose an avatar</label>
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                    {PRESET_AVATARS.map((url, idx) => (
                      <button
                        key={url}
                        aria-pressed={avatar === url}
                        type="button"
                        onClick={() => {
                          setAvatar(url);
                          setCustomAvatarInput("");
                        }}
                        className={`p-1 rounded-lg border transition-all cursor-pointer ${
                          avatar === url ? "border-accent bg-accent-light scale-105" : "border-line hover:border-accent/50 bg-surface"
                        }`}
                      >
                        <img src={url} alt={`Avatar ${idx + 1}`} className="w-10 h-10 rounded-lg object-contain mx-auto" />
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Save Button */}
              {isSelf && (
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full mt-4 py-3 px-4 bg-accent hover:bg-accent-dark text-ivory font-medium rounded-lg shadow-sm transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 text-sm"
                >
                  {loading ? <RotateCw className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>Save changes</span>
                </button>
              )}

            </form>
          ) : (
            /* Friends List View */
            <div className="space-y-2">
              {friends.length === 0 ? (
                <div className="text-center py-8 text-sm text-muted">No friends connected yet.</div>
              ) : (
                friends.map((f) => (
                  <div key={f._id} className="flex items-center justify-between p-2.5 rounded-lg bg-surface border border-line">
                    <div className="flex items-center gap-3">
                      <div className="relative">
                        <img src={f.avatar} alt={f.username} className="w-8 h-8 rounded-full border border-line" />
                        <span className={`absolute bottom-0 right-0 w-2 h-2 rounded-full ${f.isOnline ? "bg-success" : "bg-outline"}`} />
                      </div>
                      <div>
                        <h5 className="text-sm font-semibold text-ink">{f.username}</h5>
                        <p className="text-xs text-muted">{f.email || "Guest User"}</p>
                      </div>
                    </div>
                    <span className="text-xs px-2 py-0.5 rounded-full bg-success-light text-success font-medium">
                      {f.isOnline ? "Online" : "Offline"}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}

        </div>

      </div>
    </Dialog>
  );
};

export default ProfileModal;
