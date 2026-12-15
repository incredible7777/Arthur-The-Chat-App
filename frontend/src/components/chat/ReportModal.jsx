import Dialog from "../Dialog";
import React, { useState } from "react";
import { AlertTriangle, X, ShieldAlert, Check } from "lucide-react";
import { reportUserApi } from "../../services/authservice";

const ReportModal = ({ reportedUser, onClose }) => {
  const [reason, setReason] = useState("Spam");
  const [details, setDetails] = useState("");
  const [loading, setLoading] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      setLoading(true);
      await reportUserApi(reportedUser._id, reason, details);
      setSubmitted(true);
      setTimeout(() => {
        onClose();
      }, 1500);
    } catch (err) {
      alert("Failed to submit report. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog label="Report user" onClose={onClose} className="max-w-md">
      <div className="p-5 sm:p-6 space-y-5">

        {/* Modal Header */}
        <div className="flex items-center justify-between">
          <h3 className="text-2xl font-bold tracking-tight text-ink flex items-center gap-2 min-w-0 break-all">
            <AlertTriangle className="w-4 h-4 text-amber-800" /> Report <span className="truncate">{reportedUser?.username}</span>
          </h3>
          <button onClick={onClose} aria-label="Close" className="p-1 text-muted hover:text-ink rounded-lg transition-colors cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        {submitted ? (
          <div className="text-center py-8 space-y-2">
            <div className="w-12 h-12 rounded-full bg-success-light text-success flex items-center justify-center mx-auto mb-2">
              <Check className="w-6 h-6" />
            </div>
            <h4 className="text-sm font-bold text-ink">Report sent</h4>
            <p className="text-sm text-muted">Thank you for keeping Arthur safe. Our team will review this report.</p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="reason" className="block text-sm font-medium text-ink mb-1.5 ml-1">Reason</label>
              <select
                id="reason"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full py-2.5 px-3 rounded-lg field text-sm focus:ring-2 focus:ring-accent/20"
              >
                <option value="Spam">Spam & Unwanted Messages</option>
                <option value="Harassment">Harassment or Bullying</option>
                <option value="Inappropriate Behavior">Inappropriate Content</option>
                <option value="Impersonation">Impersonation</option>
                <option value="Other">Other Reason</option>
              </select>
            </div>

            <div>
              <label htmlFor="details" className="block text-sm font-medium text-ink mb-1.5 ml-1">Details (optional)</label>
              <textarea
                id="details"
                rows={3}
                placeholder="Provide any context or details..."
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                className="w-full py-2.5 px-3 rounded-lg field text-sm focus:ring-2 focus:ring-accent/20 resize-none"
              />
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2 px-3 bg-surface hover:bg-accent-light text-ink font-medium rounded-lg text-sm transition-colors cursor-pointer"
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={loading}
                className="flex-1 py-2 px-3 bg-accent hover:bg-accent-dark text-ivory font-medium rounded-lg text-sm transition-colors cursor-pointer disabled:opacity-50 flex items-center justify-center gap-1.5"
              >
                <ShieldAlert className="w-3.5 h-3.5" />
                <span>{loading ? "Submitting..." : "Send report"}</span>
              </button>
            </div>
          </form>
        )}

      </div>
    </Dialog>
  );
};

export default ReportModal;
