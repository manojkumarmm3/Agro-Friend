'use strict';

// Agro Friend — full-stack farm companion
// Requires Node.js 22.13+ (built-in node:sqlite; no npm packages required).

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');

function loadEnvFile() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const index = trimmed.indexOf('=');
    if (index < 1) continue;
    const key = trimmed.slice(0, index).trim();
    let value = trimmed.slice(index + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (!(key in process.env)) process.env[key] = value;
  }
}
loadEnvFile();

// DATA_DIR can point to a persistent volume on a hosting provider.
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const PORT = Number(process.env.PORT || 3000);
// Bind to all interfaces for GitHub Codespaces and cloud web services.
const HOST = process.env.HOST || '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || '';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const DATA_GOV_API_KEY = process.env.DATA_GOV_API_KEY || '';
const MARKET_RESOURCE_ID = process.env.MARKET_RESOURCE_ID || '9ef84268-d588-465a-a308-a864a43d0070';

const db = new DatabaseSync(path.join(DATA_DIR, 'agrofriend.sqlite'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    phone TEXT,
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('farmer','buyer')),
    language TEXT NOT NULL DEFAULT 'en',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS farms (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    farm_name TEXT NOT NULL,
    village TEXT NOT NULL,
    district TEXT NOT NULL,
    state TEXT NOT NULL,
    latitude REAL,
    longitude REAL,
    land_acres REAL,
    crop TEXT NOT NULL,
    variety TEXT,
    growth_stage TEXT,
    sowing_date TEXT,
    soil_type TEXT,
    irrigation TEXT,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    farm_id INTEGER REFERENCES farms(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    details TEXT,
    due_date TEXT,
    completed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS expenses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    farm_id INTEGER REFERENCES farms(id) ON DELETE SET NULL,
    category TEXT NOT NULL,
    description TEXT,
    amount REAL NOT NULL CHECK(amount > 0),
    expense_date TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    farm_id INTEGER REFERENCES farms(id) ON DELETE SET NULL,
    crop TEXT NOT NULL,
    quantity REAL NOT NULL CHECK(quantity > 0),
    unit TEXT NOT NULL,
    price_per_unit REAL NOT NULL CHECK(price_per_unit > 0),
    sale_date TEXT NOT NULL,
    buyer_name TEXT,
    notes TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS listings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    seller_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    crop TEXT NOT NULL,
    variety TEXT,
    quantity REAL NOT NULL CHECK(quantity > 0),
    unit TEXT NOT NULL,
    price_per_unit REAL NOT NULL CHECK(price_per_unit > 0),
    location TEXT NOT NULL,
    district TEXT NOT NULL,
    state TEXT NOT NULL,
    available_date TEXT,
    notes TEXT,
    status TEXT NOT NULL DEFAULT 'available' CHECK(status IN ('available','reserved','sold','withdrawn')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS enquiries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    listing_id INTEGER NOT NULL REFERENCES listings(id) ON DELETE CASCADE,
    buyer_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    message TEXT NOT NULL,
    contact_phone TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(listing_id, buyer_id, message)
  );
  CREATE INDEX IF NOT EXISTS idx_farms_user ON farms(user_id);
  CREATE INDEX IF NOT EXISTS idx_tasks_user_due ON tasks(user_id, due_date);
  CREATE INDEX IF NOT EXISTS idx_expenses_user_date ON expenses(user_id, expense_date);
  CREATE INDEX IF NOT EXISTS idx_sales_user_date ON sales(user_id, sale_date);
  CREATE INDEX IF NOT EXISTS idx_listings_search ON listings(status, state, district, crop);
  CREATE INDEX IF NOT EXISTS idx_enquiries_listing ON enquiries(listing_id);
`);

const sendJson = (res, status, data) => {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Cross-Origin-Resource-Policy': 'same-origin'
  });
  res.end(body);
};

function parseCookies(header = '') {
  const cookies = {};
  for (const part of header.split(';')) {
    const at = part.indexOf('=');
    if (at > -1) cookies[part.slice(0, at).trim()] = decodeURIComponent(part.slice(at + 1).trim());
  }
  return cookies;
}

function setCookie(res, name, value, maxAge) {
  const bits = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAge}`];
  if (IS_PROD) bits.push('Secure');
  res.setHeader('Set-Cookie', bits.join('; '));
}

function clearCookie(res, name) {
  const bits = [`${name}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (IS_PROD) bits.push('Secure');
  res.setHeader('Set-Cookie', bits.join('; '));
}

function hashToken(token) { return crypto.createHash('sha256').update(token).digest('hex'); }
function hashPassword(password, salt) { return crypto.scryptSync(password, salt, 64).toString('hex'); }

function getUser(req) {
  const token = parseCookies(req.headers.cookie || '').agrofriend_session;
  if (!token) return null;
  const tokenHash = hashToken(token);
  const row = db.prepare(`SELECT u.id, u.name, u.email, u.phone, u.role, u.language
    FROM sessions s JOIN users u ON u.id=s.user_id
    WHERE s.token_hash=? AND s.expires_at>?`).get(tokenHash, Date.now());
  return row || null;
}

function issueSession(userId, res) {
  const token = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashToken(token);
  const expires = Date.now() + 1000 * 60 * 60 * 24 * 14;
  db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(tokenHash, userId, expires);
  setCookie(res, 'agrofriend_session', token, 60 * 60 * 24 * 14);
}

function clean(value, max = 240) {
  if (value === undefined || value === null) return '';
  return String(value).trim().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, max);
}

function numberOrNull(value) {
  if (value === '' || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

async function readBody(req, limit = 8 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('Request is too large.'), { status: 413 });
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  const raw = Buffer.concat(chunks).toString('utf8');
  try { return JSON.parse(raw); }
  catch { throw Object.assign(new Error('Request body must be valid JSON.'), { status: 400 }); }
}

function requireAuth(req, res) {
  const user = getUser(req);
  if (!user) sendJson(res, 401, { error: 'Please sign in to use this feature.' });
  return user;
}

function rejectForeignOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const a = new URL(origin);
    const host = req.headers.host;
    return a.host !== host;
  } catch { return true; }
}

const loginAttempts = new Map();
function checkLoginRate(req) {
  const ip = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const entry = loginAttempts.get(ip) || { count: 0, start: now };
  if (now - entry.start > 10 * 60 * 1000) { entry.count = 0; entry.start = now; }
  entry.count += 1;
  loginAttempts.set(ip, entry);
  return entry.count <= 12;
}

async function externalJson(url, options = {}, timeoutMs = 18000) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  const text = await response.text();
  let data;
  try { data = JSON.parse(text); }
  catch { data = { message: text.slice(0, 500) }; }
  if (!response.ok) {
    const reason = data?.message || data?.error || `Provider returned HTTP ${response.status}`;
    throw Object.assign(new Error(String(reason).slice(0, 400)), { status: 502 });
  }
  return data;
}

async function callGemini(contents, systemInstruction) {
  if (!GEMINI_API_KEY) throw Object.assign(new Error('AI is not connected. Add GEMINI_API_KEY to the server .env file to enable AI chat and crop image analysis.'), { status: 503 });
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`;
  const payload = {
    systemInstruction: { parts: [{ text: systemInstruction }] },
    contents,
    generationConfig: { temperature: 0.25, maxOutputTokens: 1200 }
  };
  const data = await externalJson(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': GEMINI_API_KEY },
    body: JSON.stringify(payload)
  }, 35000);
  const text = (data.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('\n').trim();
  if (!text) throw Object.assign(new Error(data.promptFeedback?.blockReason ? `The AI provider blocked this request (${data.promptFeedback.blockReason}).` : 'The AI provider returned no text. Check the configured model and API key.'), { status: 502 });
  return text;
}

function userSafe(row) {
  return row ? { id: row.id, name: row.name, email: row.email, phone: row.phone || '', role: row.role, language: row.language || 'en' } : null;
}

async function handleApi(req, res, url) {
  const method = req.method;
  const p = url.pathname;

  if (rejectForeignOrigin(req) && method !== 'GET' && method !== 'HEAD') return sendJson(res, 403, { error: 'Cross-origin request blocked.' });

  if (p === '/api/health' && method === 'GET') {
    return sendJson(res, 200, {
      app: 'Agro Friend',
      status: 'running',
      storage: 'SQLite persistent database',
      integrations: {
        weather: { configured: true, provider: 'Open-Meteo', note: 'Forecast model data; not a farm-mounted observation station.' },
        imdWarnings: { configured: true, provider: 'India Meteorological Department', note: 'Official district warning endpoint; provider availability may vary.' },
        mandiPrices: { configured: Boolean(DATA_GOV_API_KEY), provider: 'data.gov.in / AGMARKNET', note: DATA_GOV_API_KEY ? 'API key configured; resource access is checked when queried.' : 'Requires an approved data.gov.in API key and enabled resource access.' },
        ai: { configured: Boolean(GEMINI_API_KEY), provider: 'Google Gemini', model: GEMINI_API_KEY ? GEMINI_MODEL : null, note: GEMINI_API_KEY ? 'Server-side AI key configured.' : 'Requires GEMINI_API_KEY in server .env.' }
      }
    });
  }

  if (p === '/api/session' && method === 'GET') {
    const user = getUser(req);
    return sendJson(res, 200, { user: userSafe(user), integrations: {
      mandi: Boolean(DATA_GOV_API_KEY), ai: Boolean(GEMINI_API_KEY)
    } });
  }

  if (p === '/api/register' && method === 'POST') {
    if (!checkLoginRate(req)) return sendJson(res, 429, { error: 'Too many account requests. Try again later.' });
    const body = await readBody(req, 20000);
    const name = clean(body.name, 90);
    const email = clean(body.email, 180).toLowerCase();
    const phone = clean(body.phone, 30);
    const password = String(body.password || '');
    const role = body.role === 'buyer' ? 'buyer' : 'farmer';
    if (name.length < 2) return sendJson(res, 400, { error: 'Enter your full name.' });
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return sendJson(res, 400, { error: 'Enter a valid email address.' });
    if (password.length < 8) return sendJson(res, 400, { error: 'Password must contain at least 8 characters.' });
    if (password.length > 200) return sendJson(res, 400, { error: 'Password is too long.' });
    const salt = crypto.randomBytes(16).toString('hex');
    try {
      const result = db.prepare('INSERT INTO users(name,email,phone,password_hash,salt,role) VALUES(?,?,?,?,?,?)').run(name, email, phone, hashPassword(password, salt), salt, role);
      issueSession(Number(result.lastInsertRowid), res);
      const user = db.prepare('SELECT id,name,email,phone,role,language FROM users WHERE id=?').get(Number(result.lastInsertRowid));
      return sendJson(res, 201, { user: userSafe(user) });
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) return sendJson(res, 409, { error: 'An account with this email already exists.' });
      throw error;
    }
  }

  if (p === '/api/login' && method === 'POST') {
    if (!checkLoginRate(req)) return sendJson(res, 429, { error: 'Too many login attempts. Try again in a few minutes.' });
    const body = await readBody(req, 12000);
    const email = clean(body.email, 180).toLowerCase();
    const password = String(body.password || '');
    const user = db.prepare('SELECT * FROM users WHERE email=?').get(email);
    if (!user || !crypto.timingSafeEqual(Buffer.from(hashPassword(password, user.salt), 'hex'), Buffer.from(user.password_hash, 'hex'))) {
      return sendJson(res, 401, { error: 'Email or password is incorrect.' });
    }
    issueSession(user.id, res);
    return sendJson(res, 200, { user: userSafe(user) });
  }

  if (p === '/api/logout' && method === 'POST') {
    const token = parseCookies(req.headers.cookie || '').agrofriend_session;
    if (token) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(hashToken(token));
    clearCookie(res, 'agrofriend_session');
    return sendJson(res, 200, { ok: true });
  }

  if (p === '/api/imd/warnings' && method === 'GET') {
    const district = clean(url.searchParams.get('district'), 100);
    try {
      const data = await externalJson('https://api.imd.gov.in/api/v1/districtwarning', { headers: { 'Accept': 'application/json' } }, 15000);
      const rows = Array.isArray(data) ? data : (Array.isArray(data.data) ? data.data : []);
      const normalized = district.toLowerCase().replace(/\s+/g, ' ').trim();
      const matches = normalized ? rows.filter(r => clean(r.District || r.district, 100).toLowerCase().replace(/\s+/g, ' ').trim() === normalized) : [];
      return sendJson(res, 200, { source: 'India Meteorological Department', fetchedAt: new Date().toISOString(), district, matches });
    } catch (error) {
      return sendJson(res, error.status || 502, { error: `IMD warning service is currently unavailable: ${error.message}` });
    }
  }

  if (p === '/api/market' && method === 'GET') {
    if (!DATA_GOV_API_KEY) return sendJson(res, 503, { configured: false, error: 'Live mandi prices are not connected. Add an approved DATA_GOV_API_KEY to .env and ensure the AGMARKNET resource API is enabled for your key.' });
    const commodity = clean(url.searchParams.get('commodity'), 80);
    const state = clean(url.searchParams.get('state'), 80);
    const district = clean(url.searchParams.get('district'), 80);
    const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 30)));
    const params = new URLSearchParams({ 'api-key': DATA_GOV_API_KEY, format: 'json', limit: String(limit), offset: '0' });
    if (state) params.set('filters[state.keyword]', state);
    if (district) params.set('filters[district]', district);
    if (commodity) params.set('filters[commodity]', commodity);
    try {
      const data = await externalJson(`https://api.data.gov.in/resource/${encodeURIComponent(MARKET_RESOURCE_ID)}?${params.toString()}`, { headers: { 'Accept': 'application/json' } }, 18000);
      if (!Array.isArray(data.records)) return sendJson(res, 502, { configured: true, error: data.message || 'AGMARKNET returned no records. Confirm resource API access from data.gov.in.' });
      return sendJson(res, 200, { configured: true, source: 'AGMARKNET / data.gov.in', granularity: 'daily', fetchedAt: new Date().toISOString(), total: Number(data.total || data.count || data.records.length), records: data.records });
    } catch (error) {
      return sendJson(res, 502, { configured: true, error: `AGMARKNET request failed: ${error.message}. The dataset page may require a separate API access request.` });
    }
  }

  if (p === '/api/assistant/chat' && method === 'POST') {
    const body = await readBody(req, 60000);
    const messages = Array.isArray(body.messages) ? body.messages.slice(-10) : [];
    if (!messages.length) return sendJson(res, 400, { error: 'Enter a question first.' });
    const contents = messages.map(m => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: clean(m.text, 5000) }]
    })).filter(m => m.parts[0].text);
    const context = clean(body.context, 2500);
    const system = `You are Agro Friend, a cautious agricultural information assistant for farmers in India. Answer in the user's language when clear (Kannada or English). Use simple, practical language. Treat supplied weather/soil/crop context as user/provider data, not proof of diagnosis. Never invent live weather, mandi prices, scheme eligibility, subsidy amounts, pesticide dose, or official warnings. Do not prescribe pesticides or mix rates. For diagnosis or treatment, explain uncertainty and direct the farmer to a Krishi Vigyan Kendra, Raitha Samparka Kendra, or qualified agriculture officer. Distinguish general information from verified local advisories. Encourage checking product labels and local official advice. User context: ${context || 'No farm context supplied.'}`;
    try {
      const answer = await callGemini(contents, system);
      return sendJson(res, 200, { answer, provider: 'Google Gemini', model: GEMINI_MODEL });
    } catch (error) {
      return sendJson(res, error.status || 502, { error: error.message });
    }
  }

  if (p === '/api/assistant/diagnose' && method === 'POST') {
    const body = await readBody(req, 8 * 1024 * 1024);
    const mimeType = clean(body.mimeType, 80);
    const imageData = String(body.imageBase64 || '').replace(/^data:[^,]+,/, '');
    const crop = clean(body.crop, 100) || 'Not specified';
    const symptoms = clean(body.symptoms, 1000);
    if (!/^image\/(jpeg|png|webp)$/.test(mimeType)) return sendJson(res, 400, { error: 'Upload a JPG, PNG or WEBP crop image.' });
    if (!imageData || imageData.length > 7 * 1024 * 1024) return sendJson(res, 400, { error: 'Image is missing or larger than the allowed size.' });
    const system = 'You are a cautious plant-health triage assistant. Analyse only visible symptoms in the image. Do not claim a definitive diagnosis from one image. Return: (1) visible observations, (2) possible causes with uncertainty, (3) safe non-chemical checks, (4) what additional photos or observations are needed, (5) when to contact a local agriculture expert. Do not provide pesticide products, doses or chemical mixing instructions. Clearly state that image analysis is preliminary and cannot replace lab diagnosis or local expert assessment.';
    const contents = [{ role: 'user', parts: [
      { text: `Crop: ${crop}. Farmer observations: ${symptoms || 'Not provided'}. Please assess visible symptoms cautiously.` },
      { inline_data: { mime_type: mimeType, data: imageData } }
    ] }];
    try {
      const answer = await callGemini(contents, system);
      return sendJson(res, 200, { answer, provider: 'Google Gemini', model: GEMINI_MODEL, status: 'preliminary_visual_assessment' });
    } catch (error) {
      return sendJson(res, error.status || 502, { error: error.message });
    }
  }

  // Published crop listings are public to browse; publishing and enquiries still require accounts.
  if (p === '/api/listings' && method === 'GET') {
    const crop = clean(url.searchParams.get('crop'), 80);
    const district = clean(url.searchParams.get('district'), 80);
    const state = clean(url.searchParams.get('state'), 80);
    let sql = `SELECT l.id,l.crop,l.variety,l.quantity,l.unit,l.price_per_unit,l.location,l.district,l.state,l.available_date,l.notes,l.status,l.created_at,u.name AS seller_name,u.phone AS seller_phone
      FROM listings l JOIN users u ON u.id=l.seller_id WHERE l.status='available'`;
    const args = [];
    if (crop) { sql += ' AND l.crop LIKE ?'; args.push(`%${crop}%`); }
    if (district) { sql += ' AND l.district LIKE ?'; args.push(`%${district}%`); }
    if (state) { sql += ' AND l.state LIKE ?'; args.push(`%${state}%`); }
    sql += ' ORDER BY l.created_at DESC LIMIT 100';
    return sendJson(res, 200, { listings: db.prepare(sql).all(...args) });
  }

  // Everything below this point requires an authenticated user.
  const user = requireAuth(req, res);
  if (!user) return;

  if (p === '/api/profile' && method === 'GET') {
    const profile = db.prepare('SELECT id,name,email,phone,role,language,created_at FROM users WHERE id=?').get(user.id);
    return sendJson(res, 200, { user: userSafe(profile), farms: db.prepare('SELECT * FROM farms WHERE user_id=? ORDER BY id DESC').all(user.id) });
  }

  if (p === '/api/profile' && method === 'PUT') {
    const body = await readBody(req, 12000);
    const name = clean(body.name, 90);
    const phone = clean(body.phone, 30);
    const language = body.language === 'kn' ? 'kn' : 'en';
    if (name.length < 2) return sendJson(res, 400, { error: 'Name must contain at least 2 characters.' });
    db.prepare('UPDATE users SET name=?,phone=?,language=? WHERE id=?').run(name, phone, language, user.id);
    return sendJson(res, 200, { user: userSafe(db.prepare('SELECT id,name,email,phone,role,language FROM users WHERE id=?').get(user.id)) });
  }

  if (p === '/api/farms' && method === 'GET') {
    return sendJson(res, 200, { farms: db.prepare('SELECT * FROM farms WHERE user_id=? ORDER BY id DESC').all(user.id) });
  }

  if (p === '/api/farms' && method === 'POST') {
    if (user.role !== 'farmer') return sendJson(res, 403, { error: 'Only farmer accounts can register farms.' });
    const b = await readBody(req, 20000);
    const farm = {
      farm_name: clean(b.farm_name, 100), village: clean(b.village, 100), district: clean(b.district, 100), state: clean(b.state, 100),
      latitude: numberOrNull(b.latitude), longitude: numberOrNull(b.longitude), land_acres: numberOrNull(b.land_acres),
      crop: clean(b.crop, 100), variety: clean(b.variety, 100), growth_stage: clean(b.growth_stage, 80), sowing_date: clean(b.sowing_date, 20),
      soil_type: clean(b.soil_type, 80), irrigation: clean(b.irrigation, 80), notes: clean(b.notes, 1000)
    };
    if (!farm.farm_name || !farm.village || !farm.district || !farm.state || !farm.crop) return sendJson(res, 400, { error: 'Farm name, village, district, state and crop are required.' });
    if (farm.land_acres !== null && farm.land_acres <= 0) return sendJson(res, 400, { error: 'Land area must be greater than zero.' });
    const result = db.prepare(`INSERT INTO farms(user_id,farm_name,village,district,state,latitude,longitude,land_acres,crop,variety,growth_stage,sowing_date,soil_type,irrigation,notes)
      VALUES(@user_id,@farm_name,@village,@district,@state,@latitude,@longitude,@land_acres,@crop,@variety,@growth_stage,@sowing_date,@soil_type,@irrigation,@notes)`).run({ user_id: user.id, ...farm });
    return sendJson(res, 201, { farm: db.prepare('SELECT * FROM farms WHERE id=? AND user_id=?').get(Number(result.lastInsertRowid), user.id) });
  }

  const farmRoute = p.match(/^\/api\/farms\/(\d+)$/);
  if (farmRoute && method === 'DELETE') {
    const result = db.prepare('DELETE FROM farms WHERE id=? AND user_id=?').run(Number(farmRoute[1]), user.id);
    return sendJson(res, result.changes ? 200 : 404, result.changes ? { ok: true } : { error: 'Farm not found.' });
  }

  if (p === '/api/tasks' && method === 'GET') {
    return sendJson(res, 200, { tasks: db.prepare('SELECT t.*, f.farm_name FROM tasks t LEFT JOIN farms f ON f.id=t.farm_id WHERE t.user_id=? ORDER BY CASE WHEN t.completed=0 THEN 0 ELSE 1 END, t.due_date IS NULL, t.due_date, t.id DESC').all(user.id) });
  }
  if (p === '/api/tasks' && method === 'POST') {
    const b = await readBody(req, 12000);
    const title = clean(b.title, 160);
    const details = clean(b.details, 1000);
    const dueDate = clean(b.due_date, 20);
    const farmId = numberOrNull(b.farm_id);
    if (!title) return sendJson(res, 400, { error: 'Task title is required.' });
    if (farmId !== null && !db.prepare('SELECT id FROM farms WHERE id=? AND user_id=?').get(farmId, user.id)) return sendJson(res, 400, { error: 'Selected farm was not found.' });
    const result = db.prepare('INSERT INTO tasks(user_id,farm_id,title,details,due_date) VALUES(?,?,?,?,?)').run(user.id, farmId, title, details, dueDate || null);
    return sendJson(res, 201, { task: db.prepare('SELECT * FROM tasks WHERE id=?').get(Number(result.lastInsertRowid)) });
  }
  const taskRoute = p.match(/^\/api\/tasks\/(\d+)$/);
  if (taskRoute && method === 'PATCH') {
    const b = await readBody(req, 10000);
    const task = db.prepare('SELECT * FROM tasks WHERE id=? AND user_id=?').get(Number(taskRoute[1]), user.id);
    if (!task) return sendJson(res, 404, { error: 'Task not found.' });
    const completed = b.completed === undefined ? task.completed : (b.completed ? 1 : 0);
    const title = b.title === undefined ? task.title : clean(b.title, 160);
    db.prepare('UPDATE tasks SET completed=?,title=? WHERE id=? AND user_id=?').run(completed, title, task.id, user.id);
    return sendJson(res, 200, { task: db.prepare('SELECT * FROM tasks WHERE id=?').get(task.id) });
  }
  if (taskRoute && method === 'DELETE') {
    const result = db.prepare('DELETE FROM tasks WHERE id=? AND user_id=?').run(Number(taskRoute[1]), user.id);
    return sendJson(res, result.changes ? 200 : 404, result.changes ? { ok: true } : { error: 'Task not found.' });
  }

  if (p === '/api/expenses' && method === 'GET') {
    return sendJson(res, 200, { expenses: db.prepare('SELECT e.*, f.farm_name FROM expenses e LEFT JOIN farms f ON f.id=e.farm_id WHERE e.user_id=? ORDER BY e.expense_date DESC, e.id DESC').all(user.id) });
  }
  if (p === '/api/expenses' && method === 'POST') {
    const b = await readBody(req, 12000);
    const category = clean(b.category, 80);
    const description = clean(b.description, 300);
    const amount = numberOrNull(b.amount);
    const expenseDate = clean(b.expense_date, 20);
    const farmId = numberOrNull(b.farm_id);
    if (!category || amount === null || amount <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(expenseDate)) return sendJson(res, 400, { error: 'Enter a category, valid positive amount and expense date.' });
    if (farmId !== null && !db.prepare('SELECT id FROM farms WHERE id=? AND user_id=?').get(farmId, user.id)) return sendJson(res, 400, { error: 'Selected farm was not found.' });
    const result = db.prepare('INSERT INTO expenses(user_id,farm_id,category,description,amount,expense_date) VALUES(?,?,?,?,?,?)').run(user.id, farmId, category, description, amount, expenseDate);
    return sendJson(res, 201, { expense: db.prepare('SELECT * FROM expenses WHERE id=?').get(Number(result.lastInsertRowid)) });
  }
  const expenseRoute = p.match(/^\/api\/expenses\/(\d+)$/);
  if (expenseRoute && method === 'DELETE') {
    const result = db.prepare('DELETE FROM expenses WHERE id=? AND user_id=?').run(Number(expenseRoute[1]), user.id);
    return sendJson(res, result.changes ? 200 : 404, result.changes ? { ok: true } : { error: 'Expense record not found.' });
  }

  if (p === '/api/sales' && method === 'GET') {
    return sendJson(res, 200, { sales: db.prepare('SELECT s.*, f.farm_name FROM sales s LEFT JOIN farms f ON f.id=s.farm_id WHERE s.user_id=? ORDER BY s.sale_date DESC, s.id DESC').all(user.id) });
  }
  if (p === '/api/sales' && method === 'POST') {
    const b = await readBody(req, 12000);
    const crop = clean(b.crop, 100);
    const quantity = numberOrNull(b.quantity);
    const unit = clean(b.unit, 30) || 'quintal';
    const price = numberOrNull(b.price_per_unit);
    const saleDate = clean(b.sale_date, 20);
    const buyerName = clean(b.buyer_name, 120);
    const notes = clean(b.notes, 500);
    const farmId = numberOrNull(b.farm_id);
    if (!crop || quantity === null || quantity <= 0 || price === null || price <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(saleDate)) return sendJson(res, 400, { error: 'Enter a crop, positive quantity, positive price and sale date.' });
    if (farmId !== null && !db.prepare('SELECT id FROM farms WHERE id=? AND user_id=?').get(farmId, user.id)) return sendJson(res, 400, { error: 'Selected farm was not found.' });
    const result = db.prepare('INSERT INTO sales(user_id,farm_id,crop,quantity,unit,price_per_unit,sale_date,buyer_name,notes) VALUES(?,?,?,?,?,?,?,?,?)').run(user.id, farmId, crop, quantity, unit, price, saleDate, buyerName, notes);
    return sendJson(res, 201, { sale: db.prepare('SELECT * FROM sales WHERE id=?').get(Number(result.lastInsertRowid)) });
  }
  const saleRoute = p.match(/^\/api\/sales\/(\d+)$/);
  if (saleRoute && method === 'DELETE') {
    const result = db.prepare('DELETE FROM sales WHERE id=? AND user_id=?').run(Number(saleRoute[1]), user.id);
    return sendJson(res, result.changes ? 200 : 404, result.changes ? { ok: true } : { error: 'Sale record not found.' });
  }

  if (p === '/api/listings' && method === 'GET') {
    const crop = clean(url.searchParams.get('crop'), 80);
    const district = clean(url.searchParams.get('district'), 80);
    const state = clean(url.searchParams.get('state'), 80);
    let sql = `SELECT l.id,l.crop,l.variety,l.quantity,l.unit,l.price_per_unit,l.location,l.district,l.state,l.available_date,l.notes,l.status,l.created_at,u.name AS seller_name,u.phone AS seller_phone
      FROM listings l JOIN users u ON u.id=l.seller_id WHERE l.status='available'`;
    const args = [];
    if (crop) { sql += ' AND l.crop LIKE ?'; args.push(`%${crop}%`); }
    if (district) { sql += ' AND l.district LIKE ?'; args.push(`%${district}%`); }
    if (state) { sql += ' AND l.state LIKE ?'; args.push(`%${state}%`); }
    sql += ' ORDER BY l.created_at DESC LIMIT 100';
    return sendJson(res, 200, { listings: db.prepare(sql).all(...args) });
  }
  if (p === '/api/listings' && method === 'POST') {
    if (user.role !== 'farmer') return sendJson(res, 403, { error: 'Only farmer accounts can publish crop listings.' });
    const b = await readBody(req, 20000);
    const crop = clean(b.crop, 100), variety = clean(b.variety, 100);
    const quantity = numberOrNull(b.quantity), unit = clean(b.unit, 30) || 'quintal';
    const price = numberOrNull(b.price_per_unit);
    const location = clean(b.location, 100), district = clean(b.district, 100), state = clean(b.state, 100);
    const availableDate = clean(b.available_date, 20), notes = clean(b.notes, 1000);
    if (!crop || quantity === null || quantity <= 0 || price === null || price <= 0 || !location || !district || !state) return sendJson(res, 400, { error: 'Crop, quantity, price and pickup location are required.' });
    const result = db.prepare(`INSERT INTO listings(seller_id,crop,variety,quantity,unit,price_per_unit,location,district,state,available_date,notes)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(user.id, crop, variety, quantity, unit, price, location, district, state, availableDate || null, notes);
    return sendJson(res, 201, { listing: db.prepare(`SELECT l.*,u.name AS seller_name FROM listings l JOIN users u ON u.id=l.seller_id WHERE l.id=?`).get(Number(result.lastInsertRowid)) });
  }
  const listingRoute = p.match(/^\/api\/listings\/(\d+)$/);
  if (listingRoute && method === 'DELETE') {
    const result = db.prepare('DELETE FROM listings WHERE id=? AND seller_id=?').run(Number(listingRoute[1]), user.id);
    return sendJson(res, result.changes ? 200 : 404, result.changes ? { ok: true } : { error: 'Listing not found or not owned by you.' });
  }
  const enquiryRoute = p.match(/^\/api\/listings\/(\d+)\/enquiries$/);
  if (enquiryRoute && method === 'POST') {
    if (user.role !== 'buyer') return sendJson(res, 403, { error: 'Sign in with a buyer account to send an enquiry.' });
    const listingId = Number(enquiryRoute[1]);
    const listing = db.prepare("SELECT id,seller_id FROM listings WHERE id=? AND status='available'").get(listingId);
    if (!listing) return sendJson(res, 404, { error: 'This listing is no longer available.' });
    if (listing.seller_id === user.id) return sendJson(res, 400, { error: 'You cannot enquire about your own listing.' });
    const b = await readBody(req, 12000);
    const message = clean(b.message, 1000), phone = clean(b.contact_phone, 30);
    if (message.length < 5) return sendJson(res, 400, { error: 'Please enter a message with at least 5 characters.' });
    try {
      const result = db.prepare('INSERT INTO enquiries(listing_id,buyer_id,message,contact_phone) VALUES(?,?,?,?)').run(listingId, user.id, message, phone);
      return sendJson(res, 201, { enquiryId: Number(result.lastInsertRowid), ok: true });
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) return sendJson(res, 409, { error: 'You already sent this enquiry.' });
      throw error;
    }
  }
  if (p === '/api/my-enquiries' && method === 'GET') {
    const enquiries = db.prepare(`SELECT e.id,e.message,e.contact_phone,e.created_at,l.crop,l.quantity,l.unit,l.price_per_unit,u.name AS buyer_name,u.email AS buyer_email
      FROM enquiries e JOIN listings l ON l.id=e.listing_id JOIN users u ON u.id=e.buyer_id WHERE l.seller_id=? ORDER BY e.created_at DESC`).all(user.id);
    return sendJson(res, 200, { enquiries });
  }
  if (p === '/api/my-listings' && method === 'GET') {
    return sendJson(res, 200, { listings: db.prepare("SELECT * FROM listings WHERE seller_id=? ORDER BY created_at DESC").all(user.id) });
  }

  return sendJson(res, 404, { error: 'API route not found.' });
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json'
};

function serveStatic(req, res, pathname) {
  let relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  const file = path.resolve(PUBLIC_DIR, relative);
  if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403); return res.end('Forbidden');
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Not found');
  }
  const ext = path.extname(file).toLowerCase();
  const headers = {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'geolocation=(self), microphone=(self)'
  };
  if (ext === '.html') headers['Cache-Control'] = 'no-store';
  else headers['Cache-Control'] = 'public, max-age=3600';
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, url.pathname);
    return sendJson(res, 405, { error: 'Method not allowed.' });
  } catch (error) {
    console.error(error);
    if (!res.headersSent) sendJson(res, error.status || 500, { error: error.status ? error.message : 'Unexpected server error. Check the terminal for details.' });
    else res.end();
  }
});

server.listen(PORT, HOST, () => {
  console.log('\n  AGRO FRIEND is running');
  console.log(`  Local URL: http://localhost:${PORT}`);
  console.log(`  Database:  ${path.join(DATA_DIR, 'agrofriend.sqlite')}`);
  console.log(`  Weather:   Open-Meteo (public forecast API)`);
  console.log(`  Mandi API: ${DATA_GOV_API_KEY ? 'API key set; resource access still verified at request time' : 'not configured'}`);
  console.log(`  Gemini AI: ${GEMINI_API_KEY ? `configured (${GEMINI_MODEL})` : 'not configured'}`);
  console.log('\n  Press Ctrl+C to stop.\n');
});

process.on('SIGINT', () => { try { db.close(); } finally { process.exit(0); } });
process.on('SIGTERM', () => { try { db.close(); } finally { process.exit(0); } });
