import { Link } from "react-router-dom";
import { useAuth } from "@/contexts/AuthContext";
import logo from "@/assets/logo.png";
import "./landing-v3.css";

const TUTORING = "/tutoring/";

/**
 * Shared public-site header in the landing-v3 design.
 * Used on the public marketing pages (/teachers, /packages, /teach-with-us)
 * so the menu matches the homepage. Always renders in the solid (light-page)
 * variant with a spacer for the fixed header height.
 */
export default function LandingHeader() {
  const { user, roles } = useAuth();
  const findTeacherTo = user ? "/search" : "/teachers";
  const dashboardTo = roles.includes("admin") ? "/admin" : roles.includes("teacher") ? "/teacher" : roles.includes("student") ? "/student" : "/";
  return (
    <div className="landing-v3 lv3-header-only" dir="rtl">
      <header className="lv3-hdr solid">
        <div className="wrap nav">
          <Link className="brand" to="/">
            <img src={logo} alt="شعار أجيال المعرفة" />
            <span><span className="t1">أجيال المعرفة</span><br /><span className="t2">تعلّم بثقة</span></span>
          </Link>
          <nav className="nav-links">
            <Link to="/">الرئيسية</Link>
            <a href={TUTORING}>أدلة المواد</a>
            <Link to={findTeacherTo}>ابحث عن مدرس</Link>
            <Link to="/packages">الباقات التعليمية</Link>
            <Link to="/teach-with-us">انضم كمدرس</Link>
          </nav>
          <div className="nav-cta">
            {user ? (
              <Link className="btn btn-primary" to={dashboardTo}>لوحة التحكم</Link>
            ) : (
              <>
                <Link className="btn btn-dark" to="/login">تسجيل الدخول</Link>
                <Link className="btn btn-primary" to="/signup">ابدأ مجاناً</Link>
              </>
            )}
          </div>
        </div>
      </header>
      <div style={{ height: 78 }} aria-hidden="true" />
    </div>
  );
}
