/**
 * ============================================================================
 *  ไคลเอนต์ Cloud Firestore แบบ REST
 * ----------------------------------------------------------------------------
 *  ใช้เก็บสำเนาข้อมูลทั้งหมดของระบบไว้บน Firebase / Google Cloud
 *  เขียนด้วย REST ล้วน จึงไม่ต้องติดตั้ง firebase-admin ที่มีขนาดใหญ่มาก
 * ============================================================================
 */
import { googleFetch, getProjectId, SCOPES } from './googleAuth.js';

const MAX_BATCH_WRITES = 450;   // Firestore จำกัด 500 ต่อครั้ง เผื่อไว้เล็กน้อย

let baseUrlCache = null;

async function baseUrl() {
  if (baseUrlCache) return baseUrlCache;
  const projectId = await getProjectId();
  if (!projectId) {
    throw new Error(
      'ไม่พบรหัสโครงการ Google Cloud — กรุณาตั้งค่า FIREBASE_PROJECT_ID หรือ GOOGLE_CLOUD_PROJECT'
    );
  }
  const database = process.env.FIRESTORE_DATABASE_ID || '(default)';
  baseUrlCache = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/${encodeURIComponent(database)}/documents`;
  return baseUrlCache;
}

/* -------------------------------------------------------------------------- */
/* การแปลงค่าระหว่าง JavaScript กับรูปแบบของ Firestore                          */
/* -------------------------------------------------------------------------- */

/** แปลงค่า JavaScript เป็นรูปแบบค่าของ Firestore */
export function toFirestoreValue(value) {
  if (value === null || value === undefined) return { nullValue: null };
  if (typeof value === 'boolean') return { booleanValue: value };
  if (typeof value === 'number') {
    return Number.isInteger(value)
      ? { integerValue: String(value) }
      : { doubleValue: value };
  }
  if (typeof value === 'string') return { stringValue: value };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (Buffer.isBuffer(value)) return { bytesValue: value.toString('base64') };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map(toFirestoreValue) } };
  }
  if (typeof value === 'object') {
    return { mapValue: { fields: toFirestoreFields(value) } };
  }
  return { stringValue: String(value) };
}

export function toFirestoreFields(obj) {
  const fields = {};
  for (const [key, value] of Object.entries(obj)) {
    // Firestore ไม่อนุญาตชื่อฟิลด์ว่าง
    if (!key) continue;
    fields[key] = toFirestoreValue(value);
  }
  return fields;
}

/** แปลงค่าของ Firestore กลับเป็นค่า JavaScript */
export function fromFirestoreValue(value) {
  if (!value || typeof value !== 'object') return null;
  if ('nullValue' in value) return null;
  if ('booleanValue' in value) return value.booleanValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('stringValue' in value) return value.stringValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('bytesValue' in value) return Buffer.from(value.bytesValue, 'base64');
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(fromFirestoreValue);
  if ('mapValue' in value) return fromFirestoreFields(value.mapValue.fields || {});
  return null;
}

export function fromFirestoreFields(fields) {
  const obj = {};
  for (const [key, value] of Object.entries(fields || {})) {
    obj[key] = fromFirestoreValue(value);
  }
  return obj;
}

/* -------------------------------------------------------------------------- */
/* การอ่าน/เขียนเอกสาร                                                         */
/* -------------------------------------------------------------------------- */

/** เขียนเอกสารหนึ่งฉบับ (สร้างใหม่หรือเขียนทับ) */
export async function setDocument(collection, docId, data) {
  const url = `${await baseUrl()}/${collection}/${encodeURIComponent(String(docId))}`;
  return googleFetch(url, {
    scope: SCOPES.firestore,
    method: 'PATCH',
    body: { fields: toFirestoreFields(data) },
  });
}

/** อ่านเอกสารหนึ่งฉบับ (คืน null หากไม่พบ) */
export async function getDocument(collection, docId) {
  const url = `${await baseUrl()}/${collection}/${encodeURIComponent(String(docId))}`;
  try {
    const doc = await googleFetch(url, { scope: SCOPES.firestore });
    return fromFirestoreFields(doc.fields);
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

/** ลบเอกสารหนึ่งฉบับ */
export async function deleteDocument(collection, docId) {
  const url = `${await baseUrl()}/${collection}/${encodeURIComponent(String(docId))}`;
  try {
    await googleFetch(url, { scope: SCOPES.firestore, method: 'DELETE' });
    return true;
  } catch (err) {
    if (err.status === 404) return false;
    throw err;
  }
}

/**
 * เขียนหลายเอกสารพร้อมกัน (แบ่งชุดอัตโนมัติ)
 * @param {Array<{collection:string, id:string|number, data?:object, delete?:boolean}>} operations
 */
export async function commitBatch(operations) {
  if (!operations.length) return { written: 0, deleted: 0 };
  const root = (await baseUrl()).replace(/\/documents$/, '');
  const url = `${root}/documents:commit`;
  const prefix = `${(await baseUrl()).replace('https://firestore.googleapis.com/v1/', '')}`;

  let written = 0;
  let deleted = 0;

  for (let i = 0; i < operations.length; i += MAX_BATCH_WRITES) {
    const slice = operations.slice(i, i + MAX_BATCH_WRITES);
    const writes = slice.map((op) => {
      const name = `${prefix}/${op.collection}/${encodeURIComponent(String(op.id))}`;
      if (op.delete) {
        deleted++;
        return { delete: name };
      }
      written++;
      return { update: { name, fields: toFirestoreFields(op.data || {}) } };
    });
    await googleFetch(url, { scope: SCOPES.firestore, method: 'POST', body: { writes } });
  }
  return { written, deleted };
}

/** อ่านเอกสารทั้งคอลเล็กชัน (ไล่ทีละหน้า) */
export async function listDocuments(collection, { pageSize = 300, limit = Infinity } = {}) {
  const results = [];
  let pageToken;
  do {
    const params = new URLSearchParams({ pageSize: String(pageSize) });
    if (pageToken) params.set('pageToken', pageToken);
    const url = `${await baseUrl()}/${collection}?${params}`;
    const data = await googleFetch(url, { scope: SCOPES.firestore });
    for (const doc of data.documents || []) {
      results.push({
        id: decodeURIComponent(doc.name.split('/').pop()),
        ...fromFirestoreFields(doc.fields),
      });
      if (results.length >= limit) return results;
    }
    pageToken = data.nextPageToken;
  } while (pageToken);
  return results;
}

/** ค้นหาเอกสารด้วยเงื่อนไขอย่างง่าย */
export async function queryDocuments(collection, { where = [], orderBy, limit = 100 } = {}) {
  const root = (await baseUrl());
  const structuredQuery = {
    from: [{ collectionId: collection }],
    limit,
  };
  if (where.length) {
    structuredQuery.where = {
      compositeFilter: {
        op: 'AND',
        filters: where.map(([field, op, value]) => ({
          fieldFilter: {
            field: { fieldPath: field },
            op,
            value: toFirestoreValue(value),
          },
        })),
      },
    };
  }
  if (orderBy) {
    structuredQuery.orderBy = [{
      field: { fieldPath: orderBy.field },
      direction: orderBy.direction || 'ASCENDING',
    }];
  }

  const data = await googleFetch(`${root}:runQuery`, {
    scope: SCOPES.firestore,
    method: 'POST',
    body: { structuredQuery },
  });

  return (Array.isArray(data) ? data : [])
    .filter((row) => row.document)
    .map((row) => ({
      id: decodeURIComponent(row.document.name.split('/').pop()),
      ...fromFirestoreFields(row.document.fields),
    }));
}

/** ตรวจสอบว่าเชื่อมต่อ Firestore ได้จริง */
export async function ping() {
  const start = Date.now();
  await setDocument('_system', 'health', {
    checked_at: new Date().toISOString(),
    source: 'cwk-smart-exam',
  });
  return { ok: true, latency_ms: Date.now() - start };
}

export function resetFirestoreCache() {
  baseUrlCache = null;
}
