import React from "react";
import Brand from "../Brand";
import "./auth.css";

function Contours() {
  return (
    <svg className="auth-contours" viewBox="0 0 1440 450" preserveAspectRatio="none" aria-hidden="true" fill="none" stroke="currentColor">
      {Array.from({ length: 48 }, (_, i) => (
        <path
          key={i}
          d={`M-10 ${75 + i * 8}
              C142 ${127 + i * 11.2} 276 ${387 + i * 0.32} 522 ${228 + i * 4}
              C600 ${177 + i * 5.2} 638 ${85 + i * 8} 720 ${85 + i * 8}
              S840 ${177 + i * 5.2} 918 ${228 + i * 4}
              C1164 ${387 + i * 0.32} 1298 ${127 + i * 11.2} 1450 ${75 + i * 8}`}
        />
      ))}
    </svg>
  );
}

export default function AuthLayout({ children }) {
  return (
    <main className="auth-layout">
      <div className="auth-backdrop">
        <Contours />
      </div>
      <div className="auth-identity">
        <Brand />
      </div>
      <div className="auth-content">
        <div className="auth-panel">{children}</div>
      </div>
    </main>
  );
}
