import { Outlet } from "react-router-dom";

/** No chrome — for full-screen auth/system pages (login, maintenance). */
export function BlankLayout() {
  return <Outlet />;
}
