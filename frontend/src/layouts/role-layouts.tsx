import { AppShell } from "@/layouts/app-shell";

/** Patient chrome — bottom tabs (mobile) + sidebar (desktop). */
export function PatientLayout() {
  return <AppShell navRole="patient" size="xl" />;
}

/** Pharmacist chrome. Same shell; nav differs by role. */
export function PharmacistLayout() {
  return <AppShell navRole="pharmacist" />;
}

/** Admin chrome — desktop-first sidebar (the shell adapts to mobile too). */
export function AdminLayout() {
  return <AppShell navRole="admin" size="xl" />;
}
