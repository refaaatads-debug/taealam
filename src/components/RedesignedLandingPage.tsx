import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import SEOHead from "@/components/SEOHead";
import SanadGuestChat from "@/components/SanadGuestChat";
import logo from "@/assets/logo.png";
import heroBanner from "@/assets/ajyal-homepage-hero.jpg";
import appPreview from "@/assets/mobile-app-preview-v3.png";
import "./landing-v3.css";

export type LandingTeacher = {
  name: string;
  subject: string;
  rating: number;
  students: number;
  price: number;
  img: string | null;
  badge: string;
  sessions: number;
  hidePrice?: boolean;
};

interface Props { user: unknown; teachers: LandingTeacher[] }

const TUTORING = "https://ajyalalmaerifa.com/tutoring/";

const toAr = (n: number) => n.toLocaleString("ar-EG");

const AVATAR_GRADIENTS = [
  "linear-gradient(135deg,#188779,#1FA97A)",
  "linear-gradient(135deg,#3B6BB5,#6C9BDD)",
  "linear-gradient(135deg,#D9A441,#E8C476)",
];

const MARQUEE_SUBJECTS = [
  { label: "الرياضيات", icon: <path d="M4 19.5A2.5 2.5 0 016.5 17H20V2H6.5A2.5 2.5 0 004 4.5z" /> },
  { label: "العلوم", icon: <><circle cx="12" cy="12" r="9" /><path d="M12 3v18M3 12h18" /></> },
  { label: "الفيزياء", icon: <path d="M13 2L3 14h8l-1 8 11-14h-8z" /> },
  { label: "الكيمياء", icon: <path d="M9 3h6M10 3v6l-5 9a3 3 0 003 4h8a3 3 0 003-4l-5-9V3" /> },
  { label: "اللغة الإنجليزية", icon: <><circle cx="12" cy="12" r="9" /><path d="M8 12h8M12 8v8" /></> },
  { label: "لغتي", icon: <path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z" /> },
  { label: "البرمجة", icon: <path d="M8 6l-6 6 6 6M16 6l6 6-6 6" /> },
  { label: "القدرات والتحصيلي", icon: <><path d="M22 10L12 5 2 10l10 5 10-5z" /><path d="M6 12v5c3 3 9 3 12 0v-5" /></> },
];

const GUIDES = [
  { href: `${TUTORING}math/`, sym: "x²", bg: "rgba(24,135,121,.12)", color: "var(--teal)", title: "الرياضيات", text: "من الأساسيات إلى الجبر والهندسة. حدد الدرس الذي تريد فهمه.", delay: "" },
  { href: `${TUTORING}english/`, sym: "Aa", bg: "rgba(23,52,77,.09)", color: "var(--navy)", title: "اللغة الإنجليزية", text: "قراءة وقواعد وكتابة. ابدأ بالمهارة التي تحتاج إلى تطويرها.", delay: "d1" },
  { href: `${TUTORING}physics/`, sym: "F", bg: "rgba(59,107,181,.12)", color: "#3B6BB5", title: "الفيزياء", text: "افهم المفاهيم والوحدات، ورتب خطوات حل المسألة.", delay: "d2" },
  { href: `${TUTORING}chemistry/`, sym: "CO₂", bg: "rgba(217,164,65,.14)", color: "#B07F22", title: "الكيمياء", text: "المفاهيم والتفاعلات خطوة بخطوة، مع أمثلة محلولة.", delay: "d3" },
  { href: `${TUTORING}biology/`, sym: "DNA", bg: "rgba(31,169,122,.12)", color: "var(--green)", title: "الأحياء", text: "من الخلية إلى الأجهزة، بخرائط وتلخيصات مبسطة.", delay: "d4" },
];

const CITIES = ["جدة", "الرياض", "الدمام", "مكة المكرمة", "المدينة المنورة", "الخبر", "الطائف", "أبها", "تبوك", "بريدة"];

const arrowIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5m7-7l-7 7 7 7" /></svg>
);

const starIcon = (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.9 6.6 7.1.7-5.4 4.8 1.6 7-6.2-3.7L5.8 21l1.6-7L2 9.3l7.1-.7z" /></svg>
);

const teacherInitial = (name: string) => {
  const parts = name.replace(/^(أ\.|د\.)\s*/, "").trim();
  return parts ? parts[0] : "؟";
};

export default function RedesignedLandingPage({ user, teachers }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLElement>(null);
  const heroVisualRef = useRef<HTMLDivElement>(null);
  const [solid, setSolid] = useState(false);

  const findTeacherTo = user ? "/search" : "/teachers";
  const startTo = user ? "/search" : "/signup";

  useEffect(() => {
    const onScroll = () => setSolid(window.scrollY > 40);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Scroll reveal (mirrors the approved demo's IntersectionObserver behavior).
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const els = Array.from(root.querySelectorAll<HTMLElement>("[data-reveal]"));
    let fired = false;
    const revealAll = () => els.forEach((el) => el.classList.add("in"));
    if (!("IntersectionObserver" in window)) { revealAll(); return; }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) { fired = true; e.target.classList.add("in"); io.unobserve(e.target); }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -8% 0px" });
    els.forEach((el) => io.observe(el));
    const t = window.setTimeout(() => { if (!fired) revealAll(); }, 1600);
    return () => { window.clearTimeout(t); io.disconnect(); };
  }, [teachers]);

  // Animated counters with Arabic-Indic digits.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const fmt = (n: number) => n.toLocaleString("ar-EG");
    const run = (el: HTMLElement) => {
      const target = Number(el.getAttribute("data-count"));
      const dur = 1600;
      let t0: number | null = null;
      const step = (ts: number) => {
        if (!t0) t0 = ts;
        const p = Math.min((ts - t0) / dur, 1);
        const eased = 1 - Math.pow(1 - p, 3);
        el.textContent = fmt(Math.round(target * eased));
        if (p < 1) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    const cels = Array.from(root.querySelectorAll<HTMLElement>("[data-count]"));
    if (!("IntersectionObserver" in window)) {
      cels.forEach((el) => { el.textContent = fmt(Number(el.getAttribute("data-count"))); });
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) { run(e.target as HTMLElement); io.unobserve(e.target); }
      });
    }, { threshold: 0.4 });
    cels.forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  // Subtle parallax on the hero visual.
  useEffect(() => {
    const v = heroVisualRef.current;
    const hero = heroRef.current;
    if (!v || !hero) return;
    const onMove = (e: MouseEvent) => {
      const r = hero.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      v.style.transform = `translate(${x * -14}px,${y * -10}px)`;
    };
    const onLeave = () => { v.style.transform = ""; };
    hero.addEventListener("mousemove", onMove);
    hero.addEventListener("mouseleave", onLeave);
    return () => {
      hero.removeEventListener("mousemove", onMove);
      hero.removeEventListener("mouseleave", onLeave);
    };
  }, []);

  return (
    <div className="landing-v3" dir="rtl" ref={rootRef}>
      <SEOHead title="منصة أجيال المعرفة | تعلم بثقة" description="تعلّم بثقة مع منصة أجيال المعرفة: حصص مباشرة، تأسيس دراسي، ومدرسون يساعدونك على التقدم." canonical="/" />

      <header className={`lv3-hdr${solid ? " solid" : ""}`}>
        <div className="wrap nav">
          <Link className="brand" to="/">
            <img src={logo} alt="شعار أجيال المعرفة" />
            <span><span className="t1">أجيال المعرفة</span><br /><span className="t2">تعلّم بثقة</span></span>
          </Link>
          <nav className="nav-links">
            <Link to="/">الرئيسية</Link>
            <a href={TUTORING} target="_blank" rel="noopener">أدلة المواد</a>
            <Link to={findTeacherTo}>ابحث عن مدرس</Link>
            <Link to="/packages">الباقات التعليمية</Link>
            <Link to="/teach-with-us">انضم كمدرس</Link>
          </nav>
          <div className="nav-cta">
            <Link className="btn btn-dark" to="/login">تسجيل الدخول</Link>
            <Link className="btn btn-primary" to="/signup">ابدأ مجاناً</Link>
          </div>
        </div>
      </header>

      {/* ================= HERO ================= */}
      <section className="hero" ref={heroRef}>
        <div className="wrap hero-grid">
          <div>
            <span className="kicker on-dark" data-reveal>
              <span className="live-dot"></span>
              تعلّم أقرب إلى هدفك
            </span>
            <h1 data-reveal className="d1">لكل طالب<br /><span className="grad">بداية تستحقها</span></h1>
            <p className="lead d2" data-reveal>منصة تربطك بمدرسين معتمدين، أونلاين أو حضورياً في مدينتك. من تأسيس المهارات إلى التفوق، مع متابعة واضحة لكل خطوة.</p>
            <div className="hero-actions" data-reveal>
              <Link className="btn btn-primary" to={startTo}>ابدأ رحلتك التعليمية
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5m7-7l-7 7 7 7" /></svg>
              </Link>
              <Link className="btn btn-ghost" to={findTeacherTo}>
                <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></svg>
                استكشف المدرسين
              </Link>
            </div>
            <div className="hero-trust" data-reveal>
              <div><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z" /><path d="M9 12l2 2 4-4" /></svg>مدرسون معتمدون</div>
              <div><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 6v12l-7-6 7-6z" /><rect x="1" y="5" width="15" height="14" rx="2" /></svg>حصص مباشرة أونلاين</div>
              <div><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 10c0 7-9 12-9 12s-9-5-9-12a9 9 0 0118 0z" /><circle cx="12" cy="10" r="3" /></svg>حضوري في مدينتك</div>
            </div>
          </div>
          <div className="hero-visual" ref={heroVisualRef} data-reveal="left">
            <div className="hero-img-mask">
              <img src={heroBanner} alt="طالب يتعلم أونلاين مع مدرسه" />
            </div>
            <div className="glass-card gc1">
              <span className="ic" style={{ background: "rgba(31,169,122,.25)", color: "#3FD3A5" }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 6v12l-7-6 7-6z" /><rect x="1" y="5" width="15" height="14" rx="2" /></svg>
              </span>
              <span>حصص مباشرة<small>تواصل وتعلّم بوضوح</small></span>
            </div>
            <div className="glass-card gc2">
              <span className="ic" style={{ background: "rgba(217,164,65,.25)", color: "#F0CE8B" }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.9 6.6 7.1.7-5.4 4.8 1.6 7-6.2-3.7L5.8 21l1.6-7L2 9.3l7.1-.7z" /></svg>
              </span>
              <span>تقييم 4.9<small>من مئات الطلاب</small></span>
            </div>
            <div className="glass-card gc3">
              <span className="ic" style={{ background: "rgba(255,255,255,.16)", color: "#fff" }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 10L12 5 2 10l10 5 10-5z" /><path d="M6 12v5c3 3 9 3 12 0v-5" /></svg>
              </span>
              <span>+٤١٠ طالب<small>يتعلمون الآن</small></span>
            </div>
          </div>
        </div>

        <div className="marquee" data-reveal>
          <div className="marquee-track">
            {[...MARQUEE_SUBJECTS, ...MARQUEE_SUBJECTS].map((s, i) => (
              <span className="chip" key={i}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">{s.icon}</svg>
                {s.label}
              </span>
            ))}
          </div>
        </div>

        <div className="stats-band">
          <div className="wrap">
            <div className="stat"><div className="num"><b data-count="1450">١٬٤٥٠</b>+</div><div className="lbl">حصة مكتملة</div></div>
            <div className="stat"><div className="num"><b data-count="410">٤١٠</b>+</div><div className="lbl">طالب وطالبة</div></div>
          </div>
        </div>
      </section>

      {/* ================= FEATURES (bento) ================= */}
      <section className="section sheet">
        <div className="wrap">
          <div className="sec-head center" data-reveal>
            <span className="kicker on-light">لماذا أجيال المعرفة؟</span>
            <h2>تجربة تعليمية <em>متكاملة</em><br />من أول حصة</h2>
            <p>كل ما يحتاجه الطالب وولي الأمر في مكان واحد، بتصميم يجعل التعلّم أبسط وأوضح.</p>
          </div>
          <div className="bento">
            <div className="cell b-big b1" data-reveal>
              <span className="bg-glyph">٠١</span>
              <span className="ic"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 2l8 4v6c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6z" /><path d="M9 12l2 2 4-4" /></svg></span>
              <h3>مدرسون معتمدون</h3>
              <p>نراجع ملف كل مدرس وخبراته وشهاداته قبل انضمامه للمنصة، لتتعلم مع من تثق به.</p>
            </div>
            <div className="cell b2 d1" data-reveal>
              <span className="bg-glyph">٠٢</span>
              <span className="ic"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M23 6v12l-7-6 7-6z" /><rect x="1" y="5" width="15" height="14" rx="2" /></svg></span>
              <h3>أونلاين وحضوري</h3>
              <p>حصة مباشرة عن بُعد، أو لقاء حضوري في مدينتك.</p>
            </div>
            <div className="cell b3" data-reveal>
              <span className="bg-glyph">٠٣</span>
              <span className="ic"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 3v18h18" /><path d="M7 15l4-5 3 3 5-7" /></svg></span>
              <h3>متابعة مستمرة</h3>
              <p>تقارير تقدّم وواجبات في لوحة واحدة للطالب وولي الأمر.</p>
            </div>
            <div className="cell b-big b4" data-reveal>
              <span className="bg-glyph">٠٤</span>
              <span className="ic"><svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="5" width="20" height="14" rx="2" /><path d="M2 10h20" /></svg></span>
              <h3>دفع آمن ومرن</h3>
              <p>احجز وادفع إلكترونياً بأمان، مع فواتير واضحة ومحفظة داخل التطبيق.</p>
            </div>
          </div>
        </div>
      </section>

      {/* ================= STEPS (mint band) ================= */}
      <section className="section band-mint">
        <div className="wrap">
          <div className="sec-head center" data-reveal>
            <span className="kicker on-light">بداية سهلة وواضحة</span>
            <h2>رحلتك في <em>ثلاث خطوات</em></h2>
            <p>من اختيار احتياجك إلى أول حصة، ابدأ حين تكون مستعداً.</p>
          </div>
          <div className="steps-grid" style={{ marginTop: 34 }}>
            <div className="step" data-reveal>
              <span className="n">١</span>
              <span className="arrow"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5m7-7l-7 7 7 7" /></svg></span>
              <h3>أنشئ حسابك</h3>
              <p>ابدأ بتحديد احتياجك والمرحلة الدراسية في دقائق.</p>
            </div>
            <div className="step d1" data-reveal>
              <span className="n">٢</span>
              <span className="arrow"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5m7-7l-7 7 7 7" /></svg></span>
              <h3>استكشف الخيارات</h3>
              <p>تعرّف على المدرسين والمواد المتاحة وقارن بينها.</p>
            </div>
            <div className="step d2" data-reveal>
              <span className="n">٣</span>
              <h3>ابدأ التعلّم</h3>
              <p>اختر الوقت المناسب وانطلق في حصتك الأولى.</p>
            </div>
          </div>
        </div>
      </section>

      {/* ================= SUBJECT GUIDES (/tutoring/) ================= */}
      <section className="section guides">
        <div className="wrap">
          <div className="sec-head center" data-reveal>
            <span className="kicker on-light">أدلة المواد والدروس</span>
            <h2>تعرّف على المادة <em>قبل أول حصة</em></h2>
            <p>أدلة مبسطة لكل مادة، حسب مدينتك ونوع الدرس أونلاين أو حضوري، لتعرف ما تحتاجه بالضبط قبل البحث عن مدرس.</p>
          </div>
          <div className="city-chips" data-reveal>
            {CITIES.map((c) => <span key={c}>{c}</span>)}
          </div>
          <div className="guides-grid">
            {GUIDES.map((g) => (
              <a key={g.href} className={`gcard ${g.delay}`.trim()} href={g.href} target="_blank" rel="noopener" data-reveal>
                <span className="sym" style={{ background: g.bg, color: g.color }}>{g.sym}</span>
                <h3>{g.title}</h3>
                <p>{g.text}</p>
                <span className="more">اقرأ دليل المادة <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5m7-7l-7 7 7 7" /></svg></span>
              </a>
            ))}
          </div>
          <div style={{ textAlign: "center", marginTop: 26 }} data-reveal>
            <a className="btn btn-primary" href={TUTORING} target="_blank" rel="noopener">تصفح أدلة المواد
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5m7-7l-7 7 7 7" /></svg>
            </a>
          </div>
        </div>
      </section>

      {/* ================= APP (dark band) ================= */}
      <section className="section band-dark">
        <div className="wrap app-grid">
          <div data-reveal="right">
            <span className="kicker on-dark">تعلّمك في جيبك</span>
            <h2 style={{ fontSize: "clamp(28px,4.4vw,42px)", fontWeight: 900, margin: "18px 0 14px", color: "#fff" }}>تابع رحلتك <em style={{ fontStyle: "normal", color: "#3FD3A5" }}>من مكان واحد</em></h2>
            <p style={{ color: "#9FB6C8", fontSize: 17 }}>تواصل مع مدرسك، تابع حصصك وموادك، واستكشف أدوات المنصة من تطبيق مصمم ليبقى واضحاً.</p>
            <div className="app-list">
              <div className="app-item">
                <span className="ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /></svg></span>
                <span><b>تابع حصصك</b><span>رتّب تفاصيل تعلمك في مكان واحد</span></span>
              </div>
              <div className="app-item">
                <span className="ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M21 11.5a8.4 8.4 0 01-8.5 8.5c-1.5 0-3-.4-4.2-1L3 20l1-5.3A8.5 8.5 0 1121 11.5z" /></svg></span>
                <span><b>ابقَ على تواصل</b><span>محادثة مباشرة مع مدرسك ضمن تجربتك</span></span>
              </div>
              <div className="app-item">
                <span className="ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d="M4 19.5A2.5 2.5 0 016.5 17H20V2H6.5A2.5 2.5 0 004 4.5z" /></svg></span>
                <span><b>راجع موادك</b><span>ارجع إلى ملفاتك وواجباتك بسهولة</span></span>
              </div>
            </div>
            <div className="store-btns">
              <Link className="store-btn" to="/install">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor"><path d="M17.05 20.28c-.98.95-2.05.8-3.08.35-1.09-.46-2.09-.48-3.24 0-1.44.62-2.2.44-3.06-.35C2.79 15.25 3.51 7.59 9.05 7.31c1.35.07 2.29.74 3.08.8 1.18-.24 2.31-.93 3.57-.84 1.51.12 2.65.72 3.4 1.8-3.12 1.87-2.38 5.98.48 7.13-.57 1.5-1.31 2.99-2.53 4.08zM12.03 7.25c-.15-2.23 1.66-4.07 3.74-4.25.29 2.58-2.34 4.5-3.74 4.25z" /></svg>
                <span><small>حمّله من</small><b>App Store</b></span>
              </Link>
              <Link className="store-btn" to="/install">
                <svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><path d="M3.6 2.3c-.3.3-.5.8-.5 1.4v16.6c0 .6.2 1.1.5 1.4l.1.1 9.3-9.3v-.2L3.7 2.2zM16.8 8.9L5.5 2.6l7.9 7.9 3.4-1.6zm-11.3 9.9l11.3 6.3-3.4-1.6-7.9-7.9 2.2 2.2zm13.1-5.6l-3.8 2.1 3.8 2.2 4.3-2.4c1.2-.7 1.2-1.8 0-2.5z" /></svg>
                <span><small>حمّله من</small><b>Google Play</b></span>
              </Link>
            </div>
          </div>
          <div className="phone-stage" data-reveal="zoom">
            <img src={appPreview} alt="تطبيق أجيال المعرفة" />
          </div>
        </div>
      </section>

      {/* ================= TEACHERS ================= */}
      <section className="section">
        <div className="wrap">
          <div className="sec-head" data-reveal>
            <span className="kicker on-light">مدرسون يساعدونك على التقدم</span>
            <h2>ابدأ مع مدرس <em>يناسبك</em></h2>
            <p>تعرّف على مجموعة من المدرسين واختر من يساعدك على التقدم في مادتك.</p>
          </div>
          {teachers.length > 0 && (
            <div className="teach-grid">
              {teachers.map((t, i) => (
                <div className={`teach${i === 1 ? " d1" : i === 2 ? " d2" : ""}`} key={`${t.name}-${i}`} data-reveal>
                  <div className="avatar-wrap">
                    <span className="badge-feat">{t.badge || "مدرس مميز"}</span>
                    {t.img ? (
                      <img className="avatar-img" src={t.img} alt={t.name} loading="lazy" />
                    ) : (
                      <div className="avatar" style={{ background: AVATAR_GRADIENTS[i % AVATAR_GRADIENTS.length] }}>{teacherInitial(t.name)}</div>
                    )}
                  </div>
                  <div className="body">
                    <div className="row"><b>{t.name}</b>{t.sessions > 0 && <span className="rate">★ {t.rating.toFixed(1)}</span>}</div>
                    <div className="subj">{t.subject}</div>
                    {t.sessions > 0 && <div className="meta"><span>{toAr(t.sessions)} حصة · {toAr(t.students)} طالباً</span></div>}
                  </div>
                </div>
              ))}
            </div>
          )}
          <div style={{ textAlign: "center", marginTop: 40 }} data-reveal>
            <Link className="btn btn-dark" to={findTeacherTo}>تصفح جميع المدرسين
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M19 12H5m7-7l-7 7 7 7" /></svg>
            </Link>
          </div>
        </div>
      </section>

      {/* ================= TESTIMONIAL (gold band) ================= */}
      <section className="section band-gold">
        <div className="wrap">
          <div className="quote-card" data-reveal="zoom">
            <div className="stars">{starIcon}{starIcon}{starIcon}{starIcon}{starIcon}</div>
            <div className="qic">
              <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><path d="M10 7H6a3 3 0 00-3 3v7h7v-7H7c0-1.7 1.3-3 3-3zm11 0h-4a3 3 0 00-3 3v7h7v-7h-3c0-1.7 1.3-3 3-3z" /></svg>
            </div>
            <p>ابني كان يعاني في الرياضيات، وبعد شهرين مع مدرسه من أجيال المعرفة تغيّرت درجاته تماماً. أكثر ما أعجبني تقارير المتابعة بعد كل حصة.</p>
            <div className="who">أم سيف · ولية أمر من الدمام</div>
          </div>
        </div>
      </section>

      {/* ================= FINAL CTA ================= */}
      <section className="section" style={{ paddingTop: 0 }}>
        <div className="wrap">
          <div className="cta-final" data-reveal="zoom">
            <h2>افتح باباً جديداً للتعلّم</h2>
            <p>سجّل الآن لاستكشاف تجربة أجيال المعرفة، أو انضم إلى مجتمعنا التعليمي كمدرس.</p>
            <div className="row">
              <Link className="btn btn-light-solid" to={startTo}>ابدأ التعلّم
                {arrowIcon}
              </Link>
              <Link className="btn btn-outline" to="/teach-with-us">انضم كمدرس</Link>
            </div>
          </div>
        </div>
      </section>

      {/* ================= FOOTER ================= */}
      <footer className="lv3-ftr">
        <div className="wrap foot-grid">
          <div>
            <div className="foot-brand">
              <img src={logo} alt="" />
              <span><span className="t1">أجيال المعرفة</span><br /><span className="t2">تعلّم بثقة</span></span>
            </div>
            <p style={{ fontSize: 14, maxWidth: 290 }}>منصة تعليمية سعودية تجمع الطالب بمدرسه المناسب، أونلاين وحضورياً، من التأسيس إلى التفوق.</p>
          </div>
          <div>
            <h4>المنصة</h4>
            <ul>
              <li><Link to={findTeacherTo}>ابحث عن مدرس</Link></li>
              <li><Link to="/packages">الباقات التعليمية</Link></li>
              <li><Link to="/teach-with-us">انضم كمدرس</Link></li>
              <li><Link to="/help">مركز المساعدة</Link></li>
            </ul>
          </div>
          <div>
            <h4>الدعم</h4>
            <ul>
              <li><Link to="/faq">الأسئلة الشائعة</Link></li>
              <li><Link to="/privacy">سياسة الخصوصية</Link></li>
              <li><Link to="/terms">الشروط والأحكام</Link></li>
              <li><Link to="/refund">سياسة الاسترداد</Link></li>
            </ul>
          </div>
          <div>
            <h4>تواصل معنا</h4>
            <ul>
              <li><a href="mailto:info@ajyalalmaerifa.com">info@ajyalalmaerifa.com</a></li>
              <li><a href="tel:+966557406490" dir="ltr">+966 55 740 6490</a></li>
              <li><span>المملكة العربية السعودية</span></li>
            </ul>
          </div>
        </div>
        <div className="foot-bottom">© ٢٠٢٦ منصة أجيال المعرفة · جميع الحقوق محفوظة</div>
      </footer>

      <SanadGuestChat />
    </div>
  );
}
