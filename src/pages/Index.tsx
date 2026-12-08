import { Navigate } from "react-router-dom";
import BrandLoader from "@/components/BrandLoader";
import { useAuth } from "@/contexts/AuthContext";

// The public homepage is the approved v3 design, served as a self-contained
// static page from /home/index.html and shown full-screen on "/".
const Index = () => {
  const { user, roles, loading } = useAuth();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <BrandLoader />
      </div>
    );
  }

  if (user && roles.length > 0) {
    if (roles.includes("admin")) return <Navigate to="/admin" replace />;
    if (roles.includes("teacher")) return <Navigate to="/teacher" replace />;
    if (roles.includes("student")) return <Navigate to="/student" replace />;
  }

  return (
    <iframe
      src="/home/index.html"
      title="أجيال المعرفة"
      style={{ position: "fixed", inset: 0, width: "100%", height: "100%", border: 0, background: "#fff" }}
    />
  );
};

export default Index;
