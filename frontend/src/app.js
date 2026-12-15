import React, { useState, useEffect } from "react";
import { AuthProvider, useAuth } from "./contexts/authcontext";
import AuthModal from "./components/accounts/authmodal";
import ChatDashboard from "./components/chat/chatdashboard";
import AdminDashboard from "./components/admin/AdminDashboard";
import Brand from "./components/Brand";

const MainContent = () => {
  const { isAuthenticated, loading } = useAuth();
  const [isAdminView, setIsAdminView] = useState(
    window.location.pathname === "/admin"
  );

  useEffect(() => {
    const handlePopState = () => {
      setIsAdminView(window.location.pathname === "/admin");
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  if (loading) {
    return <div className="loading-screen" role="status"><Brand /><span>Loading chats…</span></div>;
  }

  // Render Admin Dashboard if path is /admin or admin view toggled
  if (isAdminView) {
    return <AdminDashboard />;
  }

  // If authenticated -> show Chat Dashboard. Else -> show Auth Modal (OTP / Guest)
  return isAuthenticated ? <ChatDashboard /> : <AuthModal />;
};

function App() {
  return (
    <AuthProvider>
      <MainContent />
    </AuthProvider>
  );
}

export default App;
