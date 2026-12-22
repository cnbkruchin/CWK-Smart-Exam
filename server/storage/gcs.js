/**
 * ที่เก็บไฟล์บน Google Cloud Storage (ใช้กับ Firebase Storage ได้เช่นกัน
 * เพราะ Firebase Storage คือ bucket ของ Cloud Storage)
 */
import { googleFetch, SCOPES, getProjectId } from '../cloud/googleAuth.js';

export const name = 'gcs';
export const label = 'Google Cloud Storage / Firebase Storage';

const API = 'https://storage.googleapis.com/storage/v1';
const UPLOAD_API = 'https://storage.googleapis.com/upload/storage/v1';

async function bucketName() {
  const bucket = process.env.GCS_BUCKET || process.env.FIREBASE_STORAGE_BUCKET;
  if (bucket) return bucket;
  // ค่าเริ่มต้นของ Firebase Storage คือ <project-id>.appspot.com
  const projectId = await getProjectId();
  if (projectId) return `${projectId}.appspot.com`;
  throw new Error('ไม่ได้ตั้งค่า GCS_BUCKET หรือ FIREBASE_STORAGE_BUCKET');
}

const encodeKey = (key) => encodeURIComponent(key);

export async function save(key, buffer, { contentType = 'application/octet-stream' } = {}) {
  const bucket = await bucketName();
  const url = `${UPLOAD_API}/b/${bucket}/o?uploadType=media&name=${encodeKey(key)}`;
  const data = await googleFetch(url, {
    scope: SCOPES.storage,
    method: 'POST',
    body: buffer,
    headers: { 'Content-Type': contentType },
  });
  return { key, remote_id: data.name || key, size: Number(data.size || buffer.length) };
}

export async function read(key) {
  const bucket = await bucketName();
  const url = `${API}/b/${bucket}/o/${encodeKey(key)}?alt=media`;
  const res = await googleFetch(url, { scope: SCOPES.storage, raw: true });
  if (!res.ok) {
    const error = new Error(`อ่านไฟล์จาก Cloud Storage ไม่สำเร็จ (${res.status})`);
    error.status = res.status;
    throw error;
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function remove(key) {
  const bucket = await bucketName();
  try {
    await googleFetch(`${API}/b/${bucket}/o/${encodeKey(key)}`, {
      scope: SCOPES.storage, method: 'DELETE',
    });
    return true;
  } catch (err) {
    if (err.status === 404) return false;
    throw err;
  }
}

export async function exists(key) {
  const bucket = await bucketName();
  try {
    await googleFetch(`${API}/b/${bucket}/o/${encodeKey(key)}`, { scope: SCOPES.storage });
    return true;
  } catch (err) {
    if (err.status === 404) return false;
    throw err;
  }
}

export async function check() {
  const bucket = await bucketName();
  await googleFetch(`${API}/b/${bucket}`, { scope: SCOPES.storage });
  return { ok: true, detail: `gs://${bucket}` };
}
