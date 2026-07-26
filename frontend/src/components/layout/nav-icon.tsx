import {
  BarChart3,
  Bell,
  Building,
  CheckCheck,
  ClipboardList,
  Eye,
  History,
  Home,
  Image,
  Plus,
  ScrollText,
  Settings,
  ShieldCheck,
  Stethoscope,
  UserCheck,
  Users,
  type LucideProps,
} from "lucide-react";
import type { ComponentType } from "react";

import type { NavItem } from "@/lib/domain";

const map: Record<NavItem["icon"], ComponentType<LucideProps>> = {
  home: Home,
  plus: Plus,
  history: History,
  bell: Bell,
  settings: Settings,
  feed: Stethoscope,
  "check-check": CheckCheck,
  shield: ShieldCheck,
  users: Users,
  scroll: ScrollText,
  "user-check": UserCheck,
  "bar-chart": BarChart3,
  building: Building,
  eye: Eye,
  "shield-check": ShieldCheck,
  image: Image,
};

export function NavIcon({ name, ...props }: { name: NavItem["icon"] } & LucideProps) {
  const Icon = map[name] ?? ClipboardList;
  return <Icon {...props} />;
}
