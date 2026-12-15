import React from "react";
import Brand from "../Brand";
import "./auth.css";

function Contours() {
  return (
    <svg className="auth-contours" viewBox="0 0 720 450" preserveAspectRatio="none" aria-hidden="true" fill="none" stroke="currentColor">
      {Array.from({ length: 48 }, (_, i) => (
        <path
          key={i}
          d={`M-10 ${75 + i * 8} C180 ${140 + i * 12} 342 ${530 - i * 6} 730 ${20 + i * 10}`}
        />
      ))}
    </svg>
  );
}

export default function AuthLayout({ children }) {
  return (
    <main className="auth-layout">
      <div className="auth-identity">
        <div className="auth-backdrop">
          <Contours />
        </div>
        <Brand />
      </div>
      <div className="auth-content">
        <div className="auth-panel">{children}</div>
      </div>
    </main>
  );
}
