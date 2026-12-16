require('dotenv').config();
const dns = require('dns');
try {
  dns.setServers(['8.8.8.8', '1.1.1.1']);
} catch (_) {}
const fs = require('fs');
const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const nodemailer = require('nodemailer');
const crypto = require('crypto');
const mongoose = require('mongoose');

const { connectDB } = require('./db');
const { processMitraMessage } = require('./mitraEngine');

const {
    User,
    Subject,
    Plan,
    Session,
    Notification,
    Ticket,
    TopicProgress,
    Subscription
} = require('./models');

process.on('uncaughtException', (err) => {
  console.warn('[Process] Caught exception:', err.message);
});
process.on('unhandledRejection', (reason) => {
  console.warn('[Process] Unhandled rejection:', reason?.message || reason);
});

const app = express();

app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
}));

const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many authentication attempts. Please try again in a few minutes.' }
});

const otpRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many verification attempts. Please wait a few minutes and request a new code.' }
});

function generateId(prefix = '') {
  const token = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  return prefix ? `${prefix}_${token}` : token;
}

function getLocalIstDateStr(input = Date.now()) {
  const d = new Date(input);
  if (isNaN(d.getTime())) return '';
  // Default to IST (UTC+05:30) for exam aspirant backend alignment
  const ist = new Date(d.getTime() + 330 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

// Support Private Network Access and instant preflights for Chrome/Edge on ANY Wi-Fi
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Private-Network', 'true');
  if (req.method === 'OPTIONS') {
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin || '*');
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,Accept,X-Requested-With,Access-Control-Request-Private-Network');
    return res.sendStatus(204);
  }
  next();
});

app.use(cors({
  origin: true,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'Accept', 'X-Requested-With', 'Access-Control-Request-Private-Network']
}));

app.use(express.json({
  limit: '2mb',
  verify: (req, res, buf) => {
    req.rawBody = buf;
  }
}));

if (process.env.NODE_ENV === 'production' &&
    (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)) {
  throw new Error('JWT_SECRET must be configured with at least 32 characters in production.');
}

const secret = process.env.JWT_SECRET || 'development-only-change-this-secret';
const dbFile = path.join(__dirname, '../data/db.json');

let isMongoConnected = false;

function isDbMongo() {
  return mongoose.connection.readyState === 1;
}

// Resilient DB executor: falls back to local JSON only on DB connection/network issues in non-production
async function withDb(mongoFn, jsonFn) {
  if (isDbMongo()) {
    try {
      return await mongoFn();
    } catch (err) {
      const msg = String(err?.message || '').toLowerCase();
      const name = String(err?.name || '');
      const isConnectionErr =
        name.includes('Network') ||
        name.includes('ServerSelection') ||
        name.includes('NotConnected') ||
        msg.includes('buffering timed out') ||
        msg.includes('topology') ||
        msg.includes('econnrefused') ||
        msg.includes('etimedout');

      if (!isConnectionErr || process.env.NODE_ENV === 'production') {
        console.error('[DB Error] MongoDB operation failed:', err.message);
        throw err;
      }

      console.warn(
        `[DB Failover] MongoDB connection failed (${err.message}). Using local db.json.`
      );
      return await jsonFn();
    }
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error('MongoDB is unavailable. Request cannot be processed safely.');
  }

  return await jsonFn();
}

mongoose.connection.on('connected', () => {
  console.log('[MongoDB] Connected to MongoDB Atlas.');
  isMongoConnected = true;
});
mongoose.connection.on('disconnected', () => {
  console.warn('[MongoDB] Connection lost. Seamlessly routing requests to local JSON database.');
  isMongoConnected = false;
});
mongoose.connection.on('error', (err) => {
  console.warn(`[MongoDB] Network error (${err.message}). Using local JSON database.`);
  isMongoConnected = false;
});
mongoose.connection.on('reconnected', () => {
  console.log('[MongoDB] Connection restored. Synchronizing with MongoDB Atlas.');
  isMongoConnected = true;
});

function readJsonDb() {
  try {
    return JSON.parse(fs.readFileSync(dbFile, 'utf8'));
  } catch (err) {
    return { users: [], subjects: [], plans: [], sessions: [], notifications: [], tickets: [] };
  }
}

function writeJsonDb(data) {
  try {
    fs.writeFileSync(dbFile, JSON.stringify(data, null, 2), 'utf8');
  } catch (err) {
    console.error('[JSON DB Write Error]', err.message);
  }
}

// In-memory OTP storage with TTL cleanup
const otpStore = new Map();
const verifiedOtpTargets = new Map();

function canonicalOtpKey(rawTarget) {
  const clean = String(rawTarget || '').trim().toLowerCase();
  if (!clean) return '';
  if (clean.includes('@')) return clean;
  const digits = clean.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function normalizeOtpType(rawType) {
  const t = String(rawType || 'reset-password').trim().toLowerCase();
  if (t === 'forgot' || t === 'reset' || t === 'reset-password') return 'reset-password';
  if (t === 'signup' || t === 'register') return 'signup';
  if (t === 'login' || t === 'login-otp') return 'login';
  return t;
}

function getOtpRecord(rawTarget) {
  const key = canonicalOtpKey(rawTarget);
  return key ? { key, record: otpStore.get(key) } : { key: '', record: null };
}

function deleteOtpRecord(rawTarget, extraKeys = []) {
  const key = canonicalOtpKey(rawTarget);
  if (key) otpStore.delete(key);
  for (const k of extraKeys) {
    const ck = canonicalOtpKey(k);
    if (ck) otpStore.delete(ck);
  }
}

setInterval(() => {
  const now = Date.now();
  for (const [k, v] of otpStore.entries()) {
    if (!v || now > v.expiresAt) otpStore.delete(k);
  }
  for (const [k, v] of verifiedOtpTargets.entries()) {
    if (!v || now > v.expiresAt) verifiedOtpTargets.delete(k);
  }
}, 5 * 60 * 1000).unref();

// Configure Nodemailer SMTP Transport
let realTransporter = null;
let fallbackStartTlsTransporter = null;
if (process.env.SMTP_USER && process.env.SMTP_PASS) {
  const smtpHost = process.env.SMTP_HOST || 'smtp.gmail.com';
  const smtpPort = Number(process.env.SMTP_PORT) || 587;
  const smtpSecure = process.env.SMTP_SECURE === 'true' || smtpPort === 465;

  realTransporter = nodemailer.createTransport({
    host: smtpHost,
    port: smtpPort,
    secure: smtpSecure,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000,
    tls: { rejectUnauthorized: false }
  });

  if (smtpPort === 465) {
    fallbackStartTlsTransporter = nodemailer.createTransport({
      host: smtpHost,
      port: 587,
      secure: false,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
      tls: { rejectUnauthorized: false }
    });
  }
}

async function sendRealEmail(to, subject, html) {
  if (!realTransporter) {
    console.error(`[EMAIL DISPATCH - UNCONFIGURED] Missing SMTP_USER or SMTP_PASS for ${to}`);
    return { sent: false, error: 'Email service is not configured on the server.' };
  }
  const mailOptions = {
    from: process.env.SMTP_FROM || `"Abhyas Tracker" <${process.env.SMTP_USER}>`,
    to,
    subject,
    html
  };
  try {
    const info = await realTransporter.sendMail(mailOptions);
    console.log(`[EMAIL DISPATCH - SUCCESS] Sent to: ${to} | MsgId: ${info.messageId}`);
    return { sent: true, messageId: info.messageId };
  } catch (err) {
    console.error(`[EMAIL DISPATCH - ERROR] Primary SMTP failed for ${to}:`, err.message);
    if (fallbackStartTlsTransporter) {
      try {
        const info = await fallbackStartTlsTransporter.sendMail(mailOptions);
        console.log(`[EMAIL DISPATCH - FALLBACK SUCCESS] Sent to: ${to} | MsgId: ${info.messageId}`);
        return { sent: true, messageId: info.messageId };
      } catch (fallbackErr) {
        console.error(`[EMAIL DISPATCH - FALLBACK ERROR] Failed for ${to}:`, fallbackErr.message);
        return { sent: false, error: fallbackErr.message };
      }
    }
    return { sent: false, error: err.message };
  }
}

function auth(role) {
    return async (req, res, next) => {
        try {
            const t = (req.headers.authorization || '').replace(/^Bearer /, '');
            if (!t) return res.status(401).json({ error: 'Authentication required' });
            const u = jwt.verify(t, secret);
            const dbUser = await withDb(
                () => User.findOne({ id: u.id }, 'id role name email').lean(),
                () => (readJsonDb().users || []).find(x => x.id === u.id)
            );
            if (!dbUser) {
                return res.status(401).json({ error: 'Account session is no longer valid. Please sign in again.' });
            }
            if (role && dbUser.role !== role) {
                return res.status(403).json({ error: 'Forbidden' });
            }
            req.user = {
                id: dbUser.id,
                role: dbUser.role,
                name: dbUser.name || u.name || '',
                email: dbUser.email || u.email || ''
            };
            next();
        } catch {
            return res.status(401).json({ error: 'Authentication required' });
        }
    };
}

function publicUser(u) {
    if (!u) return null;
    const obj = typeof u.toPublicJSON === 'function'
        ? u.toPublicJSON()
        : (typeof u.toJSON === 'function' ? u.toJSON() : { ...u });
    delete obj.passwordHash;
    delete obj._id;
    delete obj.__v;
    return obj;
}

function cleanDoc(doc) {
    if (!doc) return doc;
    const obj = typeof doc.toJSON === 'function' ? doc.toJSON() : { ...doc };
    delete obj._id;
    delete obj.__v;
    return obj;
}

// -------------------------------------------------------------
// Health Check
// -------------------------------------------------------------
app.get('/api/health', (req, res) => {
  const mongoReady = isDbMongo();
  const production = process.env.NODE_ENV === 'production';
  const healthy = mongoReady || !production;
  const provider = (process.env.PAYMENT_PROVIDER || '').trim().toLowerCase();
  const paymentConfigured =
    provider === 'razorpay' &&
    Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);

  res.status(healthy ? 200 : 503).json({
    ok: healthy,
    service: 'Abhyas Tracker API',
    storage: mongoReady ? 'mongodb' : 'local-json',
    databaseConnected: mongoReady,
    paymentConfigured
  });
});

// Network information for connecting physical devices to the backend
app.get('/api/network-info', (req, res) => {
  const os = require('os');
  const nets = os.networkInterfaces();
  const addresses = [];
  const port = process.env.PORT || 4000;
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        addresses.push({ interface: name, ip: net.address, url: `http://${net.address}:${port}/api` });
      }
    }
  }
  res.json({
    ok: true,
    port,
    currentHost: req.hostname,
    addresses,
    primaryUrl: addresses.length > 0 ? addresses[0].url : `http://localhost:${port}/api`
  });
});
// Build robust, injection-safe user lookup queries for both MongoDB and JSON DB fallback
function buildUserLookupQueries(rawTarget) {
  const target = String(rawTarget || '').trim().toLowerCase();
  const digits = target.replace(/\D/g, '');
  const mongoQueries = [];

  if (target.includes('@')) {
    mongoQueries.push({ email: target });
    const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    mongoQueries.push({ email: new RegExp('^' + escaped + '$', 'i') });
  } else if (target) {
    mongoQueries.push({ email: target });
  }

  // Only query phone/mobile if digits is at least 10 numbers long! Never query empty string!
  if (digits.length >= 10) {
    const last10 = digits.slice(-10);
    const tailRegex = new RegExp(`${last10.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`);
    mongoQueries.push({ phone: digits });
    mongoQueries.push({ mobile: digits });
    mongoQueries.push({ phone: last10 });
    mongoQueries.push({ mobile: last10 });
    mongoQueries.push({ phone: tailRegex });
  }

  const jsonMatcher = (u) => {
    if (!u) return false;
    const uEmail = (u.email || '').toLowerCase();
    if (target && uEmail === target) return true;
    if (digits.length >= 10) {
      const last10 = digits.slice(-10);
      const uMobileDigits = String(u.mobile || '').replace(/\D/g, '');
      const uPhoneDigits = String(u.phone || '').replace(/\D/g, '');
      if (uMobileDigits && (uMobileDigits === digits || uMobileDigits.slice(-10) === last10)) return true;
      if (uPhoneDigits && (uPhoneDigits === digits || uPhoneDigits.slice(-10) === last10)) return true;
    }
    return false;
  };

  return { target, digits, mongoQueries, jsonMatcher };
}

// -------------------------------------------------------------
// OTP Verification & Forgot Password
// -------------------------------------------------------------
app.post('/api/auth/send-otp', otpRateLimiter, async (req, res) => {
  const { target, type: rawType = 'forgot', method = 'email' } = req.body || {};
  if (typeof target !== 'string') {
    return res.status(400).json({ error: 'Email address or mobile number is required' });
  }
  const cleanTarget = target.trim().toLowerCase();
  const type = normalizeOtpType(rawType);

  if (!cleanTarget) {
    return res.status(400).json({ error: 'Email address or mobile number is required' });
  }
  if (!['signup', 'login', 'reset-password'].includes(type)) {
    return res.status(400).json({ error: 'Invalid OTP request type' });
  }

  // Generate 6-digit cryptographic random OTP (100000 - 999999 inclusive)
  const code = String(crypto.randomInt(100000, 1000000));
  const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes
  const canonicalKey = canonicalOtpKey(cleanTarget);

  let recipientEmail = cleanTarget;
  let user = null;

  if (cleanTarget.includes('@')) {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanTarget)) {
      return res.status(400).json({ error: 'Please enter a valid email address' });
    }
    let existingUser = null;
    try {
      existingUser = await withDb(
        () => User.findOne({ email: cleanTarget }),
        () => {
          const db = readJsonDb();
          return (db.users || []).find(u => u.email && u.email.toLowerCase() === cleanTarget);
        }
      );
    } catch {}

    if (type === 'signup' && existingUser) {
      return res.status(409).json({
        error: 'An account with this email already exists. Please log in with your password or use Instant OTP Login.'
      });
    }

    if ((type === 'login' || type === 'reset-password') && !existingUser) {
      return res.status(404).json({
        error: `No registered student account found for ${cleanTarget}. Please verify your email address or sign up first!`
      });
    }

    if (type === 'reset-password' && existingUser && existingUser.role === 'admin') {
      return res.status(403).json({
        error: 'Administrator passwords cannot be reset via self-service OTP.'
      });
    }
  } else {
    const lookup = buildUserLookupQueries(cleanTarget);
    if (lookup.digits.length < 10) {
      return res.status(400).json({ error: 'Please enter a valid 10-digit mobile number or email address.' });
    }
    try {
      user = await withDb(
        () => User.findOne({ $or: lookup.mongoQueries }),
        () => (readJsonDb().users || []).find(lookup.jsonMatcher)
      );
    } catch (err) {
      console.warn('[OTP Lookup Warning]', err.message);
    }

    if (type === 'reset-password' && user && user.role === 'admin') {
      return res.status(403).json({
        error: 'Administrator passwords cannot be reset via self-service OTP.'
      });
    }

    if (user && user.email) {
      recipientEmail = user.email.toLowerCase();
    } else if (type === 'signup') {
      recipientEmail = lookup.digits.slice(-10);
    } else {
      return res.status(404).json({
        error: `No registered student account found for mobile ${lookup.digits}. Please sign up first with your email and mobile number!`
      });
    }
  }

  otpStore.set(canonicalKey, {
    code,
    type,
    method,
    expiresAt
  });
  verifiedOtpTargets.delete(canonicalKey);

  console.log(`[AUTH OTP DISPATCH] Channel: ${method} | Type: ${type}`);

  const emailHtml = `
    <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; background: #ffffff;">
      <h2 style="color: #1e3a8a; margin-top: 0; text-align: center;">Abhyas Tracker Security</h2>
      <p style="color: #475569; font-size: 15px;">Your single-use verification code for <strong>${type === 'login' ? 'Instant Sign In' : (type === 'signup' ? 'Account Registration' : 'Password Reset')}</strong> is:</p>
      <div style="text-align: center; margin: 28px 0;">
        <span style="font-size: 34px; font-weight: 800; letter-spacing: 8px; color: #2563eb; background: #eff6ff; padding: 12px 24px; border-radius: 8px; border: 1px dashed #bfdbfe; display: inline-block;">
          ${code}
        </span>
      </div>
      <p style="color: #64748b; font-size: 13px;">This code expires in 10 minutes. For your security, never share this code with anyone.</p>
    </div>
  `;

  if (!recipientEmail.includes('@')) {
    deleteOtpRecord(canonicalKey);
    return res.status(400).json({
      error: 'Please enter a valid email address so we can send your verification code.'
    });
  }

  const emailResult = await sendRealEmail(
    recipientEmail,
    `Your Abhyas Verification Code: ${code}`,
    emailHtml
  );

  if (!emailResult.sent) {
    deleteOtpRecord(canonicalKey);
    return res.status(502).json({
      error: 'Unable to send verification email right now. Please try again in a moment.'
    });
  }

  res.json({
    success: true,
    delivered: true,
    message: (method === 'mobile' || !cleanTarget.includes('@'))
      ? `Verification code dispatched to ${recipientEmail}. Check your inbox!`
      : `Verification code sent to ${cleanTarget}. Please check your inbox & spam folder.`
  });
});

app.post('/api/auth/verify-otp', otpRateLimiter, (req, res) => {
  const { target, type: expectedType } = req.body || {};
  const code = req.body?.code || req.body?.otp;
  if (typeof target !== 'string' || (typeof code !== 'string' && typeof code !== 'number')) {
    return res.status(400).json({ error: 'Target and verification code are required.' });
  }
  const cleanCode = String(code).trim();
  const { key, record } = getOtpRecord(target);

  if (!record) {
    return res.status(400).json({ error: 'No active code found for this account. Please request a new code.' });
  }

  if (expectedType && normalizeOtpType(expectedType) !== record.type) {
    return res.status(400).json({ error: 'Verification code does not match this flow. Please request a new code.' });
  }

  if (Date.now() > record.expiresAt) {
    otpStore.delete(key);
    return res.status(400).json({ error: 'Verification code has expired. Please request a new code.' });
  }

  if (record.code !== cleanCode) {
    return res.status(400).json({ error: 'Incorrect verification code. Please check and try again.' });
  }

  // Consume single-use OTP immediately and record short-lived verification state for multi-step signup/reset
  otpStore.delete(key);
  if (record.type === 'signup' || record.type === 'reset-password') {
    verifiedOtpTargets.set(key, {
      type: record.type,
      code: cleanCode,
      expiresAt: Date.now() + 10 * 60 * 1000
    });
  }

  res.json({ success: true, verified: true });
});

app.post('/api/auth/login-otp', otpRateLimiter, async (req, res) => {
  const { target } = req.body || {};
  const code = req.body?.code || req.body?.otp;
  if (typeof target !== 'string' || (typeof code !== 'string' && typeof code !== 'number')) {
    return res.status(400).json({ error: 'Email/mobile and OTP code are required.' });
  }
  const cleanTarget = target.trim().toLowerCase();
  const cleanCode = String(code).trim();
  const { key, record } = getOtpRecord(cleanTarget);

  if (!record || record.type !== 'login' || Date.now() > record.expiresAt || record.code !== cleanCode) {
    return res.status(401).json({ error: 'Invalid or expired OTP code.' });
  }

  otpStore.delete(key);

  try {
    const lookup = buildUserLookupQueries(cleanTarget);
    if (!lookup.mongoQueries.length) {
      return res.status(400).json({ error: 'Please enter a valid email or mobile number.' });
    }
    const user = await withDb(
      () => User.findOne({ $or: lookup.mongoQueries }),
      () => (readJsonDb().users || []).find(lookup.jsonMatcher)
    );

    if (!user) {
      return res.status(404).json({ error: 'No account found. Please sign up first.' });
    }

    const token = jwt.sign(
      { id: user.id, role: user.role, name: user.name, email: user.email },
      secret,
      { expiresIn: '7d' }
    );
    res.json({ token, user: publicUser(user) });
  } catch (err) {
    res.status(500).json({ error: 'Login failed: ' + err.message });
  }
});

app.post('/api/auth/reset-password', otpRateLimiter, async (req, res) => {
  const { target, newPassword } = req.body || {};
  const code = req.body?.code || req.body?.otp;
  if (typeof target !== 'string' || typeof newPassword !== 'string') {
    return res.status(400).json({ error: 'Valid target and password are required.' });
  }
  const cleanTarget = target.trim().toLowerCase();
  const cleanCode = String(code || '').trim();
  const cleanPass = newPassword.trim();

  if (!cleanPass || cleanPass.length < 6) {
    return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
  }

  const key = canonicalOtpKey(cleanTarget);
  const activeOtp = otpStore.get(key);
  const preVerified = verifiedOtpTargets.get(key);

  const validActive =
    activeOtp &&
    activeOtp.type === 'reset-password' &&
    Date.now() <= activeOtp.expiresAt &&
    activeOtp.code === cleanCode;
  const validVerified =
    preVerified &&
    preVerified.type === 'reset-password' &&
    Date.now() <= preVerified.expiresAt &&
    preVerified.code === cleanCode;

  if (!validActive && !validVerified) {
    return res.status(400).json({ error: 'Invalid or expired verification session. Please verify your OTP again.' });
  }

  otpStore.delete(key);
  verifiedOtpTargets.delete(key);

  try {
    const lookup = buildUserLookupQueries(cleanTarget);
    if (!lookup.mongoQueries.length) {
      return res.status(400).json({ error: 'Valid email or mobile number required.' });
    }
    const newHash = bcrypt.hashSync(cleanPass, 10);

    const outcome = await withDb(
      async () => {
        const user = await User.findOne({ $or: lookup.mongoQueries });
        if (!user) return { found: false };
        if (user.role === 'admin') return { forbidden: true };
        user.passwordHash = newHash;
        await user.save();
        // Also mirror to local db.json
        const db = readJsonDb();
        const uInDb = (db.users || []).find(lookup.jsonMatcher);
        if (uInDb) {
          uInDb.passwordHash = newHash;
          writeJsonDb(db);
        }
        return { found: true };
      },
      () => {
        const db = readJsonDb();
        const user = (db.users || []).find(lookup.jsonMatcher);
        if (!user) return { found: false };
        if (user.role === 'admin') return { forbidden: true };
        user.passwordHash = newHash;
        writeJsonDb(db);
        return { found: true };
      }
    );

    if (outcome.forbidden) {
      return res.status(403).json({ error: 'Administrator passwords cannot be reset via self-service OTP.' });
    }
    if (!outcome.found) return res.status(404).json({ error: 'Account not found.' });

    console.log('[AUTH PASSWORD RESET] Password updated successfully.');
    res.json({ success: true, message: 'Password updated successfully! You can now sign in with your new password.' });
  } catch (err) {
    res.status(500).json({ error: 'Password update failed: ' + err.message });
  }
});

// -------------------------------------------------------------
// Authentication & User Account Routes
// -------------------------------------------------------------
app.post('/api/auth/register', authRateLimiter, async (req, res) => {
    try {
        const { name, email, password, phone, mobile, gender } = req.body || {};
        if (typeof name !== 'string' || typeof email !== 'string' || typeof password !== 'string') {
            return res.status(400).json({ error: 'Name, email, and password (6+ characters) required' });
        }
        const cleanName = name.trim();
        const normalizedEmail = email.trim().toLowerCase();
        const cleanPassword = password.trim();
        if (!cleanName || cleanName.length < 2 || !normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || cleanPassword.length < 6) {
            return res.status(400).json({ error: 'Valid name, email address, and password (6+ characters) required' });
        }
        const cleanPhone = String(phone || mobile || '').trim();
        const hash = bcrypt.hashSync(cleanPassword, 10);
        const isGirlName = /^(bhumika|pooja|priya|sneha|shreya|anita|sunita|radha|rani|komal|kajal|deepa|divya|aarti|jyoti|kavita|swati|neha|rupali|pranita|pratiksha|ashwini|monika|pallavi|sheetal|rohini|smita|sonali|anuradha|varsha|megha|namrata|tejaswini|manisha|shubhangi|vaishali|renuka|sayali|shital|rutuja|sakshi|tanvi|akanksha|aishwarya|ananya|diya|ishita|anushka|ria|riya|aditi)\b/i.test(cleanName);
        const userGender = typeof gender === 'string' && gender ? (gender.toLowerCase().includes('boy') ? 'boy' : 'girl') : (isGirlName ? 'girl' : 'boy');
        const newUser = {
            id: generateId('usr'),
            name: cleanName,
            email: normalizedEmail,
            phone: cleanPhone,
            mobile: cleanPhone,
            role: 'student',
            gender: userGender,
            passwordHash: hash
        };

        const registered = await withDb(
            async () => {
                const existing = await User.findOne({ email: normalizedEmail });
                if (existing) return { conflict: true };
                const created = await User.create(newUser);
                // Also mirror to local db
                const db = readJsonDb();
                db.users = db.users || [];
                if (!db.users.some(u => u.email && u.email.toLowerCase() === normalizedEmail)) {
                    db.users.push(newUser);
                    writeJsonDb(db);
                }
                return { user: created };
            },
            () => {
                const db = readJsonDb();
                db.users = db.users || [];
                if (db.users.some(u => u.email && u.email.toLowerCase() === normalizedEmail)) {
                    return { conflict: true };
                }
                db.users.push(newUser);
                writeJsonDb(db);
                return { user: newUser };
            }
        );

        if (registered.conflict) {
            return res.status(409).json({ error: 'Email already registered' });
        }
        verifiedOtpTargets.delete(canonicalOtpKey(normalizedEmail));
        const createdUser = registered.user;
        const token = jwt.sign(
            { id: createdUser.id, role: createdUser.role, name: createdUser.name, email: createdUser.email },
            secret,
            { expiresIn: '7d' }
        );
        console.log(`[AUTH REGISTER SUCCESS] Registered new student: ${createdUser.id}`);
        return res.status(201).json({ token, user: publicUser(createdUser) });
    } catch (err) {
        if (err.code === 11000) {
            return res.status(409).json({ error: 'Email already registered' });
        }
        res.status(500).json({ error: 'Registration failed: ' + err.message });
    }
});

app.post('/api/auth/login', authRateLimiter, async (req, res) => {
    try {
        const { email, password } = req.body || {};
        if (typeof email !== 'string' || typeof password !== 'string') {
            return res.status(400).json({ error: 'Please enter both your email/phone and password.' });
        }
        const rawTarget = email.trim().toLowerCase();
        const cleanPassword = password.trim();
        if (!rawTarget || !cleanPassword) {
            return res.status(400).json({ error: 'Please enter both your email/phone and password.' });
        }

        const lookup = buildUserLookupQueries(rawTarget);
        if (!lookup.mongoQueries.length) {
            return res.status(400).json({ error: 'Please enter a valid email or 10-digit mobile number.' });
        }

        const user = await withDb(
            () => User.findOne({ $or: lookup.mongoQueries }),
            () => (readJsonDb().users || []).find(lookup.jsonMatcher)
        );

        if (!user) {
            console.warn(`[AUTH LOGIN FAILED] Target "${rawTarget.slice(0, 3)}***" - No account found.`);
            return res.status(401).json({ error: 'No account found with this email or mobile number. Please check your credentials or sign up.' });
        }

        // Check bcrypt password comparison
        let passwordMatches = false;
        if (user.passwordHash) {
            passwordMatches = bcrypt.compareSync(cleanPassword, user.passwordHash) ||
                              bcrypt.compareSync(password, user.passwordHash);
        }

        if (!passwordMatches) {
            const roleLabel = user.role === 'admin' ? 'administrator' : 'student';
            const hint = user.role === 'admin'
                ? 'Please verify your administrator password.'
                : 'Please verify your password or use Forgot Password to reset it.';
            console.warn(`[AUTH LOGIN FAILED] User ID: ${user.id} | Role: ${user.role} | Password match: false`);
            return res.status(401).json({
                error: `Incorrect password for this ${roleLabel} account. ${hint}`
            });
        }

        console.log(`[AUTH LOGIN SUCCESS] User ID: ${user.id} | Role: ${user.role} | Storage: ${isDbMongo() ? 'mongodb' : 'local-json'}`);

        res.json({
            token: jwt.sign(
                { id: user.id, role: user.role, name: user.name, email: user.email },
                secret,
                { expiresIn: '7d' }
            ),
            user: publicUser(user)
        });
    } catch (err) {
        console.error('[AUTH LOGIN ERROR]', err.message);
        res.status(500).json({ error: 'Login failed: ' + err.message });
    }
});

app.get(['/api/me', '/api/users/me'], auth(), async (req, res) => {
    try {
        const u = await withDb(
            () => User.findOne({ id: req.user.id }),
            () => (readJsonDb().users || []).find(x => x.id === req.user.id)
        );
        if (!u) return res.status(404).json({ error: 'User not found' });

        // Authoritative synchronization with Subscription collection (MongoDB active)
        try {
            if (isDbMongo() && Subscription) {
                const now = new Date();
                const activeSub = await Subscription.findOne({
                    userId: u.id,
                    status: { $in: ['active', 'cancellation_scheduled'] },
                    expiryDate: { $gt: now }
                }).sort({ expiryDate: -1 });

                if (activeSub) {
                    const expiryIso = activeSub.expiryDate.toISOString();
                    if (u.subscriptionTier !== 'premium' || u.subscriptionPlan !== activeSub.planName || u.subscriptionExpiresAt !== expiryIso) {
                        u.subscriptionTier = 'premium';
                        u.subscriptionPlan = activeSub.planName;
                        u.subscriptionExpiresAt = expiryIso;
                        await u.save?.().catch(() => {});
                    }
                } else {
                    if (u.subscriptionTier && u.subscriptionTier !== 'free') {
                        u.subscriptionTier = 'free';
                        u.subscriptionPlan = '';
                        u.subscriptionExpiresAt = '';
                        await u.save?.().catch(() => {});
                    }
                }
            }
        } catch (subErr) {
            console.warn('[Sync Subscription in /api/me warning]:', subErr.message);
        }

        res.json({ user: publicUser(u) });
    } catch (err) {
        res.status(500).json({ error: 'Failed to retrieve profile' });
    }
});
app.patch(['/api/me', '/api/users/me'], auth(), async (req, res) => {
    try {
        const allowedFields = [
            'name',
            'email',
            'phone',
            'examTarget',
            'preferredSubjects'
        ];

        const suppliedFields = allowedFields.filter(
            (field) => Object.prototype.hasOwnProperty.call(req.body || {}, field)
        );

        if (suppliedFields.length === 0) {
            return res.status(400).json({ error: 'No profile fields supplied' });
        }

        const updates = {};

        for (const field of suppliedFields) {
            const value = req.body[field];

            if (typeof value !== 'string') {
                return res.status(400).json({ error: `Invalid ${field}` });
            }

            const trimmed = value.trim();

            if (field === 'name') {
                if (trimmed.length < 2 || trimmed.length > 100) {
                    return res.status(400).json({ error: 'Name must be between 2 and 100 characters' });
                }
                updates.name = trimmed;
            }

            if (field === 'email') {
                const normalizedEmail = trimmed.toLowerCase();
                if (
                    normalizedEmail.length > 254 ||
                    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
                ) {
                    return res.status(400).json({ error: 'Enter a valid email address' });
                }

                const existing = await withDb(
                    () => User.findOne({ email: normalizedEmail, id: { $ne: req.user.id } }),
                    () => (readJsonDb().users || []).find(x => (x.email || '').toLowerCase() === normalizedEmail && x.id !== req.user.id)
                );

                if (existing) {
                    return res.status(409).json({ error: 'Email already registered' });
                }

                updates.email = normalizedEmail;
            }

            if (field === 'phone') {
                if (trimmed && !/^[+]?[0-9\s()-]{7,20}$/.test(trimmed)) {
                    return res.status(400).json({ error: 'Enter a valid phone number' });
                }
                updates.phone = trimmed;
                updates.mobile = trimmed;
            }

            if (field === 'examTarget') {
                if (!trimmed || trimmed.length > 100) {
                    return res.status(400).json({ error: 'Exam target is required and must be under 100 characters' });
                }
                updates.examTarget = trimmed;
            }

            if (field === 'preferredSubjects') {
                if (!trimmed || trimmed.length > 500) {
                    return res.status(400).json({ error: 'Preferred subjects are required and must be under 500 characters' });
                }
                updates.preferredSubjects = trimmed;
            }
        }

        const user = await withDb(
            async () => {
                const mongoUpdates = { ...updates };
                delete mongoUpdates.mobile;
                const doc = await User.findOneAndUpdate(
                    { id: req.user.id },
                    { $set: mongoUpdates },
                    { returnDocument: 'after', runValidators: true }
                );
                if (doc && (updates.email || updates.name) && Subscription) {
                    const subSet = {};
                    if (updates.email) subSet.userEmail = updates.email;
                    if (updates.name) subSet.userName = updates.name;
                    await Subscription.updateMany({ userId: req.user.id }, { $set: subSet }).catch(() => {});
                }
                const db = readJsonDb();
                const uInDb = (db.users || []).find(x => x.id === req.user.id);
                if (uInDb) {
                    Object.assign(uInDb, updates);
                    writeJsonDb(db);
                }
                return doc ? publicUser(doc) : null;
            },
            () => {
                const db = readJsonDb();
                const uInDb = (db.users || []).find(x => x.id === req.user.id);
                if (!uInDb) return null;
                Object.assign(uInDb, updates);
                writeJsonDb(db);
                return publicUser(uInDb);
            }
        );

        if (!user) {
            return res.status(404).json({ error: 'User not found' });
        }

        return res.json({ user });
    } catch (err) {
        if (err.code === 11000) {
            return res.status(409).json({ error: 'Email already registered' });
        }

        console.error('Profile update failed:', err.message);
        return res.status(500).json({ error: 'Failed to update profile' });
    }
});

// Self account deletion with cascade cleanup
app.delete(['/api/users/me', '/api/me'], auth(), async (req, res) => {
    try {
        const uid = req.user.id;
        const deleted = await withDb(
            async () => {
                const u = await User.findOneAndDelete({ id: uid });
                if (u) {
                    await Promise.allSettled([
                        Plan.deleteMany({ userId: uid }),
                        Session.deleteMany({ userId: uid }),
                        TopicProgress.deleteMany({ userId: uid }),
                        Ticket.deleteMany({ userId: uid }),
                        Subscription.updateMany(
                            { userId: uid, status: { $in: ['active', 'cancellation_scheduled'] } },
                            { $set: { status: 'cancelled', notes: 'User account deleted' } }
                        )
                    ]);
                }
                const db = readJsonDb();
                const idx = (db.users || []).findIndex(x => x.id === uid);
                if (idx !== -1) {
                    db.users.splice(idx, 1);
                }
                db.plans = (db.plans || []).filter(p => p.userId !== uid);
                db.sessions = (db.sessions || []).filter(s => s.userId !== uid);
                db.topicProgress = (db.topicProgress || []).filter(tp => tp.userId !== uid);
                db.tickets = (db.tickets || []).filter(t => t.userId !== uid);
                writeJsonDb(db);
                return !!u;
            },
            () => {
                const db = readJsonDb();
                const idx = (db.users || []).findIndex(x => x.id === uid);
                if (idx === -1) return false;
                db.users.splice(idx, 1);
                db.plans = (db.plans || []).filter(p => p.userId !== uid);
                db.sessions = (db.sessions || []).filter(s => s.userId !== uid);
                db.topicProgress = (db.topicProgress || []).filter(tp => tp.userId !== uid);
                db.tickets = (db.tickets || []).filter(t => t.userId !== uid);
                writeJsonDb(db);
                return true;
            }
        );
        if (!deleted) return res.status(404).json({ error: 'User not found' });
        res.json({ ok: true, message: 'Account deleted successfully' });
    } catch (err) {
        res.status(500).json({ error: 'Failed to delete account' });
    }
});

// -------------------------------------------------------------
// Subjects Routes & Canonical Seed Data
// -------------------------------------------------------------
const CANONICAL_SUBJECTS = [
    // UPSC Civil Services (9 Subjects)
    { id: 'upsc-history-culture', name: 'History and Culture', exam: 'UPSC', paper: 'GS Paper I', topics: 6, completed: 0 },
    { id: 'upsc-geography', name: 'Geography', exam: 'UPSC', paper: 'GS Paper I', topics: 6, completed: 0 },
    { id: 'upsc-polity', name: 'Indian Polity and Governance', exam: 'UPSC', paper: 'GS Paper II', topics: 6, completed: 0 },
    { id: 'upsc-economy', name: 'Indian Economy', exam: 'UPSC', paper: 'GS Paper III', topics: 6, completed: 0 },
    { id: 'upsc-environment', name: 'Environment and Ecology', exam: 'UPSC', paper: 'GS Paper III', topics: 5, completed: 0 },
    { id: 'upsc-science-tech', name: 'Science and Technology', exam: 'UPSC', paper: 'GS Paper III', topics: 5, completed: 0 },
    { id: 'upsc-current-affairs', name: 'Current Affairs', exam: 'UPSC', paper: 'GS Paper I-IV', topics: 5, completed: 0 },
    { id: 'upsc-csat', name: 'CSAT (Prelims Paper II)', exam: 'UPSC', paper: 'Prelims Paper II', topics: 6, completed: 0 },
    { id: 'upsc-ethics', name: 'Ethics, Integrity and Aptitude (Mains)', exam: 'UPSC', paper: 'GS Paper IV', topics: 5, completed: 0 },

    // MPSC Maharashtra State Services (9 Subjects)
    { id: 'mpsc-history', name: 'Maharashtra and Indian History', exam: 'MPSC', paper: 'GS Paper I', topics: 6, completed: 0 },
    { id: 'mpsc-geography', name: 'Maharashtra and Indian Geography', exam: 'MPSC', paper: 'GS Paper I', topics: 6, completed: 0 },
    { id: 'mpsc-polity', name: 'Constitution & Administration', exam: 'MPSC', paper: 'GS Paper II', topics: 6, completed: 0 },
    { id: 'mpsc-economy', name: 'Indian and Maharashtra Economy', exam: 'MPSC', paper: 'GS Paper IV', topics: 6, completed: 0 },
    { id: 'mpsc-marathi', name: 'Marathi Language', exam: 'MPSC', paper: 'Language Paper I', topics: 5, completed: 0 },
    { id: 'mpsc-english', name: 'English Language', exam: 'MPSC', paper: 'Language Paper II', topics: 5, completed: 0 },
    { id: 'mpsc-aptitude', name: 'Aptitude and Reasoning', exam: 'MPSC', paper: 'CSAT Paper II', topics: 6, completed: 0 },
    { id: 'mpsc-environment-science', name: 'Environment and Science', exam: 'MPSC', paper: 'GS Paper IV', topics: 5, completed: 0 },
    { id: 'mpsc-current-affairs', name: 'Current Affairs', exam: 'MPSC', paper: 'GS Paper I-IV', topics: 5, completed: 0 }
];

app.get('/api/subjects', auth(), async (req, res) => {
    try {
        let subjects = await withDb(
            async () => {
                let list = (await Subject.find().lean()).map(cleanDoc);
                if (!list || list.length === 0) {
                    try {
                        await Subject.insertMany(CANONICAL_SUBJECTS);
                        list = (await Subject.find().lean()).map(cleanDoc);
                    } catch (e) {
                        list = CANONICAL_SUBJECTS;
                    }
                }
                return list;
            },
            () => {
                const db = readJsonDb();
                if (!db.subjects || db.subjects.length === 0) {
                    db.subjects = CANONICAL_SUBJECTS;
                    writeJsonDb(db);
                }
                return db.subjects;
            }
        );
        const list = (subjects && subjects.length > 0) ? subjects : CANONICAL_SUBJECTS;
        res.json(list);
    } catch (err) {
        res.json(CANONICAL_SUBJECTS);
    }
});

// -------------------------------------------------------------
// Study Plan Routes
// -------------------------------------------------------------
app.get('/api/plan', auth(), async (req, res) => {
    try {
        const plans = await withDb(
            async () => (await Plan.find({ userId: req.user.id }).lean()).map(cleanDoc),
            () => (readJsonDb().plans || []).filter(p => p.userId === req.user.id)
        );
        res.json(plans);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch plans' });
    }
});

app.post('/api/plan', auth(), async (req, res) => {
    try {
        const { title, minutes, date, subjectId, priority, exam } = req.body || {};
        const cleanTitle = typeof title === 'string' ? title.trim() : '';
        const numMins = Number(minutes);
        if (!cleanTitle || !Number.isFinite(numMins) || numMins <= 0 || numMins > 1440) {
            return res.status(400).json({ error: 'Valid title and minutes (1-1440) required' });
        }
        const planDate = (typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date.trim()))
            ? date.trim()
            : getLocalIstDateStr();
        const newPlan = {
            id: generateId('pln'),
            userId: req.user.id,
            title: cleanTitle,
            minutes: numMins,
            date: planDate,
            subjectId: subjectId || null,
            priority: priority || 'Medium',
            exam: exam || (String(subjectId || '').startsWith('mpsc') ? 'MPSC' : 'UPSC'),
            done: false
        };
        const result = await withDb(
            async () => {
                const obj = await Plan.create(newPlan);
                const db = readJsonDb();
                db.plans = db.plans || [];
                db.plans.push(newPlan);
                writeJsonDb(db);
                return cleanDoc(obj);
            },
            () => {
                const db = readJsonDb();
                db.plans = db.plans || [];
                db.plans.push(newPlan);
                writeJsonDb(db);
                return newPlan;
            }
        );
        res.status(201).json(result);
    } catch (err) {
        res.status(500).json({ error: 'Failed to create plan' });
    }
});

app.patch('/api/plan/:id', auth(), async (req, res) => {
    try {
        const updates = {};
        if (Object.prototype.hasOwnProperty.call(req.body || {}, 'done')) {
            updates.done = !!req.body.done;
        }
        if (typeof req.body?.title === 'string' && req.body.title.trim()) {
            updates.title = req.body.title.trim();
        }
        if (req.body?.minutes !== undefined) {
            const m = Number(req.body.minutes);
            if (!Number.isFinite(m) || m <= 0 || m > 1440) {
                return res.status(400).json({ error: 'Minutes must be 1-1440' });
            }
            updates.minutes = m;
        }
        if (typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date.trim())) {
            updates.date = req.body.date.trim();
        }
        if (typeof req.body?.priority === 'string' && req.body.priority.trim()) {
            updates.priority = req.body.priority.trim();
        }
        if (Object.keys(updates).length === 0) {
            return res.status(400).json({ error: 'No valid plan fields provided' });
        }

        const result = await withDb(
            async () => {
                const x = await Plan.findOneAndUpdate(
                    { id: req.params.id, userId: req.user.id },
                    { $set: updates },
                    { returnDocument: 'after' }
                );
                const db = readJsonDb();
                const item = (db.plans || []).find(p => p.id === req.params.id && p.userId === req.user.id);
                if (item) {
                    Object.assign(item, updates);
                    writeJsonDb(db);
                }
                return x ? cleanDoc(x) : item;
            },
            () => {
                const db = readJsonDb();
                const item = (db.plans || []).find(p => p.id === req.params.id && p.userId === req.user.id);
                if (!item) return null;
                Object.assign(item, updates);
                writeJsonDb(db);
                return item;
            }
        );
        if (!result) return res.status(404).json({ error: 'Not found' });
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: 'Failed to update plan' });
    }
});

app.delete('/api/plan/:id', auth(), async (req, res) => {
    try {
        const ok = await withDb(
            async () => {
                const removed = await Plan.findOneAndDelete({ id: req.params.id, userId: req.user.id });
                const db = readJsonDb();
                const idx = (db.plans || []).findIndex(p => p.id === req.params.id && p.userId === req.user.id);
                if (idx !== -1) {
                    db.plans.splice(idx, 1);
                    writeJsonDb(db);
                }
                return !!removed || idx !== -1;
            },
            () => {
                const db = readJsonDb();
                const idx = (db.plans || []).findIndex(p => p.id === req.params.id && p.userId === req.user.id);
                if (idx === -1) return false;
                db.plans.splice(idx, 1);
                writeJsonDb(db);
                return true;
            }
        );
        if (!ok) return res.status(404).json({ error: 'Plan not found' });
        res.json({ ok: true, id: req.params.id });
    } catch (err) {
        res.status(500).json({ error: 'Failed to delete plan' });
    }
});

// -------------------------------------------------------------
// Topic Progress Routes (Syllabus topic mastery & revision tracking)
// -------------------------------------------------------------
app.get('/api/topic-progress', auth(), async (req, res) => {
    try {
        const list = await withDb(
            async () => (await TopicProgress.find({ userId: req.user.id }).lean()).map(cleanDoc),
            () => (readJsonDb().topicProgress || []).filter(item => item.userId === req.user.id)
        );
        res.json(list);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch topic progress: ' + err.message });
    }
});

const handleTopicProgressUpdate = async (req, res) => {
    const allowedStatuses = ['Not Started', 'In Progress', 'Completed', 'To Revise'];
    const { status, subjectId, targetDate, timeSpentMinutes, revisionCount, completionPercentage } = req.body || {};
    const topicId = String(req.params.topicId || '').trim();
    if (!topicId) {
        return res.status(400).json({ error: 'Topic ID is required' });
    }
    if (!allowedStatuses.includes(status)) {
        return res.status(400).json({ error: 'Invalid topic status' });
    }
    const safeMinutes = Math.max(0, Number(timeSpentMinutes) || 0);
    const safeRevisions = Math.max(0, Number(revisionCount) || 0);
    const updateFields = {
        status,
        subjectId: subjectId || null,
        targetDate: targetDate || null,
        timeSpentMinutes: safeMinutes,
        revisionCount: safeRevisions,
        completionPercentage: completionPercentage !== undefined
            ? Math.max(0, Math.min(100, Number(completionPercentage) || 0))
            : (status === 'Completed' ? 100 : status === 'In Progress' ? 50 : status === 'To Revise' ? 75 : 0),
        updatedAt: new Date().toISOString()
    };

    try {
        const newEntryId = generateId('tp');
        const result = await withDb(
            async () => {
                const saved = await TopicProgress.findOneAndUpdate(
                    { userId: req.user.id, topicId },
                    { $set: updateFields, $setOnInsert: { id: newEntryId, userId: req.user.id, topicId } },
                    { upsert: true, returnDocument: 'after', runValidators: true }
                );
                const db = readJsonDb();
                db.topicProgress = db.topicProgress || [];
                let item = db.topicProgress.find(entry => entry.userId === req.user.id && entry.topicId === topicId);
                if (item) {
                    Object.assign(item, updateFields);
                } else {
                    db.topicProgress.push({ id: newEntryId, userId: req.user.id, topicId, ...updateFields });
                }
                writeJsonDb(db);
                return cleanDoc(saved);
            },
            () => {
                const db = readJsonDb();
                db.topicProgress = db.topicProgress || [];
                let item = db.topicProgress.find(entry => entry.userId === req.user.id && entry.topicId === topicId);
                if (item) {
                    Object.assign(item, updateFields);
                } else {
                    item = { id: newEntryId, userId: req.user.id, topicId, ...updateFields };
                    db.topicProgress.push(item);
                }
                writeJsonDb(db);
                return item;
            }
        );
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: 'Failed to update topic progress: ' + err.message });
    }
};

app.patch('/api/topic-progress/:topicId', auth(), handleTopicProgressUpdate);
app.post('/api/topic-progress/:topicId', auth(), handleTopicProgressUpdate);
app.patch('/api/topics/progress/:topicId', auth(), handleTopicProgressUpdate);
app.post('/api/topics/progress/:topicId', auth(), handleTopicProgressUpdate);

// -------------------------------------------------------------
// Study Session Routes
// -------------------------------------------------------------
app.get('/api/sessions', auth(), async (req, res) => {
    try {
        const sessions = await withDb(
            async () => (await Session.find({ userId: req.user.id }).sort({ startedAt: -1 }).lean()).map(cleanDoc),
            () => (readJsonDb().sessions || [])
                .filter(s => s.userId === req.user.id)
                .sort((a, b) => (b.startedAt || '').localeCompare(a.startedAt || ''))
        );
        res.json(sessions);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch sessions' });
    }
});

app.post('/api/sessions', auth(), async (req, res) => {
    try {
        const { subjectId, minutes, mode, focusScore, startedAt, durationSeconds, activity, note, clientSessionId } = req.body || {};
        const m = Number(minutes);
        if (!Number.isFinite(m) || m <= 0 || m > 1440) {
            return res.status(400).json({ error: 'Minutes must be 1–1440' });
        }
        let validStartedAt = new Date().toISOString();
        if (startedAt) {
            const parsedStart = new Date(startedAt);
            if (isNaN(parsedStart.getTime())) {
                return res.status(400).json({ error: 'Invalid startedAt timestamp' });
            }
            if (parsedStart.getTime() > Date.now() + 5 * 60 * 1000) {
                return res.status(400).json({ error: 'Session start time cannot be in the future' });
            }
            validStartedAt = parsedStart.toISOString();
        }
        const cleanClientId = typeof clientSessionId === 'string' && clientSessionId.trim() ? clientSessionId.trim() : null;
        if (cleanClientId) {
            const existing = await withDb(
                () => Session.findOne({ userId: req.user.id, clientSessionId: cleanClientId }).lean(),
                () => (readJsonDb().sessions || []).find(s => s.userId === req.user.id && s.clientSessionId === cleanClientId)
            );
            if (existing) {
                return res.status(200).json(cleanDoc(existing));
            }
        }
        const sec = Number(durationSeconds);
        const validDurationSeconds = Number.isFinite(sec) && sec > 0 ? sec : m * 60;
        const parsedFocus = focusScore !== undefined && focusScore !== null && Number.isFinite(Number(focusScore))
            ? Math.min(100, Math.max(0, Number(focusScore)))
            : 90;
        const newSession = {
            id: generateId('ses'),
            userId: req.user.id,
            subjectId: subjectId || null,
            minutes: m,
            durationSeconds: validDurationSeconds,
            mode: mode || 'Pomodoro',
            focusScore: parsedFocus,
            activity: typeof activity === 'string' ? activity.trim().slice(0, 120) : '',
            note: typeof note === 'string' ? note.trim().slice(0, 500) : '',
            clientSessionId: cleanClientId,
            startedAt: validStartedAt
        };
        const created = await withDb(
            async () => {
                const obj = await Session.create(newSession);
                const db = readJsonDb();
                db.sessions = db.sessions || [];
                db.sessions.push(newSession);
                writeJsonDb(db);
                return cleanDoc(obj);
            },
            () => {
                const db = readJsonDb();
                db.sessions = db.sessions || [];
                db.sessions.push(newSession);
                writeJsonDb(db);
                return newSession;
            }
        );
        res.status(201).json(created);
    } catch (err) {
        res.status(500).json({ error: 'Failed to create session' });
    }
});

// -------------------------------------------------------------
// Notifications Routes
// -------------------------------------------------------------
app.get('/api/notifications', auth(), async (req, res) => {
    try {
        const notifs = await withDb(
            async () => (await Notification.find({ userId: { $in: [req.user.id, 'all'] } }).sort({ createdAt: -1 }).lean()).map(cleanDoc),
            () => (readJsonDb().notifications || [])
                .filter(n => n.userId === 'all' || n.userId === req.user.id)
                .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        );
        res.json(notifs);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch notifications' });
    }
});

app.patch('/api/notifications/:id/read', auth(), async (req, res) => {
    try {
        const item = await withDb(
            async () => {
                const n = await Notification.findOneAndUpdate(
                    { id: req.params.id, userId: { $in: [req.user.id, 'all'] } },
                    { $addToSet: { readBy: req.user.id } },
                    { returnDocument: 'after' }
                );
                const db = readJsonDb();
                const it = (db.notifications || []).find(
                    itemNote => itemNote.id === req.params.id && (itemNote.userId === 'all' || itemNote.userId === req.user.id)
                );
                if (it) {
                    it.readBy = it.readBy || [];
                    if (!it.readBy.includes(req.user.id)) it.readBy.push(req.user.id);
                    writeJsonDb(db);
                }
                return n ? cleanDoc(n) : it;
            },
            () => {
                const db = readJsonDb();
                const it = (db.notifications || []).find(
                    itemNote => itemNote.id === req.params.id && (itemNote.userId === 'all' || itemNote.userId === req.user.id)
                );
                if (!it) return null;
                it.readBy = it.readBy || [];
                if (!it.readBy.includes(req.user.id)) it.readBy.push(req.user.id);
                writeJsonDb(db);
                return it;
            }
        );
        if (!item) return res.status(404).json({ error: 'Not found' });
        res.json(item);
    } catch (err) {
        res.status(500).json({ error: 'Failed to mark notification as read' });
    }
});

// -------------------------------------------------------------
// Support Tickets Routes (Student)
// -------------------------------------------------------------
app.get('/api/tickets', auth(), async (req, res) => {
    try {
        const tickets = await withDb(
            async () => (await Ticket.find({ userId: req.user.id }).sort({ createdAt: -1 }).lean()).map(cleanDoc),
            () => (readJsonDb().tickets || [])
                .filter(t => t.userId === req.user.id)
                .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        );
        res.json(tickets);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch tickets' });
    }
});

app.post('/api/tickets', auth(), async (req, res) => {
    try {
        const { type, subject, message } = req.body || {};
        if (!type || !message || !message.trim()) {
            return res.status(400).json({ error: 'Category and message are required' });
        }
        const now = new Date().toISOString();
        const obj = {
            id: Date.now().toString(),
            userId: req.user.id,
            type,
            subject: (subject && subject.trim()) ? subject.trim() : `${type} Request`,
            message: message.trim(),
            status: 'Open',
            createdAt: now,
            updatedAt: now,
            replies: []
        };
        const created = await withDb(
            async () => {
                const c = await Ticket.create(obj);
                const db = readJsonDb();
                db.tickets = db.tickets || [];
                db.tickets.push(obj);
                writeJsonDb(db);
                return cleanDoc(c);
            },
            () => {
                const db = readJsonDb();
                db.tickets = db.tickets || [];
                db.tickets.push(obj);
                writeJsonDb(db);
                return obj;
            }
        );
        res.status(201).json(created);
    } catch (err) {
        res.status(500).json({ error: 'Failed to create ticket' });
    }
});

app.patch('/api/tickets/:id', auth(), async (req, res) => {
    try {
        const { type, subject, message } = req.body || {};
        const now = new Date().toISOString();
        const updated = await withDb(
            async () => {
                const ticket = await Ticket.findOne({ id: req.params.id, userId: req.user.id });
                if (!ticket) return { notFound: true };
                if (ticket.status === 'Resolved') return { resolved: true };
                if (type) ticket.type = type;
                if (subject && subject.trim()) ticket.subject = subject.trim();
                if (message && message.trim()) ticket.message = message.trim();
                ticket.updatedAt = now;
                await ticket.save();
                const db = readJsonDb();
                db.tickets = db.tickets || [];
                const t = db.tickets.find(item => item.id === req.params.id && item.userId === req.user.id);
                if (t) {
                    if (type) t.type = type;
                    if (subject && subject.trim()) t.subject = subject.trim();
                    if (message && message.trim()) t.message = message.trim();
                    t.updatedAt = now;
                    writeJsonDb(db);
                }
                return { ticket: cleanDoc(ticket) };
            },
            () => {
                const db = readJsonDb();
                db.tickets = db.tickets || [];
                const t = db.tickets.find(item => item.id === req.params.id && item.userId === req.user.id);
                if (!t) return { notFound: true };
                if (t.status === 'Resolved') return { resolved: true };
                if (type) t.type = type;
                if (subject && subject.trim()) t.subject = subject.trim();
                if (message && message.trim()) t.message = message.trim();
                t.updatedAt = now;
                writeJsonDb(db);
                return { ticket: t };
            }
        );
        if (updated.notFound) return res.status(404).json({ error: 'Ticket not found' });
        if (updated.resolved) return res.status(400).json({ error: 'Resolved tickets cannot be edited' });
        res.json(updated.ticket);
    } catch (err) {
        res.status(500).json({ error: 'Failed to update ticket' });
    }
});

app.delete('/api/tickets/:id', auth(), async (req, res) => {
    try {
        const ok = await withDb(
            async () => {
                const removed = await Ticket.findOneAndDelete({ id: req.params.id, userId: req.user.id });
                const db = readJsonDb();
                db.tickets = db.tickets || [];
                const idx = db.tickets.findIndex(item => item.id === req.params.id && item.userId === req.user.id);
                if (idx !== -1) {
                    db.tickets.splice(idx, 1);
                    writeJsonDb(db);
                }
                return !!removed || idx !== -1;
            },
            () => {
                const db = readJsonDb();
                db.tickets = db.tickets || [];
                const idx = db.tickets.findIndex(item => item.id === req.params.id && item.userId === req.user.id);
                if (idx === -1) return false;
                db.tickets.splice(idx, 1);
                writeJsonDb(db);
                return true;
            }
        );
        if (!ok) return res.status(404).json({ error: 'Ticket not found' });
        res.json({ ok: true, id: req.params.id });
    } catch (err) {
        res.status(500).json({ error: 'Failed to delete ticket' });
    }
});

// -------------------------------------------------------------
// Analytics Route
// -------------------------------------------------------------



app.get('/api/analytics', auth(), async (req, res) => {
    try {
        const sessions = await withDb(
            () => Session.find({ userId: req.user.id }).sort({ startedAt: 1 }).lean(),
            () => (readJsonDb().sessions || [])
                .filter(s => s.userId === req.user.id)
                .sort((a, b) => String(a.startedAt || '').localeCompare(String(b.startedAt || '')))
        );
        const minutes = sessions.reduce((a, x) => a + (Number(x.minutes) || 0), 0);
        const focus = sessions.length
            ? Math.round(sessions.reduce((a, x) => a + (Number(x.focusScore) || 0), 0) / sessions.length)
            : 0;

        // Default to IST (UTC+05:30); allow valid tzOffsetMinutes override if supplied
        const rawOffset = Number(req.query?.tzOffsetMinutes);
        const shiftMinutes = Number.isFinite(rawOffset) && rawOffset >= -840 && rawOffset <= 720
            ? -rawOffset
            : 330;
        const toDateKey = (input) => {
            const d = new Date(input);
            if (isNaN(d.getTime())) return '';
            return new Date(d.getTime() + shiftMinutes * 60 * 1000).toISOString().slice(0, 10);
        };

        const todayKey = toDateKey(Date.now());
        const [ty, tm, td] = todayKey.split('-').map(Number);
        const todayCursor = new Date(Date.UTC(ty, tm - 1, td));

        const daily = Array.from({ length: 30 }, (_, index) => {
            const date = new Date(todayCursor);
            date.setUTCDate(todayCursor.getUTCDate() - (29 - index));

            return {
                date: date.toISOString().slice(0, 10),
                minutes: 0
            };
        });

        const dailyByDate = new Map(
            daily.map(day => [day.date, day])
        );

        const studiedDates = new Set();
        for (const session of sessions) {
            const date = toDateKey(session.startedAt);
            if (!date) continue;
            const day = dailyByDate.get(date);
            if (day) {
                day.minutes += Number(session.minutes) || 0;
            }
            if ((Number(session.minutes) || 0) > 0 || (Number(session.durationSeconds) || 0) >= 60) {
                studiedDates.add(date);
            }
        }

        // Current streak: count consecutive local study days, starting today
        // or yesterday if no session has been recorded today.
        let currentStreak = 0;
        const streakCursor = new Date(todayCursor);

        if (!studiedDates.has(streakCursor.toISOString().slice(0, 10))) {
            streakCursor.setUTCDate(streakCursor.getUTCDate() - 1);
        }

        while (studiedDates.has(streakCursor.toISOString().slice(0, 10))) {
            currentStreak += 1;
            streakCursor.setUTCDate(streakCursor.getUTCDate() - 1);
        }

        const daysStudiedLast30 = daily.filter(day => day.minutes > 0).length;

        res.json({
            sessionCount: sessions.length,
            totalMinutes: minutes,
            averageFocus: focus,
            currentStreak,
            daysStudiedLast30,
            daily,
            weekly: daily.slice(-7)
        });
    } catch (err) {
        console.error('Failed to calculate analytics:', err);
        res.status(500).json({
            error: 'Failed to calculate analytics'
        });
    }
});

// -------------------------------------------------------------
// Abhyas Mitra AI Companion Route
// -------------------------------------------------------------
app.post('/api/mitra/chat', async (req, res) => {
    try {
        let userContext = null;
        let sessions = [];
        let plans = [];
        let topicProgress = [];

        const authHeader = req.headers.authorization || '';
        const tokenStr = authHeader.replace(/^Bearer /i, '').trim();
        if (tokenStr) {
            try {
                const decoded = jwt.verify(tokenStr, secret);
                userContext = await withDb(
                    () => User.findOne({ id: decoded.id }, '-passwordHash').lean(),
                    () => (readJsonDb().users || []).find(u => u.id === decoded.id)
                );
                if (userContext) {
                    const uid = userContext.id;
                    const loaded = await withDb(
                        async () => Promise.all([
                            Session.find({ userId: uid }).lean(),
                            Plan.find({ userId: uid }).lean(),
                            TopicProgress.find({ userId: uid }).lean()
                        ]),
                        () => {
                            const db = readJsonDb();
                            return [
                                (db.sessions || []).filter(s => s.userId === uid),
                                (db.plans || []).filter(p => p.userId === uid),
                                (db.topicProgress || []).filter(tp => tp.userId === uid)
                            ];
                        }
                    );
                    [sessions, plans, topicProgress] = loaded;
                }
            } catch {}
        }

        const { message = '', lang = 'en', geminiKey = null, stats = {} } = req.body || {};
        if (typeof message !== 'string' || !message.trim()) {
            return res.status(400).json({ error: 'Message is required' });
        }

        const result = await processMitraMessage({
            message: message.trim(),
            lang,
            user: userContext,
            geminiKey,
            sessions: sessions.length ? sessions : (Array.isArray(stats?.sessions) ? stats.sessions : []),
            plans: plans.length ? plans : (Array.isArray(stats?.plans) ? stats.plans : []),
            topicProgress: topicProgress.length ? topicProgress : (Array.isArray(stats?.topicProgress) ? stats.topicProgress : [])
        });

        return res.json({
            ...result,
            reply: result?.text || result?.reply || ''
        });
    } catch (err) {
        console.error('[Mitra Chat Error]', err.message);
        return res.status(500).json({ error: 'Failed to generate Abhyas Mitra reply' });
    }
});


// -------------------------------------------------------------
// Admin Routes
// -------------------------------------------------------------
app.get('/api/admin/overview', auth('admin'), async (req, res) => {
    try {
        const data = await withDb(
            async () => {
                const [totalUsers, students, totalSubjects, sessionsCount, agg] = await Promise.all([
                    User.countDocuments(),
                    User.countDocuments({ role: 'student' }),
                    Subject.countDocuments(),
                    Session.countDocuments(),
                    Session.aggregate([{ $group: { _id: null, total: { $sum: '$minutes' } } }])
                ]);
                return {
                    users: students,
                    totalAccounts: totalUsers,
                    subjects: totalSubjects,
                    sessions: sessionsCount,
                    minutes: Number(agg?.[0]?.total) || 0
                };
            },
            () => {
                const db = readJsonDb();
                const users = db.users || [];
                const students = users.filter(u => u.role === 'student');
                const subjects = db.subjects || [];
                const sessions = db.sessions || [];
                return {
                    users: students.length,
                    totalAccounts: users.length,
                    subjects: subjects.length,
                    sessions: sessions.length,
                    minutes: sessions.reduce((a, s) => a + (Number(s.minutes) || 0), 0)
                };
            }
        );
        res.json(data);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch admin overview' });
    }
});

app.get('/api/admin/users', auth('admin'), async (req, res) => {
    try {
        const users = await withDb(
            async () => (await User.find({}, '-passwordHash').lean()).map(cleanDoc),
            () => (readJsonDb().users || []).map(publicUser)
        );
        res.json(users);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch users' });
    }
});

app.get('/api/admin/subjects', auth('admin'), async (req, res) => {
    try {
        const subjects = await withDb(
            async () => (await Subject.find().lean()).map(cleanDoc),
            () => readJsonDb().subjects || []
        );
        res.json(subjects || []);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch subjects' });
    }
});

app.post('/api/admin/subjects', auth('admin'), async (req, res) => {
    try {
        const { name, paper, topics, exam } = req.body || {};
        const cleanName = typeof name === 'string' ? name.trim() : '';
        if (!cleanName) return res.status(400).json({ error: 'Subject name is required' });
        const cleanExam = String(exam || '').trim().toUpperCase() === 'MPSC' ? 'MPSC' : 'UPSC';
        const idPrefix = cleanExam === 'MPSC' ? 'mpsc' : 'upsc';
        const x = {
            id: generateId(idPrefix),
            name: cleanName,
            exam: cleanExam,
            paper: (typeof paper === 'string' && paper.trim()) ? paper.trim() : 'GS Paper II',
            topics: Math.max(0, Number(topics) || 0),
            completed: 0
        };
        const created = await withDb(
            async () => {
                const doc = await Subject.create(x);
                const db = readJsonDb();
                db.subjects = db.subjects || [];
                db.subjects.push(x);
                writeJsonDb(db);
                return cleanDoc(doc);
            },
            () => {
                const db = readJsonDb();
                db.subjects = db.subjects || [];
                db.subjects.push(x);
                writeJsonDb(db);
                return x;
            }
        );
        res.status(201).json(created);
    } catch (err) {
        res.status(500).json({ error: 'Failed to create subject' });
    }
});

app.delete('/api/admin/subjects/:id', auth('admin'), async (req, res) => {
    try {
        const ok = await withDb(
            async () => {
                const removed = await Subject.findOneAndDelete({ id: req.params.id });
                const db = readJsonDb();
                const idx = (db.subjects || []).findIndex(s => s.id === req.params.id);
                if (idx !== -1) {
                    db.subjects.splice(idx, 1);
                    writeJsonDb(db);
                }
                return !!removed || idx !== -1;
            },
            () => {
                const db = readJsonDb();
                const idx = (db.subjects || []).findIndex(s => s.id === req.params.id);
                if (idx === -1) return false;
                db.subjects.splice(idx, 1);
                writeJsonDb(db);
                return true;
            }
        );
        if (!ok) return res.status(404).json({ error: 'Subject not found' });
        res.json({ ok: true, id: req.params.id });
    } catch (err) {
        res.status(500).json({ error: 'Failed to delete subject' });
    }
});

app.get('/api/admin/sessions', auth('admin'), async (req, res) => {
    try {
        const sessions = await withDb(
            async () => (await Session.find().sort({ startedAt: -1 }).lean()).map(cleanDoc),
            () => readJsonDb().sessions || []
        );
        res.json(sessions);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch sessions' });
    }
});

app.get('/api/admin/plans', auth('admin'), async (req, res) => {
    try {
        const plans = await withDb(
            async () => (await Plan.find().sort({ date: -1 }).lean()).map(cleanDoc),
            () => readJsonDb().plans || []
        );
        res.json(plans);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch plans' });
    }
});

app.get('/api/admin/tickets', auth('admin'), async (req, res) => {
    try {
        const users = await withDb(
            () => User.find({}, 'id name email').lean(),
            () => readJsonDb().users || []
        );
        const userMap = new Map(users.map(u => [u.id, u]));

        const rawTickets = await withDb(
            () => Ticket.find().sort({ createdAt: -1 }).lean(),
            () => readJsonDb().tickets || []
        );

        const result = rawTickets.map(t => {
            const u = userMap.get(t.userId);
            return {
                ...cleanDoc(t),
                studentName: u?.name || 'Unknown Student',
                studentEmail: u?.email || 'N/A'
            };
        });
        res.json(result);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch admin tickets' });
    }
});

app.patch('/api/admin/tickets/:id', auth('admin'), async (req, res) => {
    try {
        const { status, reply } = req.body || {};
        const allowedStatuses = ['Open', 'In Progress', 'Resolved'];
        if (status && !allowedStatuses.includes(status)) {
            return res.status(400).json({ error: 'Invalid ticket status' });
        }
        const now = new Date().toISOString();
        const replyObj = (reply && String(reply).trim()) ? {
            id: generateId('rpl'),
            sender: 'admin',
            adminId: req.user.id,
            adminName: req.user.name || 'Admin Support',
            message: String(reply).trim(),
            createdAt: now
        } : null;

        const updatedTicket = await withDb(
            async () => {
                const ticket = await Ticket.findOne({ id: req.params.id });
                if (!ticket) return null;
                if (status) ticket.status = status;
                if (replyObj) {
                    ticket.replies.push(replyObj);
                }
                ticket.updatedAt = now;
                await ticket.save();
                const db = readJsonDb();
                db.tickets = db.tickets || [];
                const t = db.tickets.find(item => item.id === req.params.id);
                if (t) {
                    if (status) t.status = status;
                    t.replies = t.replies || [];
                    if (replyObj) {
                        t.replies.push(replyObj);
                    }
                    t.updatedAt = now;
                    writeJsonDb(db);
                }
                return cleanDoc(ticket);
            },
            () => {
                const db = readJsonDb();
                db.tickets = db.tickets || [];
                const t = db.tickets.find(item => item.id === req.params.id);
                if (!t) return null;
                if (status) t.status = status;
                t.replies = t.replies || [];
                if (replyObj) {
                    t.replies.push(replyObj);
                }
                t.updatedAt = now;
                writeJsonDb(db);
                return { ...t };
            }
        );

        if (!updatedTicket) return res.status(404).json({ error: 'Ticket not found' });

        const studentUser = await withDb(
            () => User.findOne({ id: updatedTicket.userId }, 'id name email').lean(),
            () => (readJsonDb().users || []).find(u => u.id === updatedTicket.userId)
        );

        res.json({
            ...updatedTicket,
            studentName: studentUser?.name || 'Unknown Student',
            studentEmail: studentUser?.email || 'N/A'
        });
    } catch (err) {
        res.status(500).json({ error: 'Failed to update ticket: ' + err.message });
    }
});

app.post('/api/admin/notifications', auth('admin'), async (req, res) => {
    try {
        const cleanTitle = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
        const cleanMsg = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
        if (!cleanTitle || !cleanMsg) {
            return res.status(400).json({ error: 'Title and message required' });
        }
        const x = {
            id: generateId('ntf'),
            userId: 'all',
            title: cleanTitle,
            message: cleanMsg,
            readBy: [],
            createdAt: new Date().toISOString()
        };
        const created = await withDb(
            async () => {
                const doc = await Notification.create(x);
                const db = readJsonDb();
                db.notifications = db.notifications || [];
                db.notifications.push(x);
                writeJsonDb(db);
                return cleanDoc(doc);
            },
            () => {
                const db = readJsonDb();
                db.notifications = db.notifications || [];
                db.notifications.push(x);
                writeJsonDb(db);
                return x;
            }
        );
        res.status(201).json(created);
    } catch (err) {
        res.status(500).json({ error: 'Failed to create notification' });
    }
});

app.delete('/api/admin/notifications/:id', auth('admin'), async (req, res) => {
    try {
        const ok = await withDb(
            async () => {
                const removed = await Notification.findOneAndDelete({ id: req.params.id });
                const db = readJsonDb();
                db.notifications = db.notifications || [];
                const idx = db.notifications.findIndex(n => n.id === req.params.id);
                if (idx !== -1) {
                    db.notifications.splice(idx, 1);
                    writeJsonDb(db);
                }
                return !!removed || idx !== -1;
            },
            () => {
                const db = readJsonDb();
                db.notifications = db.notifications || [];
                const idx = db.notifications.findIndex(n => n.id === req.params.id);
                if (idx === -1) return false;
                db.notifications.splice(idx, 1);
                writeJsonDb(db);
                return true;
            }
        );
        if (!ok) return res.status(404).json({ error: 'Announcement not found' });
        res.json({ ok: true, id: req.params.id });
    } catch (err) {
        res.status(500).json({ error: 'Failed to delete announcement' });
    }
});

// -------------------------------------------------------------
// Premium Subscription & Payment Management APIs
// -------------------------------------------------------------
const premiumRoutes = require('./routes/premiumRoutes');
app.use('/api', (req, res, next) => {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    try {
      const token = authHeader.replace(/^Bearer /, '');
      req.user = jwt.verify(token, secret);
    } catch (_) {}
  }
  next();
}, premiumRoutes);

app.use('/api', (req, res) => {
  res.status(404).json({
    success: false,
    error: `API endpoint not found: ${req.method} ${req.originalUrl}`
  });
});

// Server Initialization
// -------------------------------------------------------------
const port = process.env.PORT || 4000;

async function startServer() {
    const isProduction = process.env.NODE_ENV === 'production';

    if (isProduction && !process.env.MONGODB_URI) {
        throw new Error('MONGODB_URI is required in production.');
    }

    if (process.env.MONGODB_URI) {
        try {
            await connectDB();
            isMongoConnected = true;
            console.log('[Server] Connected to MongoDB Atlas');
        } catch (err) {
            isMongoConnected = false;

            if (isProduction) {
                throw new Error(
                    `Production startup aborted: MongoDB connection failed. ${err.message}`
                );
            }

            console.error(
                `[Server] MongoDB connection failed: ${err.message}. ` +
                'Falling back to local data/db.json storage.'
            );
        }
    } else {
        isMongoConnected = false;
        console.log(
            '[Server] MONGODB_URI not provided; running with local data/db.json storage.'
        );
    }

    const server = app.listen(port, '0.0.0.0', () => {
        console.log(
            `Abhyas API listening on 0.0.0.0:${port} (http://localhost:${port})`
        );
    });

    server.on('error', (err) => {
        console.error('[Server Listen Error]', err.message);
    });

    // Retry MongoDB connection if it drops or the network changes.
    setInterval(async () => {
        if (!isDbMongo() && process.env.MONGODB_URI) {
            try {
                await connectDB();
                isMongoConnected = true;
                console.log('[Server] Reconnected to MongoDB Atlas.');
            } catch (_) {
                // Retry on the next interval.
            }
        }
    }, 15000);

    return server;
}

if (require.main === module) {
    startServer();
}

module.exports = { app, startServer };

