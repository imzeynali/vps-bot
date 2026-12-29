#!/usr/bin/env node
'use strict';
// پل «فقط‌خواندنی» بین ربات و حساب بلو.
// از کلاینت blu-api استفاده می‌کند ولی server.js آن را اجرا نمی‌کند، چون آن سرور مسیرهای
// انتقال وجه و رمز پویا دارد. این‌جا فقط فهرست واریزها روی 127.0.0.1 در دسترس است.
//
//   node bridge.js serve    سرویس HTTP
//   node bridge.js login    ورود اولیه (BLU_USER / BLU_PASS از env، کد پیامکی از ترمینال)
//   node bridge.js logout

const http = require('http');
const path = require('path');
const { timingSafeEqual } = require('crypto');

const LIB = process.env.BLU_API_DIR || path.join(__dirname, 'blu-api');
const P = require(path.join(LIB, 'src', 'proto'));

const text = (v) => (v === undefined || v === null ? '' : Buffer.isBuffer(v) ? v.toString('utf8') : String(v));
const dig = (buf, ...fields) => fields.reduce((b, f) => (Buffer.isBuffer(b) ? P.first(b, f) : undefined), buf);

/** پاسخ خام فهرست تراکنش‌ها ← فقط واریزها (بستانکار). مبلغ به ریال، زمان به ثانیه‌ی یونیکس. */
function parseDeposits(res) {
  const all = P.all(res, 3).map((row) => ({
    id: text(dig(row, 1)),
    direction: text(dig(row, 6, 1)),
    type: text(dig(row, 3, 2)),
    rial: Math.round(Number(text(dig(row, 4, 1, 1, 1)))),
    at: Number(text(dig(row, 5, 1, 1, 1))),
  }));
  return {
    count: all.length,
    oldest: all.reduce((m, r) => (r.at && (!m || r.at < m) ? r.at : m), 0),
    deposits: all
      .filter((r) => r.direction === '2' && r.id && r.rial > 0 && r.at > 0)
      .map(({ direction, ...r }) => r),
  };
}

function makeServer({ api, key, account }) {
  const cache = new Map(); // بانک به درخواست‌های پشت‌سرهم حساس است
  const page = (n) => {
    const hit = cache.get(n);
    if (hit && Date.now() - hit.at < 15_000) return hit.value;
    const value = api.transactions(account, { size: 50, page: n }).then(parseDeposits);
    cache.set(n, { at: Date.now(), value });
    value.catch(() => cache.delete(n));
    return value;
  };
  const authorized = (got) => {
    const a = Buffer.from(String(got || ''));
    const b = Buffer.from(key);
    return a.length === b.length && timingSafeEqual(a, b);
  };

  return http.createServer(async (req, res) => {
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const url = new URL(req.url, 'http://localhost');
    if (req.method !== 'GET') return send(405, { error: 'read-only' });
    if (!authorized(req.headers['x-api-key'])) return send(401, { error: 'unauthorized' });
    if (url.pathname !== '/deposits') return send(404, { error: 'not found' });
    try {
      const since = Number(url.searchParams.get('since')) || 0;
      const deposits = [];
      for (let n = 1; n <= 10; n++) {
        const p = await page(n);
        deposits.push(...p.deposits.filter((d) => d.at >= since));
        if (p.count < 50 || (p.oldest && p.oldest < since)) break;
      }
      send(200, { deposits });
    } catch (e) {
      console.error('deposits failed:', e.status || '', e.message);
      send(502, { error: 'bank unavailable' });
    }
  });
}

async function main(cmd) {
  const { BluClient } = require(path.join(LIB, 'src', 'client'));
  const { Api } = require(path.join(LIB, 'src', 'api'));
  const client = new BluClient();

  if (cmd === 'login') {
    const { BLU_USER: user, BLU_PASS: pass } = process.env;
    if (!user || !pass) throw new Error('BLU_USER and BLU_PASS are required');
    const { token, otp } = await client.login(user, pass);
    if (!token) {
      const rl = require('readline').createInterface({ input: process.stdin, output: process.stdout });
      const code = await new Promise((r) => rl.question('SMS code (OTP): ', r));
      rl.close();
      await client.otpVerify(code.trim(), null, otp);
    }
    // بررسی واقعی: خواندن تراکنش‌ها
    const out = parseDeposits(await new Api(client).transactions(process.env.BLU_ACCOUNT || undefined, { size: 20 }));
    console.log(`Logged in. Read ${out.count} recent transactions (${out.deposits.length} deposits).`);
    return;
  }
  if (cmd === 'logout') {
    await client.logout();
    console.log('Logged out.');
    return;
  }
  if (cmd === 'serve') {
    const key = process.env.BLU_API_KEY || '';
    if (key.length < 16) throw new Error('BLU_API_KEY (16+ chars) is required');
    const port = Number(process.env.PORT || 8088);
    makeServer({ api: new Api(client), key, account: process.env.BLU_ACCOUNT || undefined })
      .listen(port, '127.0.0.1', () => console.log(`blu bridge on 127.0.0.1:${port}`));
    return;
  }
  throw new Error('usage: bridge.js serve|login|logout');
}

module.exports = { parseDeposits, makeServer };
if (require.main === module) {
  main(process.argv[2]).catch((e) => {
    console.error('error:', e.message, e.body ? e.body.toString('utf8').slice(0, 300) : '');
    process.exit(1);
  });
}
