/** Dashboard + Analytics API (F1.4). Mirrors /dashboard/* and /analytics/*. */
import { http } from "@/api/client";
import type { AxiosRequestConfig } from "axios";
import type {
  AdminDashboardStats,
  PatientAnalytics,
  PatientDashboard,
  PharmacistAnalytics,
  PharmacistDashboard,
} from "@/types/domain";

export const dashboardApi = {
  patient(config?: AxiosRequestConfig): Promise<PatientDashboard> {
    return http<PatientDashboard>({ method: "GET", url: "/dashboard/patient", ...config });
  },
  pharmacist(config?: AxiosRequestConfig): Promise<PharmacistDashboard> {
    return http<PharmacistDashboard>({ method: "GET", url: "/dashboard/pharmacist", ...config });
  },
  admin(config?: AxiosRequestConfig): Promise<AdminDashboardStats> {
    return http<AdminDashboardStats>({ method: "GET", url: "/admin/dashboard", ...config });
  },
} as const;

export const analyticsApi = {
  patient(): Promise<PatientAnalytics> {
    return http<PatientAnalytics>({ method: "GET", url: "/analytics/patient" });
  },
  pharmacist(): Promise<PharmacistAnalytics> {
    return http<PharmacistAnalytics>({ method: "GET", url: "/analytics/pharmacist" });
  },
} as const;
