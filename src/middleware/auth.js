import crypto from 'node:crypto';
import { ValidationError } from '../lib/errors.js';

export const COOKIE_NAME = 'spendly_session';
export const SESSION_MS = 90 * 24 * 60 * 60 * 1000;
export const MAX_FAILS = 5;
export const WINDOW_MS = 60 * 1000;

// Returns the stored signing secret, creating it on the first start (6.2 step 3).
export function getSecret(db) {
  const row = db.prepare("SELECT value FROM settings WHERE key = 'secret'").get();
  if (row) return row.value;
  const value = crypto.randomBytes(32).toString('hex');
  db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES ('secret', ?)").run(value);
  return db.prepare("SELECT value FROM settings WHERE key = 'secret'").get().value;
}

// Key = HMAC(secret, APP_PASSWORD): changing the password invalidates every cookie.
export function sessionKey(secret, password) {
  return crypto.createHmac('sha256', secret).update(String(password)).digest();
}

// The token is "<exp>.<signature>", exp in ms since the epoch.
export function makeToken(key, exp) {
  const sig = crypto.createHmac('sha256', key).update(String(exp)).digest('hex');
  return `${exp}.${sig}`;
}

export function verifyToken(key, token, now) {
  if (typeof token !== 'string') return false;
  const m = /^(\d{1,16})\.([0-9a-f]{64})$/.exec(token);
  if (!m) return false;
  const expected = Buffer.from(makeToken(key, m[1]).split('.')[1], 'hex');
  const given = Buffer.from(m[2], 'hex');
  if (!crypto.timingSafeEqual(expected, given)) return false;
  return Number(m[1]) > now;
}

export function passwordMatches(given, expected) {
  const hash = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(hash(given), hash(expected));
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

// Creates everything login needs; `now` is injectable so tests can move the clock.
export function createAuth({ db, password, secure = false, now = Date.now }) {
  // Without this a missing password would become the text "undefined".
  if (typeof password !== 'string' || !password) throw new Error('createApp needs a password.');
  const key = sessionKey(getSecret(db), password);
  const attempts = new Map(); // ip -> { fails: [timestamps], blockedUntil }

  const isLoggedIn = (req) => verifyToken(key, readCookie(req, COOKIE_NAME), now());

  function requireAuth(req, res, next) {
    if (isLoggedIn(req)) return next();
    next(new ValidationError('NOT_LOGGED_IN', 'You are not logged in.', 401));
  }

  const cookieOptions = { httpOnly: true, sameSite: 'lax', secure, path: '/' };

  function login(req, res) {
    const ip = req.ip || 'unknown';
    const t = now();
    let entry = attempts.get(ip);
    if (entry && entry.blockedUntil) {
      if (t < entry.blockedUntil) {
        // Attempts during the block are not counted and do not extend it.
        throw new ValidationError('TOO_MANY_ATTEMPTS', 'Too many attempts, try again in a minute.', 429);
      }
      attempts.delete(ip);
      entry = undefined;
    }
    const given = req.body && typeof req.body === 'object' ? req.body.password : undefined;
    if (typeof given === 'string' && passwordMatches(given, password)) {
      attempts.delete(ip);
      const exp = t + SESSION_MS;
      res.cookie(COOKIE_NAME, makeToken(key, exp), { ...cookieOptions, expires: new Date(exp) });
      return res.json({ ok: true });
    }
    entry = entry || { fails: [], blockedUntil: 0 };
    entry.fails = entry.fails.filter((f) => t - f < WINDOW_MS);
    entry.fails.push(t);
    if (entry.fails.length >= MAX_FAILS) entry.blockedUntil = t + WINDOW_MS;
    attempts.set(ip, entry);
    throw new ValidationError('WRONG_PASSWORD', 'Wrong password.', 401);
  }

  function logout(req, res) {
    res.clearCookie(COOKIE_NAME, cookieOptions);
    res.json({ ok: true });
  }

  function me(req, res) {
    res.json({ loggedIn: isLoggedIn(req) });
  }

  return { requireAuth, login, logout, me };
}
