// Postbuild: give the main public routes their own server-visible head.
// The SPA shares one index.html, so crawlers fetching /pricing or /refund
// before running JS saw the homepage title/description/canonical and
// Search Console judged those pages duplicates of home. For each route
// below we emit dist/<route>/index.html with its own head; nginx serves
// it via the existing `try_files $uri $uri/ /index.html;` rule, and the
// React app still hydrates on top exactly as before.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const BASE_URL = "https://ajyalalmaerifa.com";
const BRAND = "منصة أجيال المعرفة";
const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");

// Keep titles/descriptions in sync with each page's SEOHead props.
const ROUTES = [
  { path: "/teachers", title: "اكتشف معلّمك المناسب", description: "ابدأ حسابك في أجيال المعرفة، واستكشف خيارات المعلّمين والدروس الحضورية وعن بُعد، مع سند وأدوات تساعدك على الفهم." },
  { path: "/refund", title: "سياسة الاسترجاع", description: "سياسة الاسترجاع والإلغاء في منصة أجيال المعرفة." },
  { path: "/terms", title: "الشروط والأحكام", description: "شروط وأحكام استخدام منصة أجيال المعرفة." },
  { path: "/privacy", title: "سياسة الخصوصية", description: "سياسة الخصوصية في منصة أجيال المعرفة وكيف نتعامل مع بياناتك." },
  { path: "/faq", title: "الأسئلة الشائعة", description: "إجابات عن أسئلة الطلاب وأولياء الأمور حول الحجز والحصص والدفع في منصة أجيال المعرفة." },
  { path: "/help", title: "مركز المساعدة", description: "مساعدة ودعم لاستخدام منصة أجيال المعرفة: الحجز والحصص والحساب." },
  { path: "/packages", title: "الباقات التعليمية", description: "تعرّف على أنواع الدعم التعليمي في منصة أجيال المعرفة: تأسيس، حصص فردية، متابعة دراسية، وتعلّم عن بُعد أو حضورياً." },
];

const fullTitle = (t) => (t.includes(BRAND) ? t : `${t} | ${BRAND}`);
const esc = (s) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

const shell = readFileSync(join(dist, "index.html"), "utf8");
for (const route of ROUTES) {
  const title = fullTitle(route.title);
  const url = `${BASE_URL}${route.path}`;
  const out = shell
    .replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`)
    .replace(/(<meta name="description" content=")[^"]*(")/, `$1${esc(route.description)}$2`)
    .replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${url}$2`)
    .replace(/(<meta property="og:title" content=")[^"]*(")/, `$1${esc(title)}$2`)
    .replace(/(<meta property="og:description" content=")[^"]*(")/, `$1${esc(route.description)}$2`)
    .replace(/(<meta property="og:url" content=")[^"]*(")/, `$1${url}$2`)
    .replace(/(<meta name="twitter:title" content=")[^"]*(")/, `$1${esc(title)}$2`)
    .replace(/(<meta name="twitter:description" content=")[^"]*(")/, `$1${esc(route.description)}$2`);
  const dir = join(dist, route.path.slice(1));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "index.html"), out);
  console.log(`prerendered head: ${route.path}`);
}
