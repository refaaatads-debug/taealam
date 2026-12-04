import { lazy, Suspense } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import BrandLoader from "@/components/BrandLoader";

const TeacherSearchLanding = lazy(() => import("./TeacherSearchLanding"));

const RouteLoader = () => (
  <div className="min-h-screen flex items-center justify-center bg-background">
    <BrandLoader />
  </div>
);

// Public information page. Signed-in users are sent to the internal search
// and booking page at /search; everyone else sees the landing page.
const TeacherSearchPublicRoute = () => {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <RouteLoader />;
  if (user) return <Navigate to={`/search${location.search}`} replace />;
  return (
    <Suspense fallback={<RouteLoader />}>
      <TeacherSearchLanding />
    </Suspense>
  );
};

export default TeacherSearchPublicRoute;
