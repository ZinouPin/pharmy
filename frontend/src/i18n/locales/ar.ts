import type { Dictionary } from "@/i18n/types";
import { dictionary as en } from "@/i18n/locales/en";

export const dictionary: Dictionary = {
  ...en,
  patient: {
    ...en.patient,
    newRequest: {
      ...en.patient.newRequest,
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
