import React from "react";

export function BotIcon({ size = 26 }) {
  return <img src="/arthur-ai.svg" width={size} height={size} alt="" />;
}

export function AssistantButton({ onClick, isOpen, floating = false }) {
  return (
    <button
      type="button"
      title="Arthur AI"
      aria-label="Arthur AI"
      aria-expanded={isOpen}
      onClick={onClick}
      className={`flex shrink-0 items-center justify-center gap-2 rounded-lg bg-ink text-sm font-semibold text-ivory hover:bg-zinc-700 aria-expanded:ring-2 aria-expanded:ring-violet-400 ${
        floating ? "fixed bottom-6 right-6 hidden px-5 py-3 shadow-panel md:flex" : "size-10 md:w-auto md:px-3"
      }`}
    >
      <BotIcon />
      <span className="hidden md:inline">Arthur AI</span>
    </button>
  );
}
