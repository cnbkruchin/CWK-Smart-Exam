/**
 * ที่เก็บไฟล์บน Google Drive — อัปโหลดเข้าโฟลเดอร์ที่โรงเรียนกำหนด
 * ต้องแชร์โฟลเดอร์ปลายทางให้อีเมลของบัญชีบริการ (service account) ก่อนใช้งาน
 */
import { googleFetch, SCOPES } from '../cloud/googleAuth.js';

export const name = 'drive';
export const label = 'Google Drive';

const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3/files';

function folderId() {
  const id = process.env.GOOGLE_DRIVE_FOLDER_ID;
  if (!id) throw new Error('ไม่ได้ตั้งค่า GOOGLE_DRIVE_FOLDER_ID (รหัสโฟลเดอร์ปลายทางใน Google Drive)');
  return id;
}

/** แปลงคีย์ที่มีเครื่องหมาย / ให้เป็นชื่อไฟล์เดียว เพราะเก็บแบบแบนในโฟลเดอร์เดียว */
const flatten = (key) => key.replace(/\//g, '__');

const driveParams = 'supportsAllDrives=true';

export async function save(key, buffer, { contentType = 'application/octet-stream' } = {}) {
  const metadata = { name: flatten(key), parents: [folderId()] };
  const boundary = `cwk${Date.now().toString(36)}`;

  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${contentType}\r\n\r\n`
    ),
    buffer,
    Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);

  const data = await googleFetch(
    `${UPLOAD_API}?uploadType=multipart&fields=id,size&${driveParams}`,
    {
      scope: SCOPES.drive,
      method: 'POST',
      body,
      headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    }
  );
  return { key, remote_id: data.id, size: Number(data.size || buffer.length) };
}

export async function read(key, remoteId) {
  const id = remoteId || (await findId(key));
  if (!id) {
    const error = new Error('ไม่พบไฟล์ใน Google Drive');
    error.status = 404;
    throw error;
  }
  const res = await googleFetch(`${API}/${id}?alt=media&${driveParams}`, {
    scope: SCOPES.drive, raw: true,
  });
  if (!res.ok) {
    const error = new Error(`อ่านไฟล์จาก Google Drive ไม่สำเร็จ (${res.status})`);
    error.status = res.status;
    throw error;
  }
  return Buffer.from(await res.arrayBuffer());
}

export async function remove(key, remoteId) {
  const id = remoteId || (await findId(key));
  if (!id) return false;
  try {
    await googleFetch(`${API}/${id}?${driveParams}`, { scope: SCOPES.drive, method: 'DELETE' });
    return true;
  } catch (err) {
    if (err.status === 404) return false;
    throw err;
  }
}

export async function exists(key, remoteId) {
  if (remoteId) {
    try {
      await googleFetch(`${API}/${remoteId}?fields=id&${driveParams}`, { scope: SCOPES.drive });
      return true;
    } catch (err) {
      if (err.status === 404) return false;
      throw err;
    }
  }
  return !!(await findId(key));
}

/** ค้นหารหัสไฟล์จากชื่อ (ใช้เมื่อไม่มีข้อมูลในตารางอ้างอิง) */
async function findId(key) {
  const query = `name='${flatten(key).replace(/'/g, "\\'")}' and '${folderId()}' in parents and trashed=false`;
  const params = new URLSearchParams({
    q: query, fields: 'files(id)', pageSize: '1',
    supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
  });
  const data = await googleFetch(`${API}?${params}`, { scope: SCOPES.drive });
  return data.files?.[0]?.id || null;
}

export async function check() {
  const id = folderId();
  const data = await googleFetch(`${API}/${id}?fields=id,name,mimeType&${driveParams}`, {
    scope: SCOPES.drive,
  });
  if (data.mimeType !== 'application/vnd.google-apps.folder') {
    throw new Error('GOOGLE_DRIVE_FOLDER_ID ที่ระบุไม่ใช่โฟลเดอร์');
  }
  return { ok: true, detail: `โฟลเดอร์ "${data.name}"` };
}
