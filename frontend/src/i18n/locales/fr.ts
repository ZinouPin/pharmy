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
          "Votre ordonnance peut être supprimée ou exposée aux pharmaciens si votre nom est encore visible. Nous n'avons pas pu filtrer automatiquement les données personnelles. Tracez un rectangle sur votre nom et votre prénom avant de téléverser.",
      },
    },
  },
  admin: {
    ...en.admin,
    users: {
      ...en.admin.users,
      delete: "Supprimer",
      deleteHint: "Supprimer définitivement cet utilisateur",
      deleteConfirmTitle: "Supprimer cet utilisateur ?",
      deleteConfirmBody: "Ceci supprimera définitivement le compte et toutes les données associées. Cette action est irréversible.",
      deletedToast: "Utilisateur supprimé.",
    },
    pharmacies: {
      ...en.admin.pharmacies,
      navPerk: "Avantage navigation",
      grantNav: "Activer",
      revokeNav: "Désactiver",
      grantNavConfirmTitle: "Activer l'avantage navigation ?",
      grantNavConfirmBody: "Lorsqu'un patient acceptera la réponse de cette pharmacie, Google Maps s'ouvrira automatiquement.",
      revokeNavConfirmTitle: "Désactiver l'avantage navigation ?",
      revokeNavConfirmBody: "Cette pharmacie ne déclenchera plus l'ouverture automatique de Google Maps.",
      grantNavSuccess: "Avantage navigation activé.",
      revokeNavSuccess: "Avantage navigation désactivé.",
      navPerkFilterLabel: "Avantage nav",
    },
  },
} satisfies Dictionary;
