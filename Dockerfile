# =============================================================================
#  CWK Smart Exam — ภาพคอนเทนเนอร์สำหรับใช้งานจริง
#  สร้าง : docker build -t cwk-smart-exam .
#  รัน   : docker run -p 3000:3000 -v cwk-data:/app/data -v cwk-uploads:/app/uploads cwk-smart-exam
# =============================================================================
FROM node:22-slim AS deps

WORKDIR /app
# better-sqlite3 ต้องใช้เครื่องมือคอมไพล์ หากไม่มีไฟล์สำเร็จรูปของสถาปัตยกรรมนั้น
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json* ./
RUN npm ci --omit=dev --no-audit --no-fund

# -----------------------------------------------------------------------------
FROM node:22-slim AS runtime

ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DATA_DIR=/app/data \
    UPLOAD_DIR=/app/uploads \
    TZ=Asia/Bangkok

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends tini ca-certificates \
    && rm -rf /var/lib/apt/lists/*

COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY public ./public
COPY scripts ./scripts
COPY tests ./tests

# สร้างไอคอนของแอปตอนสร้างภาพ เพื่อไม่ต้องเก็บไฟล์ภาพไว้ในคลังโค้ด
RUN node scripts/generate-icons.js

RUN mkdir -p /app/data /app/uploads \
    && chown -R node:node /app/data /app/uploads

USER node
VOLUME ["/app/data", "/app/uploads"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server/index.js"]
