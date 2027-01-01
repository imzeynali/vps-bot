CREATE TABLE IF NOT EXISTS users (
    id          BIGINT PRIMARY KEY,
    username    TEXT,
    balance     BIGINT NOT NULL DEFAULT 0,          -- تومان
    referrer_id BIGINT REFERENCES users(id),
    state       TEXT,                               -- وضعیت گفتگو (مثلاً topup_amount)
    state_data  JSONB,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS plans (
    id           SERIAL PRIMARY KEY,
    name         TEXT NOT NULL,
    cpu          INT NOT NULL,
    ram_gb       INT NOT NULL,
    disk_gb      INT NOT NULL,
    hourly_price BIGINT NOT NULL,
    active       BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS services (
    id             SERIAL PRIMARY KEY,
    user_id        BIGINT NOT NULL REFERENCES users(id),
    plan_id        INT NOT NULL REFERENCES plans(id),
    location       TEXT,
    os             TEXT,
    ip             TEXT,
    login_user     TEXT,
    login_pass     TEXT,
    power          TEXT NOT NULL DEFAULT 'on',       -- on / off
    status         TEXT NOT NULL DEFAULT 'active',   -- provisioning / active / suspended / failed / deleted
    hourly_price   BIGINT NOT NULL,
    last_billed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    deleted_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_services_user ON services(user_id);
CREATE INDEX IF NOT EXISTS idx_services_billing ON services(status, last_billed_at);

CREATE TABLE IF NOT EXISTS payments (
    id              SERIAL PRIMARY KEY,
    user_id         BIGINT NOT NULL REFERENCES users(id),
    amount          BIGINT NOT NULL,
    status          TEXT NOT NULL DEFAULT 'pending', -- pending / approved / rejected
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS referral_earnings (
    id          SERIAL PRIMARY KEY,
    referrer_id BIGINT NOT NULL REFERENCES users(id),
    referred_id BIGINT NOT NULL REFERENCES users(id),
    amount      BIGINT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS balance_adjustments (
    id            SERIAL PRIMARY KEY,
    admin_id      BIGINT NOT NULL,
    user_id       BIGINT NOT NULL REFERENCES users(id),
    amount        BIGINT NOT NULL,                  -- مثبت = افزایش، منفی = کاهش
    balance_after BIGINT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_baladj_user ON balance_adjustments(user_id);

-- ارتقا از نسخه قبلی (پایتون)
ALTER TABLE users    ADD COLUMN IF NOT EXISTS state TEXT;
ALTER TABLE users    ADD COLUMN IF NOT EXISTS state_data JSONB;
ALTER TABLE services ADD COLUMN IF NOT EXISTS location TEXT;
ALTER TABLE services ADD COLUMN IF NOT EXISTS os TEXT;
ALTER TABLE services ADD COLUMN IF NOT EXISTS power TEXT NOT NULL DEFAULT 'on';
ALTER TABLE payments ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
UPDATE payments SET approved_at = created_at WHERE status = 'approved' AND approved_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_payments_approved ON payments(status, approved_at);
CREATE INDEX IF NOT EXISTS idx_users_created ON users(created_at);

-- تنظیمات قابل ویرایش از پنل مدیریت (بر env اولویت دارد)
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

-- اتصال به Virtualizor
CREATE TABLE IF NOT EXISTS locations (
    key    TEXT PRIMARY KEY,                 -- مثلاً iran (فقط حروف/عدد/_)
    title  TEXT NOT NULL,                    -- عنوان نمایشی
    serid  INT  NOT NULL DEFAULT 0,          -- شناسه Server/Node در Virtualizor (0 = master)
    active BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE IF NOT EXISTS os_templates (
    key    TEXT PRIMARY KEY,                 -- مثلاً u22
    name   TEXT NOT NULL,                    -- نام نمایشی، مثلاً Ubuntu 22.04
    osid   INT  NOT NULL,                    -- شناسه OS Template در Virtualizor
    active BOOLEAN NOT NULL DEFAULT TRUE
);
ALTER TABLE plans    ADD COLUMN IF NOT EXISTS ram_mb INT;               -- (اختیاری) رم دقیق به مگابایت؛ اگر خالی باشد ram_gb*1024
ALTER TABLE plans    ADD COLUMN IF NOT EXISTS monthly_price BIGINT;     -- (فقط نمایشی) قیمت ماهانه
ALTER TABLE plans    ADD COLUMN IF NOT EXISTS virt_plid INT;            -- (اختیاری) شناسه Plan در Virtualizor
ALTER TABLE services ADD COLUMN IF NOT EXISTS vps_id BIGINT;            -- شناسه VPS در Virtualizor
ALTER TABLE services ADD COLUMN IF NOT EXISTS panel_email TEXT;         -- کاربر اختصاصی این سرویس در Virtualizor
ALTER TABLE services ADD COLUMN IF NOT EXISTS panel_pass TEXT;
-- صورتحساب: hourly = ساعتی ، monthly = ماهانه با ۱ روز تست
ALTER TABLE services ADD COLUMN IF NOT EXISTS billing_mode TEXT NOT NULL DEFAULT 'hourly';
ALTER TABLE services ADD COLUMN IF NOT EXISTS monthly_price BIGINT;          -- قیمت ماهانه‌ی زمان خرید
ALTER TABLE services ADD COLUMN IF NOT EXISTS initial_charge BIGINT NOT NULL DEFAULT 0; -- مبلغ کسرشده هنگام خرید (برای بازگشت وجه)
ALTER TABLE services ADD COLUMN IF NOT EXISTS trial BOOLEAN NOT NULL DEFAULT FALSE;     -- در دوره‌ی تست ۲۴ ساعته
ALTER TABLE services ADD COLUMN IF NOT EXISTS trial_issue BOOLEAN NOT NULL DEFAULT FALSE; -- کاربر مشکل گزارش کرده
ALTER TABLE services ADD COLUMN IF NOT EXISTS period_start TIMESTAMPTZ;
ALTER TABLE services ADD COLUMN IF NOT EXISTS period_end TIMESTAMPTZ;        -- سررسید کسر بعدی
ALTER TABLE services ADD COLUMN IF NOT EXISTS warned BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE services ADD COLUMN IF NOT EXISTS location_key TEXT;
ALTER TABLE services ADD COLUMN IF NOT EXISTS os_key TEXT;
ALTER TABLE services ADD COLUMN IF NOT EXISTS provision_error TEXT;
CREATE INDEX IF NOT EXISTS idx_services_vps ON services(vps_id);

INSERT INTO plans (name, cpu, ram_gb, disk_gb, hourly_price)
SELECT * FROM (VALUES
    ('برنزی', 1, 1, 20, 300),
    ('نقره‌ای', 2, 4, 50, 900),
    ('طلایی', 4, 8, 100, 1800)
) AS v(name, cpu, ram_gb, disk_gb, hourly_price)
WHERE NOT EXISTS (SELECT 1 FROM plans);

-- گزارش‌های کاربران (تاپیک «پیگیری» در گروه مدیریتی)
CREATE TABLE IF NOT EXISTS user_reports (
    id         SERIAL PRIMARY KEY,
    user_id    BIGINT NOT NULL REFERENCES users(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- لوکیشن پیش‌فرض «ایران» (Virtualizor master)؛ فقط اگر هیچ لوکیشنی تعریف نشده باشد
INSERT INTO locations (key, title, serid)
SELECT 'iran', '🇮🇷 ایران', 0
WHERE NOT EXISTS (SELECT 1 FROM locations);

-- ── جداسازی دیتاسنترها (هر ردیف متعلق به یک دیتاسنتر است؛ پیش‌فرض = virtualizor/ایران) ──
ALTER TABLE services     ADD COLUMN IF NOT EXISTS datacenter TEXT NOT NULL DEFAULT 'virtualizor';
ALTER TABLE plans        ADD COLUMN IF NOT EXISTS datacenter TEXT NOT NULL DEFAULT 'virtualizor';
ALTER TABLE locations    ADD COLUMN IF NOT EXISTS datacenter TEXT NOT NULL DEFAULT 'virtualizor';
ALTER TABLE os_templates ADD COLUMN IF NOT EXISTS datacenter TEXT NOT NULL DEFAULT 'virtualizor';
CREATE INDEX IF NOT EXISTS idx_services_dc ON services(datacenter);

-- ── دیتاسنترهای مبتنی بر شناسه‌ی متنی (OpenStack/CGI): شناسه‌ی خارجی سرور، فلور/ایمیج/ریجن ──
ALTER TABLE services     ADD COLUMN IF NOT EXISTS external_id TEXT;                          -- UUID سرور در دیتاسنتر
ALTER TABLE services     ADD COLUMN IF NOT EXISTS dc_meta JSONB NOT NULL DEFAULT '{}'::jsonb; -- مثلاً port_id/network_id
ALTER TABLE plans        ADD COLUMN IF NOT EXISTS dc_ref TEXT;                              -- Flavor ID
ALTER TABLE plans        ADD COLUMN IF NOT EXISTS dc_data JSONB;                            -- داده‌ی مخصوص دیتاسنتر (مثلاً UpCloud: {"zones":[...]})
ALTER TABLE os_templates ADD COLUMN IF NOT EXISTS dc_ref TEXT;                              -- Image ID
ALTER TABLE locations    ADD COLUMN IF NOT EXISTS dc_ref TEXT;                              -- نام Region

-- ── پهنای باند (CGI): قیمت «تمام‌شده»ی سرویس برای هر پلن و سرعت. هزینه‌ی ساعتی/ماهانه‌ی سرویس از همین‌جا می‌آید ──
CREATE TABLE IF NOT EXISTS bandwidth_prices (
    plan_id       INT     NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
    mbps          INT     NOT NULL,                 -- 100 / 1000 / 10000
    hourly_price  BIGINT  NOT NULL,
    monthly_price BIGINT,                           -- خالی = ماهانه برای این سرعت فعال نیست
    qos_ref       TEXT,                             -- (اختیاری) شناسه‌ی QoS policy در Neutron برای اعمال محدودیت سرعت روی پورت
    active        BOOLEAN NOT NULL DEFAULT TRUE,
    PRIMARY KEY (plan_id, mbps)
);

-- ── پنل مدیریت وب: ورود با تأیید در تلگرام (فقط ADMIN_IDS)، نشست‌ها و لاگ عملیات ──
CREATE TABLE IF NOT EXISTS admin_login_requests (
    id          TEXT PRIMARY KEY,                  -- شناسه‌ی عمومی (داخل لینک تلگرام)
    secret_hash TEXT NOT NULL,                     -- هش رازِ مرورگر (کوکی)؛ لینک تنها برای ورود کافی نیست
    status      TEXT NOT NULL DEFAULT 'pending',   -- pending / approved / denied / used
    admin_id    BIGINT,
    ip          TEXT,
    ua          TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at  TIMESTAMPTZ NOT NULL
);
CREATE TABLE IF NOT EXISTS admin_sessions (
    id_hash    TEXT PRIMARY KEY,
    admin_id   BIGINT NOT NULL,
    ip         TEXT,
    ua         TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen  TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_admin_sessions_admin ON admin_sessions(admin_id);
CREATE TABLE IF NOT EXISTS admin_audit (
    id         SERIAL PRIMARY KEY,
    admin_id   BIGINT NOT NULL,
    action     TEXT NOT NULL,
    target     TEXT,
    detail     JSONB,
    ip         TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_admin_audit_created ON admin_audit(created_at DESC);

-- ترافیک مصرفی سرویس‌های CGI (شمارنده‌ی تجمعی از CGI ← مصرف دوره‌ی ۳۰ روزه) و خرید ترافیک اضافه
CREATE TABLE IF NOT EXISTS traffic_usage (
    service_id    INT PRIMARY KEY REFERENCES services(id) ON DELETE CASCADE,
    period_start  TIMESTAMPTZ NOT NULL DEFAULT now(),
    used_bytes    BIGINT NOT NULL DEFAULT 0,
    last_counter  BIGINT,
    last_read_at  TIMESTAMPTZ,
    base_gb       INT NOT NULL DEFAULT 0,
    extra_gb      INT NOT NULL DEFAULT 0,
    notified_80   BOOLEAN NOT NULL DEFAULT FALSE,
    notified_100  BOOLEAN NOT NULL DEFAULT FALSE,
    source        TEXT
);
CREATE TABLE IF NOT EXISTS traffic_purchases (
    id          SERIAL PRIMARY KEY,
    service_id  INT NOT NULL REFERENCES services(id) ON DELETE CASCADE,
    user_id     BIGINT NOT NULL,
    gb          INT NOT NULL,
    amount      BIGINT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_traffic_purchases_service ON traffic_purchases(service_id);

-- ── دفتر تراکنش‌های کیف پول: هر تغییر users.balance (واریز، کسر ساعتی/ماهانه، خرید، ترافیک، بازگشت وجه، تنظیم مدیریت) ──
-- نوع/مرجع را کد با set_config('app.l_kind'/'app.l_ref') می‌گذارد (src/lib/ledger.ts)؛ بدون برچسب = adjust
CREATE TABLE IF NOT EXISTS balance_ledger (
    id            BIGSERIAL PRIMARY KEY,
    user_id       BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount        BIGINT NOT NULL,                  -- مثبت = افزایش موجودی، منفی = کسر
    balance_after BIGINT,                           -- خالی برای سوابق منتقل‌شده از قبل از این نسخه
    kind          TEXT NOT NULL,                    -- deposit / referral / purchase / hourly / monthly / traffic / refund / adjust
    ref_id        INT,                              -- شماره‌ی سرویس (یا پرداخت برای deposit و referral)
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ledger_user_time ON balance_ledger(user_id, created_at DESC, id DESC);

CREATE OR REPLACE FUNCTION trg_balance_ledger() RETURNS trigger AS $fn$
BEGIN
  IF NEW.balance IS DISTINCT FROM OLD.balance THEN
    INSERT INTO balance_ledger (user_id, amount, balance_after, kind, ref_id)
    VALUES (NEW.id, NEW.balance - OLD.balance, NEW.balance,
            COALESCE(NULLIF(current_setting('app.l_kind', true), ''), 'adjust'),
            NULLIF(current_setting('app.l_ref', true), '')::int);
  END IF;
  RETURN NEW;
END
$fn$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS users_balance_ledger ON users;
CREATE TRIGGER users_balance_ledger AFTER UPDATE OF balance ON users FOR EACH ROW EXECUTE FUNCTION trg_balance_ledger();

-- انتقال یک‌باره‌ی سوابق موجود (فقط وقتی دفتر خالی است): واریزهای تأییدشده، پاداش دعوت، تنظیم مدیریت، خرید ترافیک، هزینه‌ی اولیه‌ی خرید سرور و بازگشت وجه ساخت ناموفق.
-- (کسرهای ساعتی/تمدید ماهانه و لغو دوره‌ی تستِ قبل از این نسخه جایی دقیق ثبت نشده بود و در تاریخچه نمی‌آید)
DO $mig$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM balance_ledger) THEN
    INSERT INTO balance_ledger (user_id, amount, kind, ref_id, created_at)
    SELECT user_id, amount, 'deposit', id, COALESCE(approved_at, created_at) FROM payments WHERE status = 'approved'
    UNION ALL SELECT referrer_id, amount, 'referral', NULL, created_at FROM referral_earnings WHERE amount <> 0
    UNION ALL SELECT user_id, amount, 'adjust', NULL, created_at FROM balance_adjustments
    UNION ALL SELECT user_id, -amount, 'traffic', service_id, created_at FROM traffic_purchases
    UNION ALL SELECT user_id, -initial_charge, 'purchase', id, created_at FROM services WHERE initial_charge > 0
    UNION ALL SELECT user_id, initial_charge, 'refund', id, COALESCE(deleted_at, created_at) FROM services WHERE status = 'failed' AND initial_charge > 0;
  END IF;
END
$mig$;

-- ── ایندکس‌های سرعت (کوئری‌های پرتکرار زیر بار کاربر زیاد) ──
CREATE INDEX IF NOT EXISTS idx_services_due_hourly  ON services(last_billed_at) WHERE status='active' AND billing_mode='hourly';
CREATE INDEX IF NOT EXISTS idx_services_due_monthly ON services(period_end)     WHERE status='active' AND billing_mode='monthly';
CREATE INDEX IF NOT EXISTS idx_services_stuck       ON services(created_at)     WHERE status='provisioning';
CREATE INDEX IF NOT EXISTS idx_services_label       ON services((dc_meta->>'label'));
CREATE INDEX IF NOT EXISTS idx_users_referrer       ON users(referrer_id);
CREATE INDEX IF NOT EXISTS idx_referral_referrer    ON referral_earnings(referrer_id);
CREATE INDEX IF NOT EXISTS idx_payments_user        ON payments(user_id);

-- ── احراز هویت (شاهکار) برای خرید سرور ایران؛ verified_at خالی = تأییدنشده ──
CREATE TABLE IF NOT EXISTS user_identity (
    user_id       BIGINT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    first_name    TEXT,
    last_name     TEXT,
    national_code TEXT,
    mobile        TEXT,
    verified_at   TIMESTAMPTZ,
    attempts      INT NOT NULL DEFAULT 0,               -- تعداد استعلام در پنجره‌ی ۲۴ ساعته
    window_start  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ── ترافیک سرورهای ایران: ۱۰ گیگ هدیه، بعد از آن کسر خودکار به ازای هر گیگ ──
CREATE TABLE IF NOT EXISTS iran_traffic (
    service_id   INT PRIMARY KEY REFERENCES services(id) ON DELETE CASCADE,
    used_gb      NUMERIC(14,3) NOT NULL DEFAULT 0,   -- مصرف کل سرور از ابتدا
    last_counter NUMERIC(14,3),                      -- آخرین used_bandwidth پنل
    last_read_at TIMESTAMPTZ,
    last_try_at  TIMESTAMPTZ,
    billed_gb    INT NOT NULL DEFAULT 0,             -- گیگ‌های کسرشده (بعد از هدیه)
    paid         BIGINT NOT NULL DEFAULT 0           -- جمع مبلغ کسرشده (تومان)
);
-- ترافیک تمام پلن‌های CGI نامحدود (-1)
UPDATE plans SET dc_data = COALESCE(dc_data,'{}'::jsonb) || '{"traffic_gb":-1}'::jsonb WHERE datacenter='cgi';

-- ── تیکت پشتیبانی ──
CREATE TABLE IF NOT EXISTS tickets (
    id         SERIAL PRIMARY KEY,
    user_id    BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    subject    TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','closed')),
    dept       TEXT NOT NULL DEFAULT 'فنی',
    priority   TEXT NOT NULL DEFAULT 'متوسط',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS ticket_messages (
    id         SERIAL PRIMARY KEY,
    ticket_id  INT NOT NULL REFERENCES tickets(id) ON DELETE CASCADE,
    admin_id   BIGINT,                                  -- خالی = پیام کاربر
    body       TEXT NOT NULL DEFAULT '',
    photos     JSONB NOT NULL DEFAULT '[]'::jsonb,      -- file_id تلگرام
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tickets_user   ON tickets(user_id);
CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets(status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_ticket_msgs    ON ticket_messages(ticket_id, id);

-- ── پرداخت کریپتو (Zypher) ──
CREATE TABLE IF NOT EXISTS zypher_invoices (
    id         SERIAL PRIMARY KEY,
    user_id    BIGINT NOT NULL REFERENCES users(id),
    amount     BIGINT NOT NULL,                  -- تومان
    fiat_usd   NUMERIC(14,2) NOT NULL,
    invoice_id TEXT UNIQUE,                      -- شناسه‌ی فاکتور در Zypher
    status     TEXT NOT NULL DEFAULT 'pending',  -- pending / paid / expired / failed
    payment_id INT REFERENCES payments(id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    checked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_zypher_pending ON zypher_invoices(status, checked_at);
CREATE INDEX IF NOT EXISTS idx_zypher_user ON zypher_invoices(user_id, created_at);

-- ── کارت‌به‌کارت خودکار (حساب بلو) ──
CREATE TABLE IF NOT EXISTS card_invoices (
    id          SERIAL PRIMARY KEY,
    user_id     BIGINT NOT NULL REFERENCES users(id),
    amount      BIGINT NOT NULL,                  -- مبلغ درخواستی (تومان)
    pay_amount  BIGINT NOT NULL,                  -- مبلغ یکتای قابل واریز (تومان)
    status      TEXT NOT NULL DEFAULT 'waiting',  -- waiting / paid / expired
    bank_tx_id  TEXT UNIQUE,
    payment_id  INT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    expires_at  TIMESTAMPTZ NOT NULL,
    paid_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_card_invoices_open ON card_invoices(status, pay_amount);
-- تنظیمات روش قدیمی کارت‌به‌کارت (رسید + تأیید دستی)
DELETE FROM settings WHERE key IN ('card_number', 'card_owner');

-- مهلت حذف به‌دلیل موجودی کمتر از حداقل شارژ
ALTER TABLE services ADD COLUMN IF NOT EXISTS lowbal_delete_at TIMESTAMPTZ;
