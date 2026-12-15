import React, { useState, useRef, useEffect } from "react";
import { ArrowLeft, ArrowRight, Loader2 } from "lucide-react";

const OtpVerify = ({ email, onVerify, onResend, onBack, loading, errorMessage }) => {
  const [otp, setOtp] = useState(["", "", "", "", "", ""]);
  const [timer, setTimer] = useState(60); // 60 seconds resend countdown
  const [canResend, setCanResend] = useState(false);
  const [shake, setShake] = useState(false);
  const inputRefs = useRef([]);

  // Auto-focus the first box on mount
  useEffect(() => {
    if (inputRefs.current[0]) {
      inputRefs.current[0].focus();
    }
  }, []);

  // Trigger shake animation on error
  useEffect(() => {
    if (errorMessage) {
      setShake(true);
      const timeout = setTimeout(() => setShake(false), 500);
      return () => clearTimeout(timeout);
    }
  }, [errorMessage]);

  // Resend Countdown Timer
  useEffect(() => {
    let interval = null;
    if (timer > 0) {
      interval = setInterval(() => setTimer((prev) => prev - 1), 1000);
    } else {
      setCanResend(true);
    }
    return () => clearInterval(interval);
  }, [timer]);

  // Handle typing in single OTP boxes
  const handleChange = (index, value) => {
    if (!/^\d?$/.test(value)) return;

    const newOtp = [...otp];
    newOtp[index] = value.substring(value.length - 1); // Take last character
    setOtp(newOtp);

    // Auto-advance focus to next input box
    if (value && index < 5 && inputRefs.current[index + 1]) {
      inputRefs.current[index + 1].focus();
    }

    // Auto-submit if all 6 digits are filled
    const fullOtp = newOtp.join("");
    if (fullOtp.length === 6) {
      onVerify(fullOtp);
    }
  };

  // Handle Backspace navigation between boxes
  const handleKeyDown = (index, e) => {
    if (e.key === "Backspace" && !otp[index] && index > 0 && inputRefs.current[index - 1]) {
      inputRefs.current[index - 1].focus();
    }
  };

  // Handle pasting full 6-digit code (e.g. copied from email)
  const handlePaste = (e) => {
    e.preventDefault();
    if (loading) return;
    const pastedData = e.clipboardData.getData("text").trim();
    if (/^\d{6}$/.test(pastedData)) {
      const digits = pastedData.split("");
      setOtp(digits);
      onVerify(pastedData);
    }
  };

  // Resend OTP handler
  const handleResendClick = () => {
    if (!canResend) return;
    setOtp(["", "", "", "", "", ""]);
    setTimer(60);
    setCanResend(false);
    onResend();
    if (inputRefs.current[0]) inputRefs.current[0].focus();
  };


  return (
    <div className={shake ? "auth-shake" : undefined}>
      <h1>Check your email</h1>
      <p className="auth-description">
        Enter the six-digit code we sent to <strong>{email}</strong>.
      </p>
      <div className="auth-form">
        <div className="otp-fields" onPaste={handlePaste}>
          {otp.map((digit, index) => (
            <input
              key={index}
              className="field"
              aria-label={`Digit ${index + 1} of 6`}
              ref={(el) => (inputRefs.current[index] = el)}
              type="text"
              inputMode="numeric"
              maxLength={1}
              value={digit}
              readOnly={loading}
              onChange={(e) => handleChange(index, e.target.value)}
              onKeyDown={(e) => handleKeyDown(index, e)}
            />
          ))}
        </div>
        {errorMessage && <p className="alert" role="alert">{errorMessage}</p>}
        <button
          onClick={() => onVerify(otp.join(""))}
          disabled={loading || otp.join("").length < 6}
          className="action action-primary"
        >
          {loading ? <><Loader2 size={18} className="animate-spin" /> Checking code…</> :
            <>Verify and continue <ArrowRight size={19} /></>}
        </button>
        <div className="flex items-center justify-between text-sm text-accent-dark font-semibold">
          <button className="flex items-center gap-1.5" onClick={onBack} disabled={loading}>
            <ArrowLeft size={16} /> Change email
          </button>
          <button onClick={handleResendClick} disabled={!canResend || loading} className="disabled:text-muted">
            {canResend ? "Resend code" : `Resend in ${timer}s`}
          </button>
        </div>
      </div>
    </div>
  );
};

export default OtpVerify;
