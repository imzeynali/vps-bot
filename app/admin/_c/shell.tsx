"use client";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import {
  CreditCard, Globe, LayoutDashboard, LifeBuoy, LogOut, Megaphone, Menu, Moon, ScrollText, Server, Settings, ShieldCheck, Sun, Tags, Users, X, type LucideIcon,
} from "lucide-react";
import { Toaster, call, loadTg } from "./client";

interface Item { href: string; label: string; short?: string; icon: LucideIcon }
const GROUPS: { title: string; items: Item[] }[] = [
  { title: "اصلی", items: [
    { href: "/admin", label: "داشبورد", icon: LayoutDashboard },
    { href: "/admin/users", label: "کاربران", icon: Users },
    { href: "/admin/services", label: "سرویس‌ها", icon: Server },
    { href: "/admin/tickets", label: "پشتیبانی", icon: LifeBuoy },
  ] },
  { title: "مالی و فروش", items: [
    { href: "/admin/payments", label: "پرداخت‌ها", icon: CreditCard },
    { href: "/admin/plans", label: "پلن‌ها و قیمت", icon: Tags },
  ] },
  { title: "سیستم", items: [
    { href: "/admin/datacenters", label: "دیتاسنترها", icon: Globe },
    { href: "/admin/broadcast", label: "پیام همگانی", icon: Megaphone },
    { href: "/admin/settings", label: "تنظیمات", icon: Settings },
    { href: "/admin/audit", label: "لاگ عملیات", icon: ScrollText },
  ] },
];
const ALL = GROUPS.flatMap((g) => g.items);
const BOTTOM = ["/admin", "/admin/users", "/admin/payments", "/admin/services"];
const isOn = (path: string, href: string) => (href === "/admin" ? path === "/admin" : path === href || path.startsWith(href + "/"));

export function Shell({ adminId, children }: { adminId: number; children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useState<"dark" | "light">("dark");

  useEffect(() => { setOpen(false); }, [path]);
  useEffect(() => {
    const t = document.documentElement.dataset.theme === "light" ? "light" : "dark";
    setTheme(t);
  }, []);
  // رنگ هدر/پس‌زمینه‌ی تلگرام، دکمه‌ی برگشت و تمام‌صفحه
  useEffect(() => {
    let off: (() => void) | undefined;
    let dead = false;
    loadTg().then((tg) => {
      if (!tg || dead) return;
      tg.ready(); tg.expand();
      try { tg.disableVerticalSwipes?.(); } catch {}
      const c = theme === "light" ? "#ecf2ee" : "#050806";
      try { tg.setHeaderColor?.(c); tg.setBackgroundColor?.(c); } catch {}
      const back = () => router.back();
      if (path === "/admin") tg.BackButton.hide(); else { tg.BackButton.show(); tg.BackButton.onClick(back); }
      off = () => tg.BackButton.offClick(back);
    });
    return () => { dead = true; off?.(); };
  }, [path, theme, router]);

  const flip = () => {
    const t = theme === "dark" ? "light" : "dark";
    setTheme(t);
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem("adm-theme", t); } catch {}
  };
  const out = async (all: boolean) => {
    await call("/api/admin/auth/logout", "POST", { all });
    const tg = await loadTg();
    if (tg?.initData) tg.close(); else router.replace("/admin/login");
  };
  const title = ALL.find((i) => isOn(path, i.href))?.label ?? "پنل مدیریت";

  return (
    <div className="app">
      <div className={`scrim ${open ? "open" : ""}`} onClick={() => setOpen(false)} />
      <aside className={`side ${open ? "open" : ""}`} aria-label="منوی اصلی">
        <div className="brand">
          <div className="logo"><ShieldCheck size={22} /></div>
          <div>پنل مدیریت<small>ربات فروش سرور</small></div>
        </div>
        {GROUPS.map((g) => (
          <div key={g.title}>
            <div className="grp">{g.title}</div>
            {g.items.map((i) => (
              <Link key={i.href} href={i.href} className={`nav ${isOn(path, i.href) ? "on" : ""}`} aria-current={isOn(path, i.href) ? "page" : undefined}>
                <i.icon size={19} />{i.label}
              </Link>
            ))}
          </div>
        ))}
        <div className="sp" />
        <div className="me">
          <span className="av"><ShieldCheck size={17} /></span>
          <div style={{ flex: 1, minWidth: 0 }}><b>ادمین</b><small className="ltr">{adminId}</small></div>
          <button className="ib ghost" style={{ width: 34, height: 34 }} onClick={() => out(false)} title="خروج" aria-label="خروج"><LogOut size={17} /></button>
        </div>
        <button className="ghost sm" style={{ marginTop: 8, width: "100%" }} onClick={() => out(true)}>خروج از همه‌ی دستگاه‌ها</button>
      </aside>

      <div className="main">
        <header className="top">
          <button className="ib only-m" onClick={() => setOpen(true)} aria-label="باز کردن منو"><Menu size={19} /></button>
          <h1>{title}</h1>
          <button className="ib" onClick={flip} aria-label="تغییر حالت روشن/تاریک" title="تغییر حالت روشن/تاریک">{theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}</button>
        </header>
        <main className="page">{children}</main>
      </div>

      <nav className="bnav" aria-label="دسترسی سریع">
        {BOTTOM.map((h) => {
          const i = ALL.find((x) => x.href === h)!;
          return <Link key={h} href={h} className={isOn(path, h) ? "on" : ""}><i.icon size={22} /><span>{i.label}</span></Link>;
        })}
        <button onClick={() => setOpen((o) => !o)} className={open ? "on" : ""}>{open ? <X size={22} /> : <Menu size={22} />}<span>بیشتر</span></button>
      </nav>
      <Toaster />
    </div>
  );
}
