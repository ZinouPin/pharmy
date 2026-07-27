import { AlertOctagon, Check, Clock, FileText, Pill, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { useI18n } from "@/i18n";
import {
  REQUEST_STATUS_META,
  REQUEST_TYPE_META,
  RESPONSE_STATUS_META,
  USER_STATUS_META,
} from "@/lib/domain";
import type {
  RequestStatus,
  RequestType,
  ResponseStatus,
  UserStatus,
} from "@/types/domain";

const iconClass = "h-3 w-3";

function RequestIcon({ icon }: { icon: keyof typeof REQUEST_STATUS_META extends never ? never : (typeof REQUEST_STATUS_META)[RequestStatus]["icon"] }) {
  switch (icon) {
    case "clock":
      return <Clock className={iconClass} aria-hidden />;
    case "check":
      return <Check className={iconClass} aria-hidden />;
    case "x":
      return <X className={iconClass} aria-hidden />;
    case "ban":
      return <AlertOctagon className={iconClass} aria-hidden />;
    default:
      return null;
  }
}

function RequestTypeIcon({ icon }: { icon: (typeof REQUEST_TYPE_META)[RequestType]["icon"] }) {
  switch (icon) {
    case "file-text":
      return <FileText className={iconClass} aria-hidden />;
    case "pill":
      return <Pill className={iconClass} aria-hidden />;
    default:
      return null;
  }
}

export function RequestStatusPill({ status }: { status: RequestStatus }) {
  const { t } = useI18n();
  const meta = REQUEST_STATUS_META[status];
  return (
    <Badge tone={meta.tone}>
      <RequestIcon icon={meta.icon} />
      {t(meta.labelKey)}
    </Badge>
  );
}

/**
 * Compact badge for the request type discriminator (prescription vs
 * medication). Rendered in the patient history card, the request detail
 * header, and the pharmacist feed item. Looks up icon + label from
 * ``REQUEST_TYPE_META`` so adding a new type is a one-line change.
 */
export function RequestTypeBadge({ requestType }: { requestType: RequestType }) {
  const { t } = useI18n();
  const meta = REQUEST_TYPE_META[requestType];
  const label = t(meta.labelKey);
  return (
    <Badge tone={meta.tone} aria-label={label}>
      <RequestTypeIcon icon={meta.icon} />
      {label}
    </Badge>
  );
}

export function ResponseStatusPill({ status }: { status: ResponseStatus }) {
  const { t } = useI18n();
  const meta = RESPONSE_STATUS_META[status];
  return <Badge tone={meta.tone}>{t(meta.labelKey)}</Badge>;
}

export function UserStatusPill({ status }: { status: UserStatus }) {
  const { t } = useI18n();
  const meta = USER_STATUS_META[status];
  return <Badge tone={meta.tone}>{t(meta.labelKey)}</Badge>;
}
