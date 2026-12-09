import { motion } from "framer-motion";
import { Shield, Database, Eye, Share2, Lock, UserCheck, Cookie } from "lucide-react";
import LandingHeader from "@/components/LandingHeader";
import SEOHead from "@/components/SEOHead";
import Footer from "@/components/Footer";
import PublicPageHeader from "@/components/PublicPageHeader";

const sections = [
  {
    icon: Eye,
    title: "مقدمة",
    content: "نلتزم بحماية خصوصية المستخدمين وضمان سرية البيانات وفق أفضل الممارسات التقنية والقانونية."
  },
  {
    icon: Database,
    title: "البيانات التي نقوم بجمعها",
    content: null,
    lists: [
      { label: "بيانات التسجيل", items: ["الاسم", "البريد الإلكتروني", "رقم الهاتف (إن وجد)"] },
      { label: "الصورة الشخصية (اختيارية)", items: ["تُقصّ وتُصغّر على جهازك قبل الرفع، دون أي تحسين أو معالجة بالذكاء الاصطناعي ودون إرسالها لأي جهة خارجية", "تظهر صورتك الشخصية لباقي مستخدمي المنصة، ويمكنك استبدالها في أي وقت"] },
      { label: "بيانات الاستخدام", items: ["سجل الجلسات", "مدة الاتصال", "التفاعل داخل المنصة"] },
      { label: "بيانات تقنية", items: ["عنوان IP", "نوع الجهاز والمتصفح", "ملفات تعريف الارتباط (Cookies)"] },
    ]
  },
  {
    icon: Eye,
    title: "كيفية استخدام البيانات",
    content: null,
    items: ["تشغيل المنصة بكفاءة", "تحسين تجربة المستخدم", "تحليل الأداء", "إرسال إشعارات وتنبيهات"]
  },
  {
    icon: Eye,
    title: "فحص المحادثات والصوت داخل الجلسات",
    content: "لحماية الطلاب والمعلمين ومنع تبادل بيانات التواصل خارج المنصة:",
    items: [
      "تُفحص رسائل الدردشة آلياً لاكتشاف أرقام الهواتف والبريد الإلكتروني والعناوين وحسابات التواصل",
      "يُفحص صوت المعلم فقط أثناء الجلسة عبر المتصفح على الحاسوب بتقنية التعرف على الكلام، وقد يُعالج المتصفح الصوت لدى مزوده. لا نحفظ تسجيلاً صوتياً لهذا الفحص",
      "عند رصد مخالفة نحفظ مقتطفاً مخفياً (نوع البيانات وجزءاً مموهاً منها) ووقت الجلسة، ولا نحفظ نص الرسالة الكاملة",
      "تراجع الإدارة كل حالة، ولا تُطبّق أي عقوبة قبل المراجعة، ويمكنك الاعتراض من لوحتك",
      "المخالفات المؤكدة على المعلمين تبقى في سجلهم، أما المخالفات الملغاة والمؤرشفة فتُحذف بعد 30 يوماً",
    ],
  },
  {
    icon: Share2,
    title: "مشاركة البيانات",
    content: "لا نقوم ببيع بيانات المستخدمين، وقد نشارك البيانات فقط في الحالات التالية:",
    items: ["الامتثال للقوانين", "حماية حقوق المنصة", "مزودي خدمات (مثل الاستضافة والدفع)"]
  },
  {
    icon: Lock,
    title: "حماية البيانات",
    content: null,
    items: ["تشفير البيانات", "أنظمة حماية متقدمة", "سياسات وصول محدودة"]
  },
  {
    icon: UserCheck,
    title: "حقوق المستخدم",
    content: null,
    items: ["طلب تعديل بياناتك", "طلب حذف الحساب من صفحة ajyalalmaerifa.com/delete-account أو من التطبيق، وتراجعه الإدارة وتؤكد الحذف، مع الاحتفاظ لمدة محدودة بسجلات الحجوزات والمدفوعات التي يفرضها النظام", "طلب نسخة من بياناتك"]
  },
  {
    icon: Cookie,
    title: "ملفات تعريف الارتباط (Cookies)",
    content: "نستخدم الكوكيز لتحسين:",
    items: ["الأداء", "التصفح", "تخصيص التجربة"]
  },
];

const PrivacyPolicy = () => (
  <div className="min-h-screen bg-background text-[#102f50]" dir="rtl">
    <SEOHead title="سياسة الخصوصية" description="سياسة الخصوصية في منصة أجيال المعرفة وكيف نتعامل مع بياناتك." canonical="/privacy" />
      <LandingHeader />
    <PublicPageHeader icon={Shield} eyebrow="ثقة وخصوصية" title="سياسة الخصوصية" description="آخر تحديث: أبريل 2026" />
    <main className="container max-w-4xl py-14">

      <div className="space-y-6">
        {sections.map((s, i) => (
          <motion.div key={i} initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.05 }}
            className="bg-card rounded-2xl border shadow-sm p-6">
            <div className="flex items-center gap-3 mb-3">
              <div className="w-9 h-9 rounded-xl bg-primary/10 flex items-center justify-center">
                <s.icon className="h-4 w-4 text-primary" />
              </div>
              <h2 className="text-lg font-bold text-foreground">{s.title}</h2>
            </div>
            {s.content && <p className="text-sm text-muted-foreground leading-relaxed mb-2">{s.content}</p>}
            {s.lists && s.lists.map((list, li) => (
              <div key={li} className="mb-3">
                <p className="text-sm font-medium text-foreground mb-1">{list.label}:</p>
                <ul className="space-y-1 mr-4">
                  {list.items.map((item, ii) => (
                    <li key={ii} className="text-sm text-muted-foreground flex items-center gap-2">
                      <span className="w-1.5 h-1.5 rounded-full bg-primary/40 shrink-0" />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            {s.items && (
              <ul className="space-y-1 mr-4">
                {s.items.map((item, ii) => (
                  <li key={ii} className="text-sm text-muted-foreground flex items-center gap-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-primary/40 shrink-0" />
                    {item}
                  </li>
                ))}
              </ul>
            )}
          </motion.div>
        ))}
      </div>
    </main>
    <Footer />
  </div>
);

export default PrivacyPolicy;
