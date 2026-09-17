/** ห่อ async route handler ให้ส่ง error ไปยัง error handler กลาง */
export function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

/** ข้อผิดพลาดที่ต้องการควบคุมข้อความและสถานะเอง */
export class AppError extends Error {
  constructor(message, status = 400, code = null) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function notFound(req, res) {
  res.status(404).json({ error: 'ไม่พบเส้นทางที่ร้องขอ', path: req.originalUrl });
}

export function errorHandler(err, req, res, _next) {
  const status = err.status || err.statusCode || 500;

  if (status >= 500) {
    console.error('[error]', req.method, req.originalUrl, '-', err.message);
    if (process.env.NODE_ENV !== 'production') console.error(err.stack);
  }

  // แปลงข้อผิดพลาดจากฐานข้อมูลให้เป็นข้อความที่ผู้ใช้เข้าใจ
  let message = err.message || 'เกิดข้อผิดพลาดภายในระบบ';
  if (err.code === 'SQLITE_CONSTRAINT_UNIQUE') message = 'ข้อมูลนี้มีอยู่แล้วในระบบ (ค่าซ้ำ)';
  else if (err.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') message = 'ข้อมูลอ้างอิงไม่ถูกต้องหรือถูกใช้งานอยู่';
  else if (err.code === 'SQLITE_CONSTRAINT_CHECK') message = 'ค่าที่ส่งมาไม่อยู่ในรูปแบบที่ระบบกำหนด';
  else if (status >= 500) message = 'เกิดข้อผิดพลาดภายในระบบ กรุณาลองใหม่อีกครั้ง';

  res.status(status).json({ error: message, code: err.code || undefined });
}
