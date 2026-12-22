#!/usr/bin/env bash
# =============================================================================
#  CWK Smart Exam — นำหน้าเว็บ (PWA) ขึ้น Firebase Hosting
# -----------------------------------------------------------------------------
#    ./deploy/deploy-firebase.sh --project=my-school-project
#    ./deploy/deploy-firebase.sh --project=my-school-project --region=asia-southeast1
#
#  สิ่งที่สคริปต์นี้ทำ
#    1. ตรวจว่ามีบริการเบื้องหลังอยู่บน Cloud Run แล้วหรือยัง
#    2. ตั้งค่าให้ Firebase Hosting ส่งต่อคำขอ API ไปยัง Cloud Run
#    3. นำไฟล์หน้าเว็บทั้งหมดขึ้น Firebase Hosting (ได้ CDN + HTTPS + โดเมนของตัวเอง)
#
#  ต้องมี : firebase CLI (npm i -g firebase-tools) และ gcloud CLI
#  หมายเหตุ : Firebase Hosting ให้บริการเฉพาะไฟล์หน้าเว็บ
#             ส่วนเซิร์ฟเวอร์ต้องอยู่บน Cloud Run เสมอ (ดู deploy-gcp.sh)
# =============================================================================
set -euo pipefail

GREEN='\033[32m'; YELLOW='\033[33m'; RED='\033[31m'; BLUE='\033[36m'; BOLD='\033[1m'; NC='\033[0m'
cd "$(dirname "$0")/.."

PROJECT=""
REGION="asia-southeast1"
SERVICE="cwk-smart-exam"

for arg in "$@"; do
  case "$arg" in
    --project=*) PROJECT="${arg#*=}" ;;
    --region=*)  REGION="${arg#*=}" ;;
    --service=*) SERVICE="${arg#*=}" ;;
    *) echo -e "${RED}ไม่รู้จักตัวเลือก: $arg${NC}"; exit 1 ;;
  esac
done

echo -e "${BOLD}"
echo "╔══════════════════════════════════════════════════════════╗"
echo "║    CWK Smart Exam — นำหน้าเว็บขึ้น Firebase Hosting       ║"
echo "╚══════════════════════════════════════════════════════════╝"
echo -e "${NC}"

# --------------------------- ตรวจความพร้อม ---------------------------
if ! command -v firebase >/dev/null 2>&1; then
  echo -e "${RED}✗ ไม่พบคำสั่ง firebase${NC}"
  echo "  ติดตั้งด้วย: npm install -g firebase-tools"
  echo "  แล้วเข้าสู่ระบบ: firebase login"
  exit 1
fi

if [ -z "$PROJECT" ]; then
  PROJECT="$(gcloud config get-value project 2>/dev/null || true)"
fi
if [ -z "$PROJECT" ] || [ "$PROJECT" = "(unset)" ]; then
  echo -e "${RED}✗ กรุณาระบุรหัสโครงการ: --project=<รหัสโครงการ>${NC}"
  exit 1
fi

echo -e "  โครงการ   : ${BOLD}${PROJECT}${NC}"
echo -e "  บริการ    : ${BOLD}${SERVICE}${NC} (${REGION})"
echo ""

# --------------------------- 1. ตรวจบริการเบื้องหลัง ---------------------------
echo -e "${BLUE}[1/4]${NC} ตรวจบริการเบื้องหลังบน Cloud Run..."
if command -v gcloud >/dev/null 2>&1 && \
   gcloud run services describe "$SERVICE" --region "$REGION" --project "$PROJECT" >/dev/null 2>&1; then
  RUN_URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --project "$PROJECT" --format='value(status.url)')"
  echo -e "${GREEN}✓${NC} พบบริการแล้ว: ${RUN_URL}"
else
  echo -e "${RED}✗ ยังไม่มีบริการ \"${SERVICE}\" บน Cloud Run${NC}"
  echo ""
  echo -e "  ${BOLD}Firebase Hosting ให้บริการเฉพาะไฟล์หน้าเว็บเท่านั้น${NC}"
  echo "  ระบบนี้ต้องมีเซิร์ฟเวอร์สำหรับตรวจข้อสอบ จับเวลา และป้องกันการทุจริต"
  echo "  กรุณาติดตั้งเซิร์ฟเวอร์ก่อนด้วยคำสั่ง:"
  echo ""
  echo -e "    ${BLUE}./deploy/deploy-gcp.sh --project=${PROJECT}${NC}"
  echo ""
  exit 1
fi

# --------------------------- 2. ปรับค่าเชื่อมต่อ ---------------------------
echo -e "\n${BLUE}[2/4]${NC} ตั้งค่าการส่งต่อคำขอไปยัง Cloud Run..."
node -e "
const fs = require('fs');
const config = JSON.parse(fs.readFileSync('firebase.json', 'utf8'));
let changed = 0;
for (const rule of config.hosting.rewrites) {
  if (rule.run) {
    if (rule.run.serviceId !== '$SERVICE' || rule.run.region !== '$REGION') changed++;
    rule.run.serviceId = '$SERVICE';
    rule.run.region = '$REGION';
  }
}
fs.writeFileSync('firebase.json', JSON.stringify(config, null, 2) + '\n');
console.log(changed ? '      ปรับค่าใน firebase.json แล้ว' : '      ค่าใน firebase.json ตรงอยู่แล้ว');
"
cat > .firebaserc <<JSON
{
  "projects": {
    "default": "${PROJECT}"
  }
}
JSON
echo -e "${GREEN}✓${NC} ตั้งค่าเรียบร้อย"

# --------------------------- 3. สร้างไอคอน ---------------------------
echo -e "\n${BLUE}[3/4]${NC} สร้างไอคอนของแอป..."
node scripts/generate-icons.js >/dev/null 2>&1 && echo -e "${GREEN}✓${NC} สร้างไอคอนครบแล้ว" \
  || echo -e "${YELLOW}!${NC} สร้างไอคอนไม่สำเร็จ (ใช้ไฟล์เดิมที่มีอยู่)"

# --------------------------- 4. นำขึ้น Firebase ---------------------------
echo -e "\n${BLUE}[4/4]${NC} นำหน้าเว็บขึ้น Firebase Hosting..."
firebase deploy --only hosting --project "$PROJECT"

HOST_URL="https://${PROJECT}.web.app"

echo -e "\n${GREEN}${BOLD}✓ นำขึ้น Firebase Hosting เรียบร้อย${NC}\n"
echo -e "  ที่อยู่เว็บ      : ${BLUE}${HOST_URL}${NC}"
echo -e "  เซิร์ฟเวอร์     : ${RUN_URL}"
echo ""
echo -e "  ${BOLD}สิ่งที่ได้เพิ่มจากการใช้ Firebase Hosting${NC}"
echo -e "    • เครือข่ายกระจายไฟล์ (CDN) ทำให้เปิดหน้าเว็บเร็วขึ้น"
echo -e "    • ใช้โดเมนของโรงเรียนได้ฟรี พร้อมใบรับรอง HTTPS อัตโนมัติ"
echo -e "      ตั้งค่าที่ Firebase Console → Hosting → Add custom domain"
echo ""
echo -e "  ${YELLOW}${BOLD}ข้อจำกัดที่ต้องทราบ${NC}"
echo -e "    Firebase Hosting ไม่รองรับ WebSocket"
echo -e "    กระดานคุมสอบจะใช้วิธีถามเซิร์ฟเวอร์เป็นระยะแทน (ทำงานได้ปกติ แต่ช้ากว่าเล็กน้อย)"
echo -e "    หากต้องการความเร็วสูงสุดขณะคุมสอบ ให้ใช้ที่อยู่ของ Cloud Run โดยตรง"
