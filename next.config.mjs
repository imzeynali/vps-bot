/** @type {import('next').NextConfig} */
const isDev = process.env.NODE_ENV !== "production";
// پنل فقط به‌عنوان مینی‌اپ تلگرام نمایش داده می‌شود: تلگرام وب (web.telegram.org) آن را داخل iframe باز می‌کند،
// پس به‌جای X-Frame-Options: DENY فقط دامنه‌های تلگرام در frame-ancestors مجازند.
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""} https://telegram.org`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "frame-ancestors https://web.telegram.org https://*.telegram.org https://telegram.org",
].join("; ");
const secure = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "no-referrer" },
  { key: "Cache-Control", value: "no-store" },
  { key: "X-Robots-Tag", value: "noindex, nofollow" },
  { key: "Content-Security-Policy", value: csp },
];
const nextConfig = {
  serverExternalPackages: ["pg", "@napi-rs/canvas"],
  async headers() {
    // پنل مدیریت: بدون کش، بدون ایندکس، فقط داخل قاب تلگرام
    return [{ source: "/admin/:path*", headers: secure }, { source: "/admin", headers: secure }, { source: "/api/admin/:path*", headers: secure }];
  },
};
export default nextConfig;
