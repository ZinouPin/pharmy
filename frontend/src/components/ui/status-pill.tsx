import { AlertOctagon, Check, Clock, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import {
  REQUEST_STATUS_META,
  RESPONSE_STATUS_META,
  USER_STATUS_META,
} from "@/lib/domain";
import type { RequestStatus, ResponseStatus, UserStatus } from "@/types/domain";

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

export function RequestStatusPill({ status }: { status: RequestStatus }) {
  const meta = REQUEST_STATUS_META[status];
  return (
    <Badge tone={meta.tone}>
      <RequestIcon icon={meta.icon} />
      {meta.label}
    </Badge>
  );
}

export function ResponseStatusPill({ status }: { status: ResponseStatus }) {
  const meta = RESPONSE_STATUS_META[status];
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}

export function UserStatusPill({ status }: { status: UserStatus }) {
  const meta = USER_STATUS_META[status];
  return <Badge tone={meta.tone}>{meta.label}</Badge>;
}
