import { redirect } from "next/navigation";
import { getSession } from "@/web/auth";
import { Login } from "../_c/client";

export const dynamic = "force-dynamic";
export const metadata = { title: "ورود — پنل مدیریت", robots: { index: false, follow: false } };

export default async function LoginPage() {
  if (await getSession()) redirect("/admin");
  return <Login />;
}
