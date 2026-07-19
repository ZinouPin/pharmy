/**
 * Component system barrel (F1.9).
 *
 * Primitives live under ui/, feedback under feedback/, layout under layout/.
 * Import from here: `import { Button, Card } from "@/components";`
 */
export * from "@/components/ui/button";
export * from "@/components/ui/input";
export * from "@/components/ui/textarea";
export * from "@/components/ui/label";
export * from "@/components/ui/field";
export * from "@/components/ui/icon-button";
export * from "@/components/ui/password-input";
export * from "@/components/ui/field-group";
export * from "@/components/ui/card";
export * from "@/components/ui/badge";
export * from "@/components/ui/dialog";
export * from "@/components/ui/drawer";
export * from "@/components/ui/spinner";
export * from "@/components/ui/empty-state";
export * from "@/components/ui/error-state";
export * from "@/components/ui/skeleton";
export * from "@/components/ui/countdown";
export * from "@/components/ui/status-pill";
export * from "@/components/ui/progress";
export * from "@/components/ui/theme-toggle";
export * from "@/components/ui/table";
export * from "@/components/ui/select";
export * from "@/components/ui/tabs";
export * from "@/components/ui/tooltip";
export * from "@/components/ui/switch";
export * from "@/components/ui/checkbox";
export * from "@/components/ui/radio";
export * from "@/components/ui/avatar";
export * from "@/components/ui/alert";
export * from "@/components/ui/separator";
export * from "@/components/ui/dropdown-menu";
export * from "@/components/ui/pagination";
export * from "@/components/feedback/confirm-dialog";
export * from "@/components/feedback/error-boundary";
export * from "@/components/feedback/route-error";
export * from "@/components/feedback/async-boundary";
export * from "@/components/feedback/session-expired-dialog";
export * from "@/components/feedback/onboarding-card";
export * from "@/components/layout/page-header";
export * from "@/components/layout/container";

// Composite (Phase 9.5, B3) — page-level building blocks.
export * from "@/components/composite";
