import React, { useState, useEffect } from "react";
import { ArrowRight, UserRoundCheck, Loader2, Mail, UserRound } from "lucide-react";
import AuthLayout from "./AuthLayout";
import OtpVerify from "./otpverify";
import { requestOtp, verifyOtpCode, loginAsGuest } from "../../services/authservice";
import { useAuth } from "../../contexts/authcontext";

const AuthModal = () => {
  const { loginSuccess } = useAuth();
  const [step, setStep] = useState(1); // 1: Email Form, 2: OTP Code Verification
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [loading, setLoading] = useState(false);
  const [guestLoading, setGuestLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const banNotice = sessionStorage.getItem("banNotice");
    if (banNotice) {
      setError(banNotice);
      sessionStorage.removeItem("banNotice");
    }
  }, []);

  // Handle requesting OTP email
  const handleSendOtp = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (!email || !email.includes("@")) {
      setError("Please enter a valid email address");
      return;
    }

    try {
      setLoading(true);
      setError("");
      await requestOtp(email);
      setStep(2); // Jump to OTP Verification step
    } catch (err) {
      setError(err.response?.data?.message || err.response?.data?.error || "Failed to send OTP email. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  // Handle OTP Verification submission
  const handleVerifyOtp = async (otpCode) => {
    try {
      setLoading(true);
      setError("");
      const data = await verifyOtpCode(email, otpCode, username);
      loginSuccess(data.token, data.user);
      if (data.user?.isAdmin) {
        localStorage.setItem("adminToken", data.token);
        window.location.href = "/admin";
      }
    } catch (err) {
      setError(err.response?.data?.message || "Invalid OTP verification code");
    } finally {
      setLoading(false);
    }
  };

  // Handle Guest Mode click
  const onGuestClick = async () => {
    try {
      setGuestLoading(true);
      setError("");
      const data = await loginAsGuest();
      loginSuccess(data.token, data.user);
    } catch (err) {
      setError("Failed to enter Guest Mode. Please try again.");
    } finally {
      setGuestLoading(false);
    }
  };


  const pending = loading || guestLoading;

  return (
    <AuthLayout>
      {step === 1 ? (
        <>
          <h1>Sign in to Arthur</h1>
          <p className="auth-description">We’ll email you a code to sign in or create an account.</p>
          <form onSubmit={handleSendOtp} className="auth-form">
            <label>
              Email address
              <span className="auth-field">
                <Mail size={19} />
                <input
                  className="field"
                  type="email"
                  autoComplete="email"
                  required
                  placeholder="you@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </span>
            </label>
            <label>
              Display name
              <span className="auth-field">
                <UserRound size={19} />
                <input
                  className="field"
                  type="text"
                  autoComplete="nickname"
                  required
                  placeholder="Your name"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </span>
            </label>
            {error && <p className="alert" role="alert">{error}</p>}
            <button type="submit" disabled={pending} className="action action-primary">
              {loading ? <>Sending code <Loader2 size={18} className="animate-spin" /></> :
                <>Send verification code <ArrowRight size={19} /></>}
            </button>
          </form>
          <div className="auth-divider">or</div>
          <button onClick={onGuestClick} disabled={pending} className="action action-secondary">
            {guestLoading ? <Loader2 size={19} className="animate-spin" /> : <UserRoundCheck size={19} />}
            {guestLoading ? "Joining as a guest…" : "Continue as guest"}
          </button>
        </>
      ) : (
        <OtpVerify
          email={email}
          onVerify={handleVerifyOtp}
          onResend={handleSendOtp}
          onBack={() => { setError(""); setStep(1); }}
          loading={loading}
          errorMessage={error}
        />
      )}
    </AuthLayout>
  );
};

export default AuthModal;
