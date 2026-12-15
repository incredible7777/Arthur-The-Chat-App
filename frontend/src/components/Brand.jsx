import React from "react";

export function ArthurMark({ className }) {
  return <img className={className} src="/arthur-logo.png" width="224" height="224" alt="" />;
}

export default function Brand() {
  return (
    <span className="brand">
      <ArthurMark className="brand-symbol" />
      <img className="brand-type" src="/arthur-wordmark-transparent.png" width="375" height="52" alt="Arthur" />
    </span>
  );
}
