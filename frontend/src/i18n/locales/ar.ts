import type { Dictionary } from "@/i18n/types";
import { dictionary as en } from "@/i18n/locales/en";

export const dictionary: Dictionary = {
  ...en,
  common: {
    ...en.common,
    loading: "جارٍ التحميل…",
  },
  nav: {
    ...en.nav,
    home: "الرئيسية",
    feed: "التغذية",
    new: "جديد",
    history: "السجل",
    inbox: "الوارد",
    responses: "الردود",
    profile: "الملف الشخصي",
    approvals: "الموافقات",
    users: "المستخدمون",
    audit: "التدقيق",
    settings: "الإعدادات",
    dashboard: "لوحة القيادة",
    analytics: "التحليلات",
    operations: "العمليات",
    pharmacies: "الصيدليات",
    manualReviews: "المراجعات",
    complianceReviews: "الامتثال",
    system: "النظام",
  },
  auth: {
    ...en.auth,
    register: {
      ...en.auth.register,
      passwordHint: "8 أحرف على الأقل تتضمّن حرفاً كبيراً وحرفاً صغيراً ورقماً واحداً.",
    },
    registerPharmacist: {
      ...en.auth.registerPharmacist,
      passwordHint: "8 أحرف على الأقل تتضمّن حرفاً كبيراً وحرفاً صغيراً ورقماً واحداً.",
    },
    validation: {
      ...en.auth.validation,
      passwordUppercase: "حرف كبير واحد على الأقل",
      passwordLowercase: "حرف صغير واحد على الأقل",
      passwordDigit: "رقم واحد على الأقل",
    },
  },
  patient: {
    ...en.patient,
    newRequest: {
      ...en.patient.newRequest,
      processing: {
        ...en.patient.newRequest.processing,
        aiAnalyzing: "جارٍ تحليل الوصفة الطبية…",
        aiVerifying: "جارٍ التحقق من الامتثال للوائح…",
        aiFinalizing: "جارٍ إنهاء طلبك…",
        hint: "يستغرق هذا عادةً 10 إلى 30 ثانية",
      },
      redaction: {
        ...en.patient.newRequest.redaction,
        manualModeBanner:
          "الصيادلة قد يطلعون على معلوماتك الطبية إذا لم تخفِ اسمك. يرجى رسم مستطيل يغطي اسمك ولقبك قبل الرفع. الصورة الأصلية لا تُحفظ على خوادمنا، فقط النسخة المعدَّلة هي التي تُرفع.",
      },
    },
  },
  admin: {
    ...en.admin,
    users: {
      ...en.admin.users,
      delete: "حذف",
      deleteHint: "حذف هذا المستخدم نهائياً",
      deleteConfirmTitle: "حذف هذا المستخدم؟",
      deleteConfirmBody: "سيؤدي ذلك إلى حذف الحساب وجميع البيانات المرتبطة به نهائياً. لا يمكن التراجع عن هذا الإجراء.",
      deletedToast: "تم حذف المستخدم.",
    },
    pharmacies: {
      ...en.admin.pharmacies,
      navPerk: "ميزة التنقل",
      grantNav: "تفعيل",
      revokeNav: "تعطيل",
      grantNavConfirmTitle: "تفعيل ميزة التنقل؟",
      grantNavConfirmBody: "عندما يقبل المريض رد هذه الصيدلية، سيفتح Google Maps تلقائياً.",
      revokeNavConfirmTitle: "تعطيل ميزة التنقل؟",
      revokeNavConfirmBody: "لن تقوم هذه الصيدلية بعد الآن بفتح Google Maps تلقائياً عند القبول.",
      grantNavSuccess: "تم تفعيل ميزة التنقل.",
      revokeNavSuccess: "تم تعطيل ميزة التنقل.",
      navPerkFilterLabel: "ميزة التنقل",
    },
  },
} satisfies Dictionary;
