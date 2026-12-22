/**
 * ============================================================================
 *  การยืนยันตัวตนกับบริการของ Google (Firestore / Cloud Storage / Drive)
 * ----------------------------------------------------------------------------
 *  รองรับ 3 วิธี โดยเลือกให้อัตโนมัติตามลำดับ
 *   1. บัญชีบริการ (Service Account) จากไฟล์ JSON หรือค่าในตัวแปรแวดล้อม
 *   2. Application Default Credentials ของเครื่อง (ไฟล์ของ gcloud)
 *   3. Metadata server เมื่อรันบน Cloud Run / Compute Engine (ไม่ต้องใช้กุญแจ)
 *
 *  เขียนด้วย REST ล้วน จึงไม่ต้องติดตั้งไลบรารีขนาดใหญ่ของ Google
 * ============================================================================
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const METADATA_URL =
  'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';
const METADATA_PROJECT_URL =
  'http://metadata.google.internal/computeMetadata/v1/project/project-id';

export const SCOPES = {
  firestore: 'https://www.googleapis.com/auth/datastore',
  storage: 'https://www.googleapis.com/auth/devstorage.read_write',
  drive: 'https://www.googleapis.com/auth/drive.file',
};

/** แคชโทเคนแยกตามขอบเขตสิทธิ์ เพื่อไม่ต้องขอใหม่ทุกครั้ง */
const tokenCache = new Map();

let cachedCredentials;
let cachedOnMetadata = null;

/** อ่านกุญแจบัญชีบริการจากตัวแปรแวดล้อมหรือไฟล์ */
export function loadServiceAccount() {
  if (cachedCredentials !== undefined) return cachedCredentials;

  const inline = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (inline && inline.trim()) {
    try {
      // รองรับทั้ง JSON ตรง ๆ และ JSON ที่เข้ารหัสฐาน 64 (สะดวกเวลาใส่ใน Cloud Run)
      const raw = inline.trim().startsWith('{')
        ? inline
        : Buffer.from(inline, 'base64').toString('utf8');
      cachedCredentials = JSON.parse(raw);
      return cachedCredentials;
    } catch (err) {
      throw new Error(`อ่านค่า GOOGLE_SERVICE_ACCOUNT_JSON ไม่สำเร็จ: ${err.message}`);
    }
  }

  const candidates = [
    process.env.GOOGLE_APPLICATION_CREDENTIALS,
    path.join(os.homedir(), '.config', 'gcloud', 'application_default_credentials.json'),
  ].filter(Boolean);

  for (const file of candidates) {
    try {
      if (fs.existsSync(file)) {
        cachedCredentials = JSON.parse(fs.readFileSync(file, 'utf8'));
        return cachedCredentials;
      }
    } catch (err) {
      throw new Error(`อ่านไฟล์กุญแจ ${file} ไม่สำเร็จ: ${err.message}`);
    }
  }

  cachedCredentials = null;
  return null;
}

/** ตรวจว่ากำลังรันอยู่บน Google Cloud (Cloud Run / GCE) หรือไม่ */
async function onMetadataServer() {
  if (cachedOnMetadata !== null) return cachedOnMetadata;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 800);
    const res = await fetch(METADATA_PROJECT_URL, {
      headers: { 'Metadata-Flavor': 'Google' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    cachedOnMetadata = res.ok;
  } catch {
    cachedOnMetadata = false;
  }
  return cachedOnMetadata;
}

/** สร้างและเซ็น JWT สำหรับแลกเป็น access token */
function buildAssertion(credentials, scope) {
  const now = Math.floor(Date.now() / 1000);
  const encode = (obj) =>
    Buffer.from(JSON.stringify(obj)).toString('base64url');

  const header = encode({ alg: 'RS256', typ: 'JWT' });
  const claims = encode({
    iss: credentials.client_email,
    scope,
    aud: TOKEN_URL,
    exp: now + 3600,
    iat: now,
  });

  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  signer.end();
  const signature = signer.sign(credentials.private_key).toString('base64url');
  return `${header}.${claims}.${signature}`;
}

/**
 * ขอ access token สำหรับขอบเขตสิทธิ์ที่ต้องการ
 * @param {string|string[]} scopes
 */
export async function getAccessToken(scopes) {
  const scope = Array.isArray(scopes) ? scopes.join(' ') : scopes;
  const cached = tokenCache.get(scope);
  // เผื่อเวลา 60 วินาทีก่อนหมดอายุจริง
  if (cached && cached.expiresAt > Date.now() + 60000) return cached.token;

  const credentials = loadServiceAccount();
  let token;
  let expiresIn = 3600;

  if (credentials?.type === 'service_account' && credentials.private_key) {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: buildAssertion(credentials, scope),
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(
        `ขอ access token ไม่สำเร็จ (${res.status}): ${data.error_description || data.error || 'ไม่ทราบสาเหตุ'}`
      );
    }
    token = data.access_token;
    expiresIn = data.expires_in || 3600;
  } else if (credentials?.type === 'authorized_user' && credentials.refresh_token) {
    const res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        client_id: credentials.client_id,
        client_secret: credentials.client_secret,
        refresh_token: credentials.refresh_token,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`ต่ออายุโทเคนไม่สำเร็จ (${res.status}): ${data.error_description || data.error}`);
    }
    token = data.access_token;
    expiresIn = data.expires_in || 3600;
  } else if (await onMetadataServer()) {
    const url = `${METADATA_URL}?scopes=${encodeURIComponent(scope)}`;
    const res = await fetch(url, { headers: { 'Metadata-Flavor': 'Google' } });
    if (!res.ok) throw new Error(`ขอโทเคนจาก metadata server ไม่สำเร็จ (${res.status})`);
    const data = await res.json();
    token = data.access_token;
    expiresIn = data.expires_in || 3600;
  } else {
    throw new Error(
      'ไม่พบข้อมูลยืนยันตัวตนของ Google — กรุณาตั้งค่า GOOGLE_APPLICATION_CREDENTIALS ' +
      'หรือ GOOGLE_SERVICE_ACCOUNT_JSON (ดูคำสั่ง npm run setup:cloud)'
    );
  }

  tokenCache.set(scope, { token, expiresAt: Date.now() + expiresIn * 1000 });
  return token;
}

/** รหัสโครงการที่ใช้งานอยู่ */
export async function getProjectId() {
  if (process.env.GOOGLE_CLOUD_PROJECT) return process.env.GOOGLE_CLOUD_PROJECT;
  if (process.env.FIREBASE_PROJECT_ID) return process.env.FIREBASE_PROJECT_ID;

  const credentials = loadServiceAccount();
  if (credentials?.project_id) return credentials.project_id;

  if (await onMetadataServer()) {
    const res = await fetch(METADATA_PROJECT_URL, { headers: { 'Metadata-Flavor': 'Google' } });
    if (res.ok) return (await res.text()).trim();
  }
  return null;
}

/** ตรวจว่าตั้งค่าการเชื่อมต่อ Google Cloud ไว้พร้อมใช้งานหรือยัง */
export async function credentialsAvailable() {
  const credentials = loadServiceAccount();
  if (credentials) return true;
  return onMetadataServer();
}

/** เรียก REST API ของ Google พร้อมแนบโทเคนให้อัตโนมัติ */
export async function googleFetch(url, { scope, method = 'GET', body, headers = {}, raw = false } = {}) {
  const token = await getAccessToken(scope);
  const init = {
    method,
    headers: { Authorization: `Bearer ${token}`, ...headers },
  };
  if (body !== undefined) {
    if (Buffer.isBuffer(body) || typeof body === 'string') {
      init.body = body;
    } else {
      init.body = JSON.stringify(body);
      init.headers['Content-Type'] = init.headers['Content-Type'] || 'application/json';
    }
  }

  const res = await fetch(url, init);
  if (raw) return res;

  const text = await res.text();
  let data = null;
  if (text) {
    try { data = JSON.parse(text); } catch { data = text; }
  }
  if (!res.ok) {
    const message = data?.error?.message || data?.error_description || data?.error || text || 'ไม่ทราบสาเหตุ';
    const error = new Error(`เรียก Google API ไม่สำเร็จ (${res.status}): ${message}`);
    error.status = res.status;
    error.body = data;
    throw error;
  }
  return data;
}

/** ใช้ในชุดทดสอบเพื่อล้างแคช */
export function resetAuthCache() {
  tokenCache.clear();
  cachedCredentials = undefined;
  cachedOnMetadata = null;
}
