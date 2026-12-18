/** @type {import('next').NextConfig} */
const secure = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "no-store" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
];
const nextConfig = {
  serverExternalPackages: ["pg"],
  async headers() {
    // پنل مدیریت وب: بدون کش، بدون iframe، بدون ایندکس
    return [{ source: "/admin/:path*", headers: secure }, { source: "/api/admin/:path*", headers: secure }];
  },
};
export default nextConfig;
