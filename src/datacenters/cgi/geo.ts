/**
 * کشورها/لوکیشن‌های CGI: هر «ریجن» HostVDS یک لوکیشن است و چند ریجن می‌توانند به یک کشور برسند (مثلاً لتونی: Riga 1 و Riga 2).
 * کد لوکیشن در CGI_REGION_MAP:  <کشور><شماره‌ی اختیاری>=<ریجن>[:<شهر>]   مثل  lv=eu-north1,lv2=eu-north1b,us=us-east:Dallas
 * کدهای قدیمی (paris، nl، lv، fi) همچنان پشتیبانی می‌شوند (paris ← فرانسه).
 */
export interface CountryMeta { flag: string; fa: string; city: string }

export const COUNTRIES: Record<string, CountryMeta> = {
  fi: { flag: "🇫🇮", fa: "فنلاند", city: "Helsinki" },
  nl: { flag: "🇳🇱", fa: "هلند", city: "Amsterdam" },
  lv: { flag: "🇱🇻", fa: "لتونی", city: "Riga" },
  de: { flag: "🇩🇪", fa: "آلمان", city: "Frankfurt" },
  fr: { flag: "🇫🇷", fa: "فرانسه", city: "Paris" },
  hk: { flag: "🇭🇰", fa: "هنگ کنگ", city: "Hong Kong" },
  us: { flag: "🇺🇸", fa: "آمریکا", city: "Dallas" },
  gb: { flag: "🇬🇧", fa: "انگلستان", city: "London" },
  se: { flag: "🇸🇪", fa: "سوئد", city: "Stockholm" },
  sg: { flag: "🇸🇬", fa: "سنگاپور", city: "Singapore" },
  jp: { flag: "🇯🇵", fa: "ژاپن", city: "Tokyo" },
  ca: { flag: "🇨🇦", fa: "کانادا", city: "Toronto" },
  in: { flag: "🇮🇳", fa: "هند", city: "Mumbai" },
  pl: { flag: "🇵🇱", fa: "لهستان", city: "Warsaw" },
  ro: { flag: "🇷🇴", fa: "رومانی", city: "Bucharest" },
  ch: { flag: "🇨🇭", fa: "سوئیس", city: "Zurich" },
  at: { flag: "🇦🇹", fa: "اتریش", city: "Vienna" },
  it: { flag: "🇮🇹", fa: "ایتالیا", city: "Milan" },
  es: { flag: "🇪🇸", fa: "اسپانیا", city: "Madrid" },
  ua: { flag: "🇺🇦", fa: "اوکراین", city: "Kyiv" },
  au: { flag: "🇦🇺", fa: "استرالیا", city: "Sydney" },
  dk: { flag: "🇩🇰", fa: "دانمارک", city: "Copenhagen" },
  no: { flag: "🇳🇴", fa: "نروژ", city: "Stavanger" },
};
/** نمایش کشور ناشناخته */
export const UNKNOWN_COUNTRY: CountryMeta = { flag: "🌐", fa: "سایر", city: "" };

/** ترتیب نمایش کشورها در منو (بقیه الفبایی) */
export const COUNTRY_ORDER = ["fi", "nl", "lv", "de", "fr", "hk", "us", "gb", "se", "sg", "jp", "ca"];

/** نام کشور خروجی ip-api.com ← کد کشور */
export const COUNTRY_BY_NAME: Record<string, string> = {
  finland: "fi", netherlands: "nl", latvia: "lv", germany: "de", france: "fr", "hong kong": "hk", "united states": "us", "united kingdom": "gb",
  sweden: "se", singapore: "sg", japan: "jp", canada: "ca", india: "in", poland: "pl", romania: "ro", switzerland: "ch", austria: "at", italy: "it",
  spain: "es", ukraine: "ua", australia: "au", denmark: "dk", norway: "no",
};

export const LEGACY_CODES = ["paris", "nl", "lv", "fi"] as const;

/** کد لوکیشن (paris، lv2، us) ← کد کشور؛ نامعتبر = null */
export function ccOfCode(code: string): string | null {
  if (code === "paris") return "fr";
  const m = /^([a-z]{2})(\d*)$/.exec(code);
  return m && COUNTRIES[m[1]!] ? m[1]! : null;
}
/** کلید لوکیشن (cgi_lv2) ← کد کشور */
export const ccOfKey = (key: string): string | null => ccOfCode(key.replace(/^cgi_/, ""));
/** پرچم از کد ISO دو‌حرفی (ro ← 🇷🇴) */
export const flagOf = (cc: string): string => String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1a5 + c.charCodeAt(0)));
/** کشور: جدول بالا؛ برای هر کد ISO دیگر پرچم و نام فارسی خودکار (Intl) ساخته می‌شود؛ ناشناخته = «سایر» */
export function metaOf(cc: string | null): CountryMeta {
  if (!cc) return UNKNOWN_COUNTRY;
  const known = COUNTRIES[cc];
  if (known) return known;
  if (!/^[a-z]{2}$/.test(cc) || cc === "xx") return UNKNOWN_COUNTRY;
  let fa = cc.toUpperCase();
  try { fa = new Intl.DisplayNames(["fa"], { type: "region" }).of(cc.toUpperCase()) ?? fa; } catch { /* ICU ندارد */ }
  return { flag: flagOf(cc), fa, city: "" };
}

/** مقدار نگاشت «ریجن[:شهر]» ← { region, city } */
export function splitMapValue(v: string): { region: string; city?: string } {
  const [region = "", city] = v.split(":");
  return { region: region.trim(), ...(city?.trim() ? { city: city.trim() } : {}) };
}

/**
 * عنوان لوکیشن‌ها: «🇱🇻 Riga 1». اگر چند لوکیشن در یک کشور نام شهر یکسان داشته باشند شماره اضافه می‌شود (به ترتیب شماره‌ی کد).
 * entries: [{ code, city? }] ← { code: title }
 */
export function buildTitles(entries: Array<{ code: string; city?: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  const items = entries.map((e) => {
    const cc = ccOfCode(e.code);
    const meta = metaOf(cc);
    return { code: e.code, cc, flag: meta.flag, city: e.city ?? meta.city ?? e.code, n: Number(/\d+$/.exec(e.code)?.[0] ?? 1) };
  });
  const groups = new Map<string, typeof items>();
  for (const it of items) groups.set(`${it.cc}|${it.city}`, [...(groups.get(`${it.cc}|${it.city}`) ?? []), it]);
  for (const list of groups.values()) {
    list.sort((a, b) => a.n - b.n || a.code.localeCompare(b.code));
    list.forEach((it, i) => { out[it.code] = `${it.flag} ${it.city}${list.length > 1 ? ` ${i + 1}` : ""}`; });
  }
  return out;
}

// ───────── سیستم‌عامل: خانواده و نام نمایشی از نام ایمیج ─────────
export interface Family { id: string; label: string; icon: string; re: RegExp }
export const FAMILIES: Family[] = [
  { id: "ubuntu", label: "Ubuntu", icon: "🐧", re: /^ubuntu/i },
  { id: "debian", label: "Debian", icon: "🔴", re: /^debian/i },
  { id: "alma", label: "AlmaLinux", icon: "⚪", re: /^alma/i },
  { id: "rocky", label: "Rocky Linux", icon: "🏔", re: /^rocky/i },
  { id: "centos", label: "CentOS Stream", icon: "🟢", re: /^centos/i },
  { id: "fedora", label: "Fedora", icon: "🔵", re: /^fedora/i },
];
export const OTHER_FAMILY = { id: "other", label: "سایر سیستم‌عامل‌ها", icon: "⚙️" };
/** ایمیج‌های لینوکس/BSD «سایر» که قابل فروش‌اند (نام ایمیج باید با نام توزیع شروع شود؛ ایمیج‌های آماده‌ی پنل مثل prebuilt_… رد می‌شوند) */
export const OTHER_RE = /^(arch|alpine|opensuse|suse|oracle|kali|gentoo|slackware|void|nixos|amazon|freebsd|openbsd|netbsd|[a-z]*linux)\b/i;
/** ایمیج‌هایی که هرگز فروخته نمی‌شوند (ویندوز، ISO، بکاپ، معماری‌های دیگر) */
export const EXCLUDE_RE = /(windows|win\d|iso\b|rescue|backup|snapshot|arm64|aarch64|riscv|ppc|s390|prebuilt|3xui|panel|docker|wordpress|lamp|lemp|nextcloud|minecraft|openvpn|wireguard)/i;

export const familyOfImage = (image: string): string => FAMILIES.find((f) => f.re.test(image))?.id ?? (OTHER_RE.test(image) ? OTHER_FAMILY.id : "");

/** Ubuntu-24.04-amd64 ← «Ubuntu 24.04 LTS»؛ AlmaLinux-9-GenericCloud ← «AlmaLinux 9» */
export function prettyImage(image: string): string {
  let s = image.replace(/\.(qcow2|img|raw)$/i, "").replace(/[-_]+/g, " ");
  s = s.replace(/\b(amd64|x86 64|x64|x86_64|genericcloud|generic|cloud|server|base|latest|image|cloudimg|minimal)\b/gi, " ").replace(/\s+/g, " ").trim();
  if (/^ubuntu\b/i.test(s) && /\b(\d\d)\.04\b/.test(s) && Number(/\b(\d\d)\.04\b/.exec(s)![1]) % 2 === 0 && !/lts/i.test(s)) s += " LTS";
  return s.replace(/^ubuntu/i, "Ubuntu").replace(/^debian/i, "Debian").replace(/^almalinux/i, "AlmaLinux").replace(/^rocky( linux)?/i, "Rocky Linux").replace(/^centos/i, "CentOS").replace(/^fedora/i, "Fedora");
}

/** کلید کوتاه (≤ ۲۴ نویسه) برای os_templates.key از نام ایمیج */
export function osKeyOf(image: string, prefix = "cg"): string {
  const slug = image.toLowerCase().replace(/\.(qcow2|img|raw)$/i, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  let h = 0;
  for (const ch of image) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return `${prefix}_${slug.slice(0, 16)}_${h.toString(36).slice(0, 4)}`.slice(0, 24);
}

// ───────── برچسب و خانواده‌ی سیستم‌عامل از «نام» (تمپلیت/ایمیج دیتاسنترهایی که UUID/نام آزاد دارند) ─────────
/** «Ubuntu Server 24.04 LTS (Noble Numbat)» ← «Ubuntu 24.04 LTS» */
export function prettyLabel(title: string): string {
  return title.replace(/\([^)]*\)/g, " ").replace(/\bserver\b/gi, " ").replace(/\s+/g, " ").trim();
}
/** خانواده‌ی OS از برچسب: id یکی از FAMILIES، یا other، یا "" (غیرقابل فروش) */
export function familyOfLabel(label: string): string {
  const l = label.toLowerCase();
  for (const f of ["ubuntu", "debian", "alma", "rocky", "centos", "fedora"]) if (l.startsWith(f)) return f;
  return OTHER_RE.test(label) ? "other" : "";
}
