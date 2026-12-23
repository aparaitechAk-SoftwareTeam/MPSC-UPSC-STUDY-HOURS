const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const mongoose = require('mongoose');

const { connectDB } = require('./db');
const { processMitraMessage } = require('./mitraEngine');
const {
    isPersonalizedGuidanceRequest,
    resolveMitraEntitlement,
    checkPremiumRateLimit,
    getUsageSnapshot,
    reserveFreeMessageSlot,
    releaseFreeMessageSlot,
    recordGeneratedWords,
    countWords,
    truncateToWordLimit,
    buildPersonalizedStudyContext,
    generatePersonalizedGuidanceReply
} = require('./services/mitraAccessService');
const {
    getDeepZenStatus,
    startDeepZenSession
} = require('./services/deepZenAccessService');
const subscriptionResolver = require('./services/subscriptionResolver');

const {
    User,
    Subject,
    Plan,
    Session,
    Notification,
    Ticket,
    TopicProgress,
    Subscription,
    Otp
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

const isProductionEnv = process.env.NODE_ENV === 'production';

const DEV_CORS_ORIGINS = [
    'http://localhost:8082',
    'http://127.0.0.1:8082',
    'http://localhost:5173',
    'http://127.0.0.1:5173',
    'http://localhost:19006',
    'http://127.0.0.1:19006',
    'http://localhost:8081',
    'http://127.0.0.1:8081'
];

const PROD_CORS_ORIGINS = [
    'https://abhyas-admin.onrender.com',
    'https://abhyas-student.onrender.com',
    'https://mpsc-upsc-study-hours.onrender.com'
];

const envCorsOrigins = String(process.env.CORS_ORIGINS || process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

const ALLOWED_CORS_ORIGINS = new Set([
    ...PROD_CORS_ORIGINS,
    ...envCorsOrigins,
    ...(isProductionEnv ? [] : DEV_CORS_ORIGINS)
]);

const isLocalDevOrigin = (origin) =>
    /^https?:\/\/(localhost|127\.0\.0\.1|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)(:\d+)?$/i.test(origin);

const corsOptions = {
    origin(origin, callback) {
        // Allow non-browser clients (native mobile, curl, server-to-server) with no Origin header
        if (!origin) return callback(null, true);
        const normalized = origin.trim().replace(/\/+$/, '');
        if (ALLOWED_CORS_ORIGINS.has(normalized)) {
            return callback(null, true);
        }
        if (!isProductionEnv && isLocalDevOrigin(normalized)) {
            return callback(null, true);
        }
        const err = new Error(`Origin ${origin} is not allowed by CORS policy`);
        err.status = 403;
        return callback(err);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: [
        'Content-Type',
        'Authorization',
        'Accept',
        'X-Requested-With',
        'Access-Control-Request-Private-Network'
    ],
    optionsSuccessStatus: 204
};

// Support Private Network Access preflight header when requested by Chrome/Edge
app.use((req, res, next) => {
    if (req.headers['access-control-request-private-network']) {
        res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    next();
});

app.use(cors(corsOptions));
app.options('*', cors(corsOptions));

app.use(express.json({ limit: '2mb' }));

const secret = process.env.JWT_SECRET || 'development-only-change-this-secret';
const dbFile = path.join(__dirname, '../data/db.json');

let isMongoConnected = false;
let isMongoCircuitOpen = false;
let lastMongoFailTime = 0;
const MONGO_CIRCUIT_COOLDOWN = 60000; // 60s cooldown before retrying Atlas
const MONGO_QUERY_TIMEOUT = 1200; // 1.2s fast timeout

function isDbMongo() {
    if (isMongoCircuitOpen) {
        if (Date.now() - lastMongoFailTime > MONGO_CIRCUIT_COOLDOWN) {
            isMongoCircuitOpen = false;
        } else {
            return false; // Skip MongoDB, use local db.json immediately (<1ms)
        }
    }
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

let loggedDisconnectNotice = false;

mongoose.connection.on('connected', () => {
    console.log('[MongoDB] Connected to MongoDB Atlas.');
    isMongoConnected = true;
    isMongoCircuitOpen = false;
    loggedDisconnectNotice = false;
});
mongoose.connection.on('disconnected', () => {
    isMongoConnected = false;
    isMongoCircuitOpen = true;
    lastMongoFailTime = Date.now();
    if (!loggedDisconnectNotice) {
        console.log('[MongoDB] Connection dropped or network switched. Operating seamlessly via local data/db.json.');
        loggedDisconnectNotice = true;
    }
});
mongoose.connection.on('error', (err) => {
    isMongoConnected = false;
    isMongoCircuitOpen = true;
    lastMongoFailTime = Date.now();
    if (!loggedDisconnectNotice) {
        console.log(`[MongoDB] Atlas unreachable on this network (${err.message}). Operating seamlessly via local data/db.json.`);
        loggedDisconnectNotice = true;
    }
});
mongoose.connection.on('reconnected', () => {
    console.log('[MongoDB] Connection restored. Synchronizing with MongoDB Atlas.');
    isMongoConnected = true;
    isMongoCircuitOpen = false;
    loggedDisconnectNotice = false;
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
// Root Landing & Health Check
// -------------------------------------------------------------
app.get('/api/health', (req, res) => {
    const mongoReady = isDbMongo();
    const production = process.env.NODE_ENV === 'production';
    const healthy = mongoReady || !production;
    const provider = (process.env.PAYMENT_PROVIDER || '').trim().toLowerCase();
    const paymentConfigured =
        provider === 'razorpay' &&
        Boolean(
            String(process.env.RAZORPAY_KEY_ID || '').trim() &&
            String(process.env.RAZORPAY_KEY_SECRET || '').trim()
        );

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
    let emailResult = { sent: false };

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
        } catch { }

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

    emailResult = await sendRealEmail(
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

app.post('/api/auth/verify-otp', otpRateLimiter, async (req, res) => {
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

    await saveOtpRecord(cleanTarget, { ...record, otpHash: null, verified: true });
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
        const cleanDigits = cleanTarget.replace(/\D/g, '');
        const user = await withDb(
            () => User.findOne({
                $or: [{ email: cleanTarget }, { phone: cleanDigits }, { mobile: cleanDigits }]
            }),
            () => {
                const db = readJsonDb();
                return (db.users || []).find(u =>
                    (u.email && u.email.toLowerCase() === cleanTarget) ||
                    (cleanDigits && u.mobile && u.mobile === cleanDigits) ||
                    (cleanDigits && u.phone && u.phone === cleanDigits)
                );
            }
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
        const cleanDigits = rawTarget.replace(/\D/g, '');
        const cleanPassword = password.trim();
        if (!rawTarget || !cleanPassword) {
            return res.status(400).json({ error: 'Please enter both your email/phone and password.' });
        }

        const user = await withDb(
            async () => {
                const queries = [{ email: rawTarget }];
                if (rawTarget.includes('@')) {
                    const escaped = rawTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                    queries.push({ email: new RegExp('^' + escaped + '$', 'i') });
                }
                if (cleanDigits.length >= 10) {
                    const last10 = cleanDigits.slice(-10);
                    queries.push({ phone: cleanDigits });
                    queries.push({ mobile: cleanDigits });
                    queries.push({ phone: last10 });
                    queries.push({ mobile: last10 });
                }
                return await User.findOne({ $or: queries });
            },
            () => {
                const db = readJsonDb();
                const last10 = cleanDigits.length >= 10 ? cleanDigits.slice(-10) : '';
                return (db.users || []).find(u =>
                    (u.email && u.email.toLowerCase() === rawTarget) ||
                    (cleanDigits.length >= 10 && (
                        (u.mobile && (u.mobile === cleanDigits || u.mobile === last10)) ||
                        (u.phone && (u.phone === cleanDigits || u.phone === last10))
                    ))
                );
            }
        );

        if (!user) {
            return res.status(401).json({ error: 'No account found with this email or mobile number. Please check your credentials or sign up.' });
        }

        // Check bcrypt password comparison
        let passwordMatches = false;
        if (user.passwordHash) {
            passwordMatches = bcrypt.compareSync(cleanPassword, user.passwordHash) ||
                bcrypt.compareSync(password, user.passwordHash);
        }

        if (!passwordMatches) {
            return res.status(401).json({
                error: user.role === 'admin'
                    ? 'Invalid administrator password. Please check your credentials and try again.'
                    : 'Incorrect password for this student account. Please verify your password or use Forgot Password to reset it.'
            });
        }

        if (user.emailVerified === false) {
            return res.status(403).json({ error: 'Please verify your email address with the 6-digit OTP before signing in.' });
        }

        res.json({
            token: jwt.sign(
                { id: user.id, role: user.role, name: user.name, email: user.email },
                secret,
                { expiresIn: '7d' }
            ),
            user: publicUser(user)
        });
    } catch (err) {
        res.status(500).json({ error: 'Login failed: ' + err.message });
    }
});

app.get('/api/me', auth(), async (req, res) => {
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
                        await u.save?.().catch(() => { });
                    }
                } else {
                    if (u.subscriptionTier && u.subscriptionTier !== 'free') {
                        u.subscriptionTier = 'free';
                        u.subscriptionPlan = '';
                        u.subscriptionExpiresAt = '';
                        await u.save?.().catch(() => { });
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
app.patch('/api/me', auth(), async (req, res) => {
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
                    await Subscription.updateMany({ userId: req.user.id }, { $set: subSet }).catch(() => { });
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

// Update student's custom daily study target (synced with historical target log)
app.patch('/api/users/me/study-target', auth(), async (req, res) => {
    try {
        const body = req.body || {};
        let targetMinutes = null;
        if (body.dailyGoalMinutes !== undefined && body.dailyGoalMinutes !== null && body.dailyGoalMinutes !== '') {
            targetMinutes = Math.round(Number(body.dailyGoalMinutes));
        } else if (body.dailyGoalHours !== undefined && body.dailyGoalHours !== null && body.dailyGoalHours !== '') {
            targetMinutes = Math.round(Number(body.dailyGoalHours) * 60);
        }

        if (targetMinutes === null || !Number.isFinite(targetMinutes) || targetMinutes < 0 || targetMinutes > 1440) {
            return res.status(400).json({ error: 'dailyGoalMinutes must be between 0 and 1440' });
        }

        const todayStr = new Date().toISOString().slice(0, 10);

        const buildUpdatedFields = (existingUser) => {
            const prevMinutes = existingUser?.dailyGoalMinutes != null ? Number(existingUser.dailyGoalMinutes) : 480;
            const history = Array.isArray(existingUser?.studyTargetHistory)
                ? existingUser.studyTargetHistory.map(h => ({
                    targetMinutes: Number(h.targetMinutes),
                    effectiveFrom: String(h.effectiveFrom).slice(0, 10)
                }))
                : [];

            if (history.length === 0 && prevMinutes !== targetMinutes) {
                history.push({ targetMinutes: prevMinutes, effectiveFrom: '1970-01-01' });
            }

            const existingTodayIdx = history.findIndex(h => h.effectiveFrom === todayStr);
            if (existingTodayIdx !== -1) {
                history[existingTodayIdx].targetMinutes = targetMinutes;
            } else {
                history.push({ targetMinutes, effectiveFrom: todayStr });
            }
            history.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));

            return { dailyGoalMinutes: targetMinutes, studyTargetHistory: history };
        };

        const updated = await withDb(
            async () => {
                const existing = await User.findOne({ id: req.user.id }).lean();
                if (!existing) return null;
                const fields = buildUpdatedFields(existing);
                const doc = await User.findOneAndUpdate(
                    { id: req.user.id },
                    { $set: fields },
                    { returnDocument: 'after' }
                ).lean();

                const db = readJsonDb();
                const jUser = (db.users || []).find(u => u.id === req.user.id);
                if (jUser) {
                    Object.assign(jUser, fields);
                    writeJsonDb(db);
                }
                return cleanDoc(doc);
            },
            () => {
                const db = readJsonDb();
                const jUser = (db.users || []).find(u => u.id === req.user.id);
                if (!jUser) return null;
                const fields = buildUpdatedFields(jUser);
                Object.assign(jUser, fields);
                writeJsonDb(db);
                return { ...jUser };
            }
        );

        if (!updated) return res.status(404).json({ error: 'User not found' });

        res.json({
            success: true,
            userId: req.user.id,
            dailyGoalMinutes: updated.dailyGoalMinutes,
            dailyGoalHours: Number((updated.dailyGoalMinutes / 60).toFixed(2)),
            studyTargetHistory: updated.studyTargetHistory || []
        });
    } catch (err) {
        res.status(500).json({ error: 'Failed to update study target' });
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
// Subjects Routes
// -------------------------------------------------------------
app.get('/api/subjects', auth(), async (req, res) => {
    try {
        const subjects = await withDb(
            async () => (await Subject.find().lean()).map(cleanDoc),
            () => readJsonDb().subjects || []
        );
        const list = (subjects && subjects.length > 0) ? subjects : CANONICAL_SUBJECTS;
        res.json(list);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch subjects' });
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
function isOfferWithinValidity(item, todayStr) {
    if (item.validFrom && String(item.validFrom).slice(0, 10) > todayStr) return false;
    if (item.validUntil && String(item.validUntil).slice(0, 10) < todayStr) return false;
    return true;
}

app.get('/api/notifications', auth(), async (req, res) => {
    try {
        const notifs = await withDb(
            async () => (await Notification.find({ userId: { $in: [req.user.id, 'all'] } }).sort({ createdAt: -1 }).lean()).map(cleanDoc),
            () => (readJsonDb().notifications || [])
                .filter(n => n.userId === 'all' || n.userId === req.user.id)
                .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        );
        if (req.user.role === 'admin') {
            return res.json(notifs);
        }
        const todayStr = new Date().toISOString().slice(0, 10);
        const visible = (notifs || []).filter(n => {
            if (n.isActive === false) return false;
            return isOfferWithinValidity(n, todayStr);
        });
        res.json(visible);
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch notifications' });
    }
});

// GET /api/offers/active — Student endpoint to fetch the currently active popup-enabled Premium Offer
app.get('/api/offers/active', auth(), async (req, res) => {
    try {
        const allItems = await withDb(
            async () => (await Notification.find({ userId: 'all', announcementType: 'offer' }).sort({ createdAt: -1 }).lean()).map(cleanDoc),
            () => (readJsonDb().notifications || [])
                .filter(n => n.userId === 'all' && n.announcementType === 'offer')
                .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
        );

        const todayStr = new Date().toISOString().slice(0, 10);
        const activeOffer = (allItems || []).find(item => {
            if (item.isActive === false) return false;
            if (!item.popupEnabled) return false;
            return isOfferWithinValidity(item, todayStr);
        });

        if (!activeOffer) {
            return res.json({ offer: null });
        }

        res.json({
            offer: {
                id: activeOffer.id,
                title: activeOffer.title,
                message: activeOffer.message,
                offerTitle: activeOffer.offerTitle || activeOffer.title,
                offerDescription: activeOffer.offerDescription || activeOffer.message,
                offerBadge: activeOffer.offerBadge || 'PREMIUM OFFER',
                offerImage: activeOffer.offerImage || '',
                originalPrice: activeOffer.originalPrice ?? null,
                offerPrice: activeOffer.offerPrice ?? null,
                discount: activeOffer.discount || '',
                courseName: activeOffer.courseName || '',
                planId: activeOffer.planId || '',
                validFrom: activeOffer.validFrom || '',
                validUntil: activeOffer.validUntil || '',
                ctaText: activeOffer.ctaText || 'Subscribe Now',
                ctaLink: activeOffer.ctaLink || 'Premium',
                popupEnabled: Boolean(activeOffer.popupEnabled)
            }
        });
    } catch (err) {
        res.status(500).json({ error: 'Failed to fetch active offer' });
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
// Abhyas Mitra - Study Companion Access Control & Chat Endpoints
// -------------------------------------------------------------

function getPremiumRequiredPayload(lang = 'en') {
    const localized =
        lang === 'mr'
            ? 'वैयक्तिक AI अभ्यास मार्गदर्शन फक्त Premium सदस्यांसाठी उपलब्ध आहे.'
            : lang === 'hi'
            ? 'व्यक्तिगत AI अध्ययन मार्गदर्शन केवल Premium उपयोगकर्ताओं के लिए उपलब्ध है।'
            : 'Personalized AI Study Guidance is available with Premium.';
    return {
        ok: false,
        error: localized,
        message: localized,
        code: 'PREMIUM_REQUIRED',
        upgradeRequired: true,
        tier: 'free'
    };
}

function getLimitReachedPayload(usage, lang = 'en') {
    const isWords = usage?.limitType === 'words';
    const localized =
        lang === 'mr'
            ? isWords
                ? 'तुमची आजची ५०० शब्दांची मोफत AI मर्यादा पूर्ण झाली आहे. मर्यादा उद्या मध्यरात्री (IST) रिसेट होईल.'
                : 'तुमची आजची १० मेसेजची मोफत AI मर्यादा पूर्ण झाली आहे. मर्यादा उद्या मध्यरात्री (IST) रिसेट होईल.'
            : lang === 'hi'
            ? isWords
                ? 'आपकी आज की 500 शब्दों की निःशुल्क AI सीमा समाप्त हो गई है। यह कल मध्यरात्रि (IST) पर रीसेट होगी।'
                : 'आपकी आज की 10 संदेशों की निःशुल्क AI सीमा समाप्त हो गई है। यह कल मध्यरात्रि (IST) पर रीसेट होगी।'
            : isWords
            ? 'You have reached your Free Plan daily limit of 500 AI-generated words. Your limit resets at midnight IST.'
            : 'You have reached your Free Plan daily limit of 10 AI messages. Your limit resets at midnight IST.';

    return {
        ok: false,
        error: localized,
        message: localized,
        code: 'LIMIT_REACHED',
        limitType: usage?.limitType || 'messages',
        upgradeRequired: true,
        resetAt: usage?.resetAt || null,
        usage
    };
}

async function fetchUserStudyData(userId) {
    const [sessions, plans, topicProgress, subjects] = await Promise.all([
        withDb(
            () => Session.find({ userId }).lean(),
            () => (readJsonDb().sessions || []).filter(s => s.userId === userId)
        ),
        withDb(
            () => Plan.find({ userId }).lean(),
            () => (readJsonDb().plans || []).filter(p => p.userId === userId)
        ),
        withDb(
            () => TopicProgress.find({ userId }).lean(),
            () => (readJsonDb().topicProgress || []).filter(tp => tp.userId === userId)
        ),
        withDb(
            () => Subject.find({ $or: [{ userId }, { userId: { $exists: false } }, { userId: '' }] }).lean(),
            () => (readJsonDb().subjects || []).filter(sub => !sub.userId || sub.userId === userId)
        )
    ]);

    return {
        sessions: (sessions || []).map(cleanDoc),
        plans: (plans || []).map(cleanDoc),
        topicProgress: (topicProgress || []).map(cleanDoc),
        subjects: (subjects || []).map(cleanDoc)
    };
}

/**
 * GET /api/mitra/usage
 * Authoritative Free vs Premium status and IST daily quota for the authenticated user.
 */
app.get('/api/mitra/usage', auth(), async (req, res) => {
    try {
        const entitlement = await resolveMitraEntitlement(req.user);
        const usage = await getUsageSnapshot({
            userId: req.user.id,
            isPremium: entitlement.isPremium
        });

        return res.json({
            ok: true,
            ...usage,
            subscriptionStatus: entitlement.subscriptionStatus,
            expiryDate: entitlement.expiryDate,
            planName: entitlement.planName || ''
        });
    } catch (err) {
        console.error('[Abhyas Mitra] Usage check error:', err.message);
        return res.status(500).json({ error: 'Failed to load Abhyas Mitra usage status.' });
    }
});

/**
 * POST /api/mitra/guidance
 * Dedicated Premium-only endpoint for Personalized AI Study Guidance
 * based strictly on the authenticated user's verified study records.
 */
app.post('/api/mitra/guidance', auth(), async (req, res) => {
    try {
        const { lang = 'en', message = '' } = req.body || {};
        const entitlement = await resolveMitraEntitlement(req.user);

        if (!entitlement.isPremium) {
            return res.status(403).json(getPremiumRequiredPayload(lang));
        }

        const rate = checkPremiumRateLimit(req.user.id);
        if (!rate.allowed) {
            return res.status(429).json({
                ok: false,
                code: 'RATE_LIMITED',
                error: `Too many requests. Please wait ${rate.retryAfterSeconds} seconds and try again.`,
                retryAfterSeconds: rate.retryAfterSeconds
            });
        }

        const userDoc = await withDb(
            () => User.findOne({ id: req.user.id }, 'name email').lean(),
            () => (readJsonDb().users || []).find(u => u.id === req.user.id)
        );
        const rawName = userDoc?.name || req.user.name || '';
        const firstName = rawName ? rawName.split(' ')[0] : (lang === 'mr' ? 'अभ्यासक' : lang === 'hi' ? 'साथी' : 'Aspirant');

        const rawData = await fetchUserStudyData(req.user.id);
        const studyData = buildPersonalizedStudyContext(rawData);
        const guidance = generatePersonalizedGuidanceReply({
            lang,
            userName: firstName,
            studyData,
            message
        });

        const usage = await getUsageSnapshot({ userId: req.user.id, isPremium: true });

        return res.json({
            ok: true,
            reply: guidance.text,
            action: guidance.action || 'view_progress',
            suggestedActionLabel: guidance.suggestedActionLabel || null,
            studySummary: {
                totalHours: studyData.totalHours,
                totalSessions: studyData.totalSessions,
                todayFormatted: studyData.todayFormatted,
                weekFormatted: studyData.weekFormatted,
                activeDaysLast7: studyData.activeDaysLast7,
                consistencyPercent7: studyData.consistencyPercent7,
                completedTopicsCount: studyData.completedTopicsCount,
                pendingTopicsCount: studyData.pendingTopicsCount,
                weakSubjects: studyData.weakSubjects
            },
            usage,
            timestamp: new Date().toISOString()
        });
    } catch (err) {
        console.error('[Abhyas Mitra] Personalized guidance error:', err.message);
        return res.status(500).json({ error: 'Failed to generate personalized study guidance.' });
    }
});

/**
 * POST /api/mitra/chat
 * Authenticated AI chat with backend-enforced Free (10 msgs / 500 words IST) vs Premium access control.
 */
app.post('/api/mitra/chat', auth(), async (req, res) => {
    let reserved = null;
    try {
        const { message, lang = 'en', geminiKey: bodyGeminiKey } = req.body || {};
        if (!message || !String(message).trim()) {
            return res.status(400).json({ error: 'Message is required' });
        }

        const cleanMessage = String(message).trim();
        const entitlement = await resolveMitraEntitlement(req.user);

        // Enforce personalized guidance lock for Free / expired users
        if (!entitlement.isPremium && isPersonalizedGuidanceRequest(cleanMessage)) {
            const usage = await getUsageSnapshot({ userId: req.user.id, isPremium: false });
            return res.status(403).json({
                ...getPremiumRequiredPayload(lang),
                usage
            });
        }

        // Enforce daily IST message & word quotas atomically for Free users
        if (!entitlement.isPremium) {
            const slot = await reserveFreeMessageSlot(req.user.id);
            if (!slot.allowed) {
                return res.status(429).json(getLimitReachedPayload(slot.usage, lang));
            }
            reserved = slot;
        } else {
            // Reasonable per-minute provider safeguard for Premium/Admin users
            const rate = checkPremiumRateLimit(req.user.id);
            if (!rate.allowed) {
                return res.status(429).json({
                    ok: false,
                    code: 'RATE_LIMITED',
                    error: `Too many requests. Please wait ${rate.retryAfterSeconds} seconds and try again.`,
                    retryAfterSeconds: rate.retryAfterSeconds
                });
            }
        }

        const geminiKey = bodyGeminiKey || req.headers['x-gemini-key'] || process.env.GEMINI_API_KEY;

        // Premium/Admin users receive real verified study data context.
        // Free users NEVER receive personal study sessions, plans, or topic progress.
        let reply = null;
        if (entitlement.isPremium) {
            const rawData = await fetchUserStudyData(req.user.id);
            if (isPersonalizedGuidanceRequest(cleanMessage)) {
                const studyData = buildPersonalizedStudyContext(rawData);
                const firstName = req.user.name ? String(req.user.name).split(' ')[0] : 'Aspirant';
                reply = generatePersonalizedGuidanceReply({
                    lang,
                    userName: firstName,
                    studyData,
                    message: cleanMessage
                });
            } else {
                reply = await processMitraMessage({
                    message: cleanMessage,
                    lang,
                    user: req.user,
                    geminiKey,
                    sessions: rawData.sessions,
                    plans: rawData.plans,
                    topicProgress: rawData.topicProgress
                });
            }
        } else {
            reply = await processMitraMessage({
                message: cleanMessage,
                lang,
                user: { id: req.user.id, name: req.user.name },
                geminiKey,
                sessions: [],
                plans: [],
                topicProgress: []
            });
        }

        let finalReplyText = String(reply?.text || reply?.reply || '').trim();
        let updatedUsage = null;

        if (!entitlement.isPremium && reserved) {
            const remainingWords = Math.max(0, reserved.wordsRemainingBeforeReply);
            const rawWordCount = countWords(finalReplyText);
            if (rawWordCount > remainingWords) {
                finalReplyText = truncateToWordLimit(finalReplyText, remainingWords);
            }
            const actualWords = countWords(finalReplyText);
            updatedUsage = await recordGeneratedWords(req.user.id, reserved.date, actualWords);
            reserved = null; // Successfully committed
        } else {
            updatedUsage = await getUsageSnapshot({ userId: req.user.id, isPremium: true });
        }

        return res.json({
            ok: true,
            reply: finalReplyText,
            action: reply?.action || null,
            suggestedActionLabel: reply?.suggestedActionLabel || null,
            helpline: reply?.helpline || null,
            quizAnswer: reply?.quizAnswer || null,
            explanation: reply?.explanation || null,
            quickReplies: reply?.quickReplies || null,
            usage: updatedUsage,
            timestamp: new Date().toISOString()
        });
    } catch (err) {
        if (reserved) {
            await releaseFreeMessageSlot(req.user.id, reserved.date);
        }
        console.error('[Abhyas Mitra] Error processing message:', err);
        return res.status(500).json({ error: 'Abhyas Mitra is momentarily unavailable. Please try again.' });
    }
});

// -------------------------------------------------------------
// Deep Zen - Premium Access & Daily Usage Limit (2/day IST)
// -------------------------------------------------------------
app.get('/api/deep-zen/status', auth(), async (req, res) => {
    try {
        const status = await getDeepZenStatus(req.user);
        return res.json(status);
    } catch (err) {
        console.error('[Deep Zen] Status error:', err.message);
        return res.status(500).json({ error: 'Failed to load Deep Zen status.' });
    }
});

app.post('/api/deep-zen/start', auth(), async (req, res) => {
    try {
        const { sessionClientId = '' } = req.body || {};
        const result = await startDeepZenSession({
            user: req.user,
            sessionClientId
        });
        return res.status(result.statusCode || (result.allowed ? 200 : 403)).json(result);
    } catch (err) {
        console.error('[Deep Zen] Start error:', err.message);
        return res.status(500).json({ error: 'Failed to start Deep Zen session.' });
    }
});

// -------------------------------------------------------------
// Support Tickets Routes (Student)
// -------------------------------------------------------------
const FREE_TICKET_LIMIT = 2;

async function getStudentTicketAllowance(userId, role) {
    if (role === 'admin') {
        return {
            freeLimit: FREE_TICKET_LIMIT,
            ticketsUsed: 0,
            freeRemaining: FREE_TICKET_LIMIT,
            isPremium: true,
            canCreateTicket: true
        };
    }

    let isPremium = false;
    try {
        const sub = await subscriptionResolver.resolveUserSubscription(userId);
        isPremium = Boolean(sub && sub.hasAccess);
    } catch {
        isPremium = false;
    }

    const ticketsUsed = await withDb(
        async () => {
            const [existingCount, userDoc] = await Promise.all([
                Ticket.countDocuments({ userId }),
                User.findOne({ id: userId }, 'ticketsCreatedCount').lean()
            ]);
            const recordedCount = Number(userDoc?.ticketsCreatedCount || 0);
            const effective = Math.max(existingCount, recordedCount);
            if (effective > recordedCount && userDoc) {
                await User.updateOne(
                    { id: userId, $or: [{ ticketsCreatedCount: { $exists: false } }, { ticketsCreatedCount: { $lt: effective } }] },
                    { $set: { ticketsCreatedCount: effective } }
                ).catch(() => { });
            }
            return effective;
        },
        () => {
            const db = readJsonDb();
            const existingCount = (db.tickets || []).filter(t => t.userId === userId).length;
            const jUser = (db.users || []).find(u => u.id === userId);
            return Math.max(existingCount, Number(jUser?.ticketsCreatedCount || 0));
        }
    );

    const freeRemaining = Math.max(0, FREE_TICKET_LIMIT - ticketsUsed);
    return {
        freeLimit: FREE_TICKET_LIMIT,
        ticketsUsed,
        freeRemaining,
        isPremium,
        canCreateTicket: isPremium || ticketsUsed < FREE_TICKET_LIMIT
    };
}

app.get('/api/tickets/allowance', auth(), async (req, res) => {
    try {
        const allowance = await getStudentTicketAllowance(req.user.id, req.user.role);
        res.json(allowance);
    } catch (err) {
        res.status(500).json({ error: 'Failed to check ticket allowance' });
    }
});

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
    let reservedFreeSlot = false;
    let isPremiumStudent = false;
    try {
        const rawType = req.body?.type || req.body?.category || 'General';
        const { subject, message } = req.body || {};
        if (!rawType || !message || !String(message).trim()) {
            return res.status(400).json({ error: 'Category and message are required' });
        }

        if (req.user.role !== 'admin') {
            let sub = null;
            try {
                sub = await subscriptionResolver.resolveUserSubscription(req.user.id);
            } catch {
                sub = null;
            }
            isPremiumStudent = Boolean(sub && sub.hasAccess);

            if (!isPremiumStudent) {
                const allowed = await withDb(
                    async () => {
                        const existingCount = await Ticket.countDocuments({ userId: req.user.id });
                        if (existingCount >= FREE_TICKET_LIMIT) {
                            await User.updateOne(
                                { id: req.user.id, $or: [{ ticketsCreatedCount: { $exists: false } }, { ticketsCreatedCount: { $lt: existingCount } }] },
                                { $set: { ticketsCreatedCount: existingCount } }
                            ).catch(() => { });
                            return false;
                        }
                        if (existingCount > 0) {
                            await User.updateOne(
                                { id: req.user.id, $or: [{ ticketsCreatedCount: { $exists: false } }, { ticketsCreatedCount: { $lt: existingCount } }] },
                                { $set: { ticketsCreatedCount: existingCount } }
                            ).catch(() => { });
                        }
                        const reserved = await User.findOneAndUpdate(
                            {
                                id: req.user.id,
                                $or: [
                                    { ticketsCreatedCount: { $exists: false } },
                                    { ticketsCreatedCount: { $lt: FREE_TICKET_LIMIT } }
                                ]
                            },
                            { $inc: { ticketsCreatedCount: 1 } },
                            { returnDocument: 'after' }
                        ).lean();
                        return Boolean(reserved);
                    },
                    () => {
                        const db = readJsonDb();
                        const existingCount = (db.tickets || []).filter(t => t.userId === req.user.id).length;
                        const jUser = (db.users || []).find(u => u.id === req.user.id);
                        const used = Math.max(existingCount, Number(jUser?.ticketsCreatedCount || 0));
                        if (used >= FREE_TICKET_LIMIT) return false;
                        if (jUser) {
                            jUser.ticketsCreatedCount = used + 1;
                            writeJsonDb(db);
                        }
                        return true;
                    }
                );

                if (!allowed) {
                    return res.status(403).json({
                        success: false,
                        code: 'PREMIUM_REQUIRED',
                        error: 'You have used all 2 free support tickets. Upgrade to Premium to create more tickets.',
                        freeLimit: FREE_TICKET_LIMIT,
                        freeRemaining: 0
                    });
                }
                reservedFreeSlot = true;
            } else {
                // Premium student: keep lifetime counter accurate for future expiry checks
                await withDb(
                    async () => {
                        await User.updateOne(
                            { id: req.user.id },
                            { $inc: { ticketsCreatedCount: 1 } }
                        ).catch(() => { });
                    },
                    () => {
                        const db = readJsonDb();
                        const jUser = (db.users || []).find(u => u.id === req.user.id);
                        if (jUser) {
                            jUser.ticketsCreatedCount = Number(jUser.ticketsCreatedCount || 0) + 1;
                            writeJsonDb(db);
                        }
                    }
                );
            }
        }

        const now = new Date().toISOString();
        const obj = {
            id: `${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
            userId: req.user.id,
            type: rawType,
            subject: (subject && String(subject).trim()) ? String(subject).trim() : `${rawType} Request`,
            message: String(message).trim(),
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
        if (reservedFreeSlot) {
            await User.updateOne({ id: req.user.id, ticketsCreatedCount: { $gt: 0 } }, { $inc: { ticketsCreatedCount: -1 } }).catch(() => { });
        }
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
// Analytics Routes
// -------------------------------------------------------------
const ANALYTICS_FREE_DAYS = 3;
const ANALYTICS_MAX_FREE_ATTEMPTS = 5;

async function resolveAnalyticsAccessState(userId) {
    let isPremium = false;
    if (isDbMongo()) {
        try {
            const resolution = await subscriptionResolver.resolveUserSubscription(userId);
            isPremium = Boolean(resolution?.hasAccess && resolution?.isActive);
        } catch (_) {
            isPremium = false;
        }
    }

    const userDoc = await withDb(
        () => User.findOne({ id: userId }, 'id subscriptionTier subscriptionExpiresAt analyticsTestAttemptsUsed').lean(),
        () => (readJsonDb().users || []).find(u => u.id === userId)
    );

    if (!isDbMongo() && userDoc) {
        const notExpired = !userDoc.subscriptionExpiresAt || new Date(userDoc.subscriptionExpiresAt) > new Date();
        isPremium = userDoc.subscriptionTier === 'premium' && notExpired;
    }

    const testAttemptsUsed = Math.max(0, Number(userDoc?.analyticsTestAttemptsUsed || 0));
    const testAttemptsRemaining = isPremium
        ? ANALYTICS_MAX_FREE_ATTEMPTS
        : Math.max(0, ANALYTICS_MAX_FREE_ATTEMPTS - testAttemptsUsed);

    return {
        isPremium,
        freeDays: ANALYTICS_FREE_DAYS,
        testingEnabled: true,
        testAttemptsUsed,
        testAttemptsMax: ANALYTICS_MAX_FREE_ATTEMPTS,
        testAttemptsRemaining
    };
}

async function computeUserAnalytics(userId, rawTzOffset) {
    const sessions = await withDb(
        () => Session.find({ userId }).sort({ startedAt: 1 }).lean(),
        () => (readJsonDb().sessions || [])
            .filter(s => s.userId === userId)
            .sort((a, b) => String(a.startedAt || '').localeCompare(String(b.startedAt || '')))
    );
    const minutes = sessions.reduce((a, x) => a + (Number(x.minutes) || 0), 0);
    const focus = sessions.length
        ? Math.round(sessions.reduce((a, x) => a + (Number(x.focusScore) || 0), 0) / sessions.length)
        : 0;

    // Default to IST (UTC+05:30); allow valid tzOffsetMinutes override if supplied
    const rawOffset = Number(rawTzOffset);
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

    const dailyByDate = new Map(daily.map(day => [day.date, day]));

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

    return {
        sessionCount: sessions.length,
        totalMinutes: minutes,
        averageFocus: focus,
        currentStreak,
        daysStudiedLast30,
        daily,
        weekly: daily.slice(-7)
    };
}

app.get('/api/analytics/access', auth(), async (req, res) => {
    try {
        const access = await resolveAnalyticsAccessState(req.user.id);
        return res.json(access);
    } catch (err) {
        console.error('Failed to resolve analytics access:', err);
        return res.status(500).json({ error: 'Failed to check analytics access' });
    }
});

app.post('/api/analytics/open', auth(), async (req, res) => {
    try {
        let access = await resolveAnalyticsAccessState(req.user.id);
        if (!access.isPremium && access.testAttemptsRemaining <= 0) {
            return res.status(403).json({
                code: 'PREMIUM_REQUIRED',
                error: 'Free analytics trial attempts exhausted. Upgrade to Premium for unlimited Analytics.',
                access
            });
        }

        if (!access.isPremium) {
            await withDb(
                async () => {
                    await User.updateOne(
                        { id: req.user.id },
                        { $inc: { analyticsTestAttemptsUsed: 1 } }
                    );
                    const db = readJsonDb();
                    const u = (db.users || []).find(x => x.id === req.user.id);
                    if (u) {
                        u.analyticsTestAttemptsUsed = (Number(u.analyticsTestAttemptsUsed) || 0) + 1;
                        writeJsonDb(db);
                    }
                },
                () => {
                    const db = readJsonDb();
                    const u = (db.users || []).find(x => x.id === req.user.id);
                    if (u) {
                        u.analyticsTestAttemptsUsed = (Number(u.analyticsTestAttemptsUsed) || 0) + 1;
                        writeJsonDb(db);
                    }
                }
            );
            access = await resolveAnalyticsAccessState(req.user.id);
        }

        const analyticsData = await computeUserAnalytics(req.user.id, req.query?.tzOffsetMinutes);
        return res.json({
            ...analyticsData,
            access
        });
    } catch (err) {
        console.error('Failed to open analytics:', err);
        return res.status(500).json({ error: 'Failed to open analytics' });
    }
});

app.get('/api/analytics', auth(), async (req, res) => {
    try {
        const access = await resolveAnalyticsAccessState(req.user.id);
        const analyticsData = await computeUserAnalytics(req.user.id, req.query?.tzOffsetMinutes);
        return res.json({
            ...analyticsData,
            access
        });
    } catch (err) {
        console.error('Failed to calculate analytics:', err);
        return res.status(500).json({
            error: 'Failed to calculate analytics'
        });
    }
});

// Duplicate shadowed /api/mitra/chat route removed — see authoritative route above.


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

function getTargetMinutesForDate(student, dateStr) {
    const fallback = student?.dailyGoalMinutes != null ? Number(student.dailyGoalMinutes) : 480;
    const history = Array.isArray(student?.studyTargetHistory) ? student.studyTargetHistory : [];
    if (history.length === 0) return Math.max(0, fallback);
    const sorted = [...history].sort((a, b) => String(a.effectiveFrom).localeCompare(String(b.effectiveFrom)));
    let active = sorted[0].effectiveFrom <= dateStr ? Number(sorted[0].targetMinutes) : fallback;
    for (const entry of sorted) {
        if (String(entry.effectiveFrom).slice(0, 10) <= dateStr) {
            active = Number(entry.targetMinutes);
        }
    }
    return Math.max(0, Number.isFinite(active) ? active : fallback);
}

function buildPeriodStats(actualMinutes, targetMinutes) {
    const actual = Math.max(0, Math.round(Number(actualMinutes) || 0));
    const target = Math.max(0, Math.round(Number(targetMinutes) || 0));
    const remainingMinutes = Math.max(0, target - actual);
    const exceededMinutes = Math.max(0, actual - target);
    const progressPercentage = target > 0 ? Math.round((actual / target) * 100) : 0;
    return {
        actualMinutes: actual,
        targetMinutes: target,
        remainingMinutes,
        exceededMinutes,
        progressPercentage,
        isExceeded: target > 0 && actual > target
    };
}

function formatDateYMD(d) {
    return d.toISOString().slice(0, 10);
}

app.get('/api/admin/students/:id/study-analytics', auth('admin'), async (req, res) => {
    try {
        const studentId = String(req.params.id || '').trim();
        const range = ['daily', 'weekly', 'monthly'].includes(req.query.range) ? req.query.range : 'daily';

        const student = await withDb(
            async () => {
                const u = await User.findOne({ id: studentId }, '-passwordHash').lean();
                return u ? cleanDoc(u) : null;
            },
            () => {
                const u = (readJsonDb().users || []).find(x => String(x.id) === studentId);
                return u ? publicUser(u) : null;
            }
        );

        if (!student) {
            return res.status(404).json({ error: 'Student not found' });
        }

        const sessions = await withDb(
            async () => (await Session.find({ userId: student.id }).lean()).map(cleanDoc),
            () => (readJsonDb().sessions || []).filter(s => String(s.userId) === String(student.id))
        );

        const actualByDate = {};
        let overallActualMinutes = 0;
        for (const s of sessions || []) {
            const mins = Math.max(0, Number(s.minutes) || 0);
            overallActualMinutes += mins;
            const dateKey = String(s.startedAt || '').slice(0, 10);
            if (dateKey && /^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
                actualByDate[dateKey] = (actualByDate[dateKey] || 0) + mins;
            }
        }

        const now = new Date();
        const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
        const todayStr = formatDateYMD(todayUtc);
        const currentTargetMinutes = getTargetMinutesForDate(student, todayStr);

        // Today period
        const todayStats = buildPeriodStats(actualByDate[todayStr] || 0, currentTargetMinutes);

        // Last 7 days (This week)
        let weekActual = 0;
        let weekTarget = 0;
        for (let i = 6; i >= 0; i--) {
            const d = new Date(todayUtc);
            d.setUTCDate(d.getUTCDate() - i);
            const key = formatDateYMD(d);
            weekActual += actualByDate[key] || 0;
            weekTarget += getTargetMinutesForDate(student, key);
        }
        const weekStats = buildPeriodStats(weekActual, weekTarget);

        // Current month to date
        let monthActual = 0;
        let monthTarget = 0;
        const daysElapsedInMonth = todayUtc.getUTCDate();
        for (let day = 1; day <= daysElapsedInMonth; day++) {
            const d = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth(), day));
            const key = formatDateYMD(d);
            monthActual += actualByDate[key] || 0;
            monthTarget += getTargetMinutesForDate(student, key);
        }
        const monthStats = buildPeriodStats(monthActual, monthTarget);

        // Build chart series for requested dateRange
        const series = [];
        if (range === 'daily') {
            for (let i = 6; i >= 0; i--) {
                const d = new Date(todayUtc);
                d.setUTCDate(d.getUTCDate() - i);
                const key = formatDateYMD(d);
                const actualMins = actualByDate[key] || 0;
                const targetMins = getTargetMinutesForDate(student, key);
                const dayName = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
                const dayNum = d.getUTCDate();
                series.push({
                    label: `${dayName} ${dayNum}`,
                    date: key,
                    targetMinutes: targetMins,
                    actualMinutes: actualMins,
                    targetHours: Number((targetMins / 60).toFixed(2)),
                    actualHours: Number((actualMins / 60).toFixed(2)),
                    progressPercentage: targetMins > 0 ? Math.round((actualMins / targetMins) * 100) : 0
                });
            }
        } else if (range === 'weekly') {
            for (let w = 3; w >= 0; w--) {
                let wActual = 0;
                let wTarget = 0;
                const endD = new Date(todayUtc);
                endD.setUTCDate(endD.getUTCDate() - w * 7);
                const startD = new Date(endD);
                startD.setUTCDate(startD.getUTCDate() - 6);
                for (let i = 0; i < 7; i++) {
                    const d = new Date(startD);
                    d.setUTCDate(d.getUTCDate() + i);
                    const key = formatDateYMD(d);
                    wActual += actualByDate[key] || 0;
                    wTarget += getTargetMinutesForDate(student, key);
                }
                const label = `${startD.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}`;
                series.push({
                    label,
                    date: `${formatDateYMD(startD)}..${formatDateYMD(endD)}`,
                    targetMinutes: wTarget,
                    actualMinutes: wActual,
                    targetHours: Number((wTarget / 60).toFixed(2)),
                    actualHours: Number((wActual / 60).toFixed(2)),
                    progressPercentage: wTarget > 0 ? Math.round((wActual / wTarget) * 100) : 0
                });
            }
        } else {
            for (let m = 5; m >= 0; m--) {
                const mDate = new Date(Date.UTC(todayUtc.getUTCFullYear(), todayUtc.getUTCMonth() - m, 1));
                const year = mDate.getUTCFullYear();
                const monthIdx = mDate.getUTCMonth();
                const isCurrentMonth = year === todayUtc.getUTCFullYear() && monthIdx === todayUtc.getUTCMonth();
                const daysInMonth = isCurrentMonth
                    ? todayUtc.getUTCDate()
                    : new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
                let mActual = 0;
                let mTarget = 0;
                for (let day = 1; day <= daysInMonth; day++) {
                    const d = new Date(Date.UTC(year, monthIdx, day));
                    const key = formatDateYMD(d);
                    mActual += actualByDate[key] || 0;
                    mTarget += getTargetMinutesForDate(student, key);
                }
                const label = mDate.toLocaleDateString('en-US', { month: 'short', year: '2-digit', timeZone: 'UTC' });
                series.push({
                    label,
                    date: `${year}-${String(monthIdx + 1).padStart(2, '0')}`,
                    targetMinutes: mTarget,
                    actualMinutes: mActual,
                    targetHours: Number((mTarget / 60).toFixed(2)),
                    actualHours: Number((mActual / 60).toFixed(2)),
                    progressPercentage: mTarget > 0 ? Math.round((mActual / mTarget) * 100) : 0
                });
            }
        }

        const rangeTotals = series.reduce(
            (acc, item) => {
                acc.actual += item.actualMinutes;
                acc.target += item.targetMinutes;
                return acc;
            },
            { actual: 0, target: 0 }
        );
        const rangeStats = buildPeriodStats(rangeTotals.actual, rangeTotals.target);

        res.json({
            studentId: student.id,
            customStudyTargetMinutes: currentTargetMinutes,
            customStudyTargetHours: Number((currentTargetMinutes / 60).toFixed(2)),
            dateRange: range,
            actualStudyTimeMinutes: rangeStats.actualMinutes,
            targetStudyTimeMinutes: rangeStats.targetMinutes,
            remainingMinutes: rangeStats.remainingMinutes,
            exceededMinutes: rangeStats.exceededMinutes,
            progressPercentage: rangeStats.progressPercentage,
            isExceeded: rangeStats.isExceeded,
            periods: {
                today: todayStats,
                week: weekStats,
                month: monthStats,
                overall: {
                    actualMinutes: Math.round(overallActualMinutes),
                    sessionCount: (sessions || []).length
                }
            },
            series
        });
    } catch (err) {
        res.status(500).json({ error: 'Failed to calculate student study analytics' });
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
            announcementType,
            offerTitle: announcementType === 'offer' ? String(body.offerTitle || resolvedTitle).trim() : '',
            offerDescription: announcementType === 'offer' ? String(body.offerDescription || resolvedMessage).trim() : '',
            offerBadge: announcementType === 'offer' ? String(body.offerBadge || 'PREMIUM OFFER').trim() : '',
            offerImage: announcementType === 'offer' ? String(body.offerImage || '').trim() : '',
            originalPrice: body.originalPrice !== undefined && body.originalPrice !== '' && body.originalPrice !== null ? Number(body.originalPrice) : null,
            offerPrice: body.offerPrice !== undefined && body.offerPrice !== '' && body.offerPrice !== null ? Number(body.offerPrice) : null,
            discount: announcementType === 'offer' ? String(body.discount || '').trim() : '',
            courseName: announcementType === 'offer' ? String(body.courseName || '').trim() : '',
            planId: announcementType === 'offer' ? String(body.planId || '').trim() : '',
            validFrom: String(body.validFrom || '').trim(),
            validUntil: String(body.validUntil || '').trim(),
            ctaText: announcementType === 'offer' ? String(body.ctaText || 'Subscribe Now').trim() : '',
            ctaLink: announcementType === 'offer' ? String(body.ctaLink || 'Premium').trim() : '',
            popupEnabled: announcementType === 'offer' ? Boolean(body.popupEnabled) : false,
            isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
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
// Admin Subscription / Premium Management Routes
// -------------------------------------------------------------
const premiumRoutes = require('./routes/premiumRoutes');
app.use('/api', (req, res, next) => {
    const authHeader = req.headers.authorization || '';
    if (authHeader.startsWith('Bearer ')) {
        try {
            const token = authHeader.replace(/^Bearer /, '');
            req.user = jwt.verify(token, secret);
        } catch (_) { }
    }
    next();
}, premiumRoutes);

app.use('/api', (req, res) => {
    res.status(404).json({
        success: false,
        error: `API endpoint not found: ${req.method} ${req.originalUrl}`
    });
});

app.use((err, req, res, next) => {
    const status = Number(err?.status || err?.statusCode) || 500;
    const message = status >= 500 && isProductionEnv
        ? 'Internal server error'
        : (err?.message || 'Internal server error');
    if (status >= 500) {
        console.error('[Express Error]', err?.message || err);
    }
    res.status(status).json({
        success: false,
        error: message
    });
});

// Server Initialization
// -------------------------------------------------------------
const port = process.env.PORT || 4000;

async function startServer() {
    if (process.env.MONGODB_URI) {
        try {
            await connectDB();
            isMongoConnected = true;
            console.log('[Server] Connected to MongoDB Atlas');
        } catch (err) {
            console.error(`[Server] MongoDB connection failed: ${err.message}. Falling back to local data/db.json storage.`);
            isMongoConnected = false;
        }
    } else {
        console.log('[Server] MONGODB_URI not provided; running with local data/db.json storage.');
        isMongoConnected = false;
    }

    const server = app.listen(port, '0.0.0.0', () => {
        console.log(`Abhyas API listening on 0.0.0.0:${port} (http://localhost:${port})`);
    });
    server.on('error', (err) => {
        console.error('[Server Listen Error]', err.message);
    });

    // Background auto-reconnect interval if connection drops or network changes (every 2 minutes)
    setInterval(async () => {
        if (!isDbMongo() && process.env.MONGODB_URI) {
            try {
                await connectDB();
                isMongoConnected = true;
                console.log('[Server] Reconnected to MongoDB Atlas in background!');
            } catch (_) {
                // Silently wait for next 2-minute cycle
            }
        }
    }, 120000);

    return server;
}

if (require.main === module) {
    startServer();
}

module.exports = { app, startServer };

