import axios from "axios";

const API = axios.create({
  baseURL: process.env.REACT_APP_API_URL || "https://arthur-backend-wilm.onrender.com/api",
  timeout: 60000,
});

// Axios Request Interceptor: Automatically attach JWT token from localStorage to all requests
API.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Axios Response Interceptor: Boot banned users immediately if any authenticated API call returns 403 banned
API.interceptors.response.use(
  (response) => response,
  (error) => {
    const status = error.response?.status;
    const data = error.response?.data;
    const reqUrl = error.config?.url || "";

    if (status === 403 && data?.banned && !reqUrl.includes("/auth/")) {
      const banMsg = data.message || "Your account has been banned by an administrator.";
      sessionStorage.setItem("banNotice", banMsg);
      localStorage.removeItem("token");
      if (window.location.pathname !== "/admin") {
        window.location.href = "/";
      }
    }

    return Promise.reject(error);
  }
);

export default API;
