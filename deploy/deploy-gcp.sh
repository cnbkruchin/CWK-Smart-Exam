#!/usr/bin/env bash
# =============================================================================
#  CWK Smart Exam — ติดตั้งขึ้น Google Cloud ด้วยคำสั่งเดียว
# -----------------------------------------------------------------------------
#    ./deploy/deploy-gcp.sh --project=my-project
#    ./deploy/deploy-gcp.sh --project=my-project --region=asia-southeast1 --school="โรงเรียนของเรา"
#
#  สิ่งที่สคริปต์นี้ทำให้อัตโนมัติ
#    1. เปิดใช้งานบริการที่จำเป็น (Cloud Run, Firestore, Cloud Storage, Artifact Registry)
#    2. สร้างฐานข้อมูล Firestore และ bucket สำหรับเก็บไฟล์ภาพ
#    3. สร้างบัญชีบริการพร้อมให้สิทธิ์ที่จำเป็น
#    4. เก็บกุญแจเข้ารหัสเซสชันไว้ใน Secret Manager
#    5. สร้างภาพคอนเทนเนอร์และติดตั้งขึ้น Cloud Run
#
#  ต้องมี : gcloud CLI และเข้าสู่ระบบแล้ว (gcloud auth login)
# =============================================================================
set -euo pipefail

GREEN='\033[32m'; YELLOW='\033[33m'; RED='\033[31m'; BLUE='\033[36m'; BOLD='\033[1m'; NC='\033[0m'
cd "$(dirname "$0")/.."

PROJECT=""
REGION="asia-southeast1"
SERVICE="cwk-smart-exam"
SCHOOL="โรงเรียนของเรา"
BUCKET=""

for arg in "$@"; do
  case "$arg" in
    --project=*) PROJECT="${arg#*=}" ;;
    --region=*)  REGION="${arg#*=}" ;;
    --service=*) SERVICE="${arg#*=}" ;;
    --school=*)  SCHOOL="${arg#*=}" ;;
    --bucket=*)  BUCKET="${arg#*=}" ;;
    *) echo -e "${RED}ไม่รู้จักตัวเลือก: $arg${NC}"; exit 1 ;;
  esac
done

echo -e "${BOLD}"
echo "╔══════════════════════════════════════════════════════════╗"
echo "║      CWK Smart Exam — ติดตั้งขึ้น Google Cloud Run        ║"
echo "╚══════════════════════════════════════════════════════════╝"
echo -e "${NC}"

# --------------------------- ตรวจความพร้อม ---------------------------
if ! command -v gcloud >/dev/null 2>&1; then
  echo -e "${RED}✗ ไม่พบคำสั่ง gcloud${NC}"
  echo "  ติดตั้งได้ที่ https://cloud.google.com/sdk/docs/install"
  exit 1
fi

if [ -z "$PROJECT" ]; then
  PROJECT="$(gcloud config get-value project 2>/dev/null || true)"
fi
if [ -z "$PROJECT" ] || [ "$PROJECT" = "(unset)" ]; then
  echo -e "${RED}✗ กรุณาระบุรหัสโครงการ: ./deploy/deploy-gcp.sh --project=<รหัสโครงการ>${NC}"
  exit 1
fi

[ -z "$BUCKET" ] && BUCKET="${PROJECT}-cwk-exam-files"
SA_NAME="cwk-smart-exam"
SA_EMAIL="${SA_NAME}@${PROJECT}.iam.gserviceaccount.com"

echo -e "  โครงการ      : ${BOLD}${PROJECT}${NC}"
echo -e "  ภูมิภาค      : ${BOLD}${REGION}${NC}"
echo -e "  ชื่อบริการ    : ${BOLD}${SERVICE}${NC}"
echo -e "  ที่เก็บไฟล์   : ${BOLD}gs://${BUCKET}${NC}"
echo ""

gcloud config set project "$PROJECT" >/dev/null 2>&1

# --------------------------- 1. เปิดใช้งานบริการ ---------------------------
echo -e "${BLUE}[1/6]${NC} เปิดใช้งานบริการที่จำเป็น..."
gcloud services enable \
  run.googleapis.com \
  firestore.googleapis.com \
  storage.googleapis.com \
  cloudbuild.googleapis.com \
  artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  --quiet
echo -e "${GREEN}✓${NC} เปิดใช้งานบริการเรียบร้อย"

# --------------------------- 2. Firestore ---------------------------
echo -e "\n${BLUE}[2/6]${NC} เตรียมฐานข้อมูล Firestore..."
if gcloud firestore databases describe --database="(default)" >/dev/null 2>&1; then
  echo -e "${GREEN}✓${NC} มีฐานข้อมูล Firestore อยู่แล้ว"
else
  gcloud firestore databases create --location="$REGION" --type=firestore-native --quiet
  echo -e "${GREEN}✓${NC} สร้างฐานข้อมูล Firestore แล้ว"
fi

# --------------------------- 3. ที่เก็บไฟล์ ---------------------------
echo -e "\n${BLUE}[3/6]${NC} เตรียมที่เก็บไฟล์ภาพ..."
if gcloud storage buckets describe "gs://${BUCKET}" >/dev/null 2>&1; then
  echo -e "${GREEN}✓${NC} มี bucket อยู่แล้ว"
else
  # ปิดการเข้าถึงสาธารณะ เพราะไฟล์ภาพจากกล้องเป็นข้อมูลอ่อนไหว
  gcloud storage buckets create "gs://${BUCKET}" \
    --location="$REGION" --uniform-bucket-level-access --quiet
  echo -e "${GREEN}✓${NC} สร้าง bucket แล้ว (ไม่เปิดให้เข้าถึงสาธารณะ)"
fi

# --------------------------- 4. บัญชีบริการ ---------------------------
echo -e "\n${BLUE}[4/6]${NC} เตรียมบัญชีบริการและสิทธิ์..."
if ! gcloud iam service-accounts describe "$SA_EMAIL" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$SA_NAME" \
    --display-name="CWK Smart Exam" --quiet
fi
for role in roles/datastore.user roles/storage.objectAdmin; do
  gcloud projects add-iam-policy-binding "$PROJECT" \
    --member="serviceAccount:${SA_EMAIL}" --role="$role" \
    --condition=None --quiet >/dev/null
done
echo -e "${GREEN}✓${NC} บัญชีบริการพร้อมใช้งาน: ${SA_EMAIL}"

# --------------------------- 5. กุญแจเข้ารหัส ---------------------------
echo -e "\n${BLUE}[5/6]${NC} เตรียมกุญแจเข้ารหัสเซสชัน..."
if gcloud secrets describe cwk-jwt-secret >/dev/null 2>&1; then
  echo -e "${GREEN}✓${NC} มีกุญแจอยู่แล้วใน Secret Manager"
else
  node -e "console.log(require('crypto').randomBytes(48).toString('hex'))" \
    | gcloud secrets create cwk-jwt-secret --data-file=- --quiet
  echo -e "${GREEN}✓${NC} สร้างกุญแจใหม่และเก็บไว้ใน Secret Manager"
fi
gcloud secrets add-iam-policy-binding cwk-jwt-secret \
  --member="serviceAccount:${SA_EMAIL}" \
  --role=roles/secretmanager.secretAccessor --quiet >/dev/null

# --------------------------- 6. ติดตั้งขึ้น Cloud Run ---------------------------
echo -e "\n${BLUE}[6/6]${NC} สร้างภาพคอนเทนเนอร์และติดตั้ง (ใช้เวลาประมาณ 3-5 นาที)..."

# ใช้เครื่องเดียวเท่านั้น เพราะฐานข้อมูลในเครื่องเป็นไฟล์เดียว
# ความถาวรของข้อมูลมาจากการสำรองขึ้น Firestore และดึงกลับตอนเปิดเครื่อง
gcloud run deploy "$SERVICE" \
  --source . \
  --region "$REGION" \
  --service-account "$SA_EMAIL" \
  --allow-unauthenticated \
  --min-instances=1 \
  --max-instances=1 \
  --cpu=1 --memory=1Gi \
  --cpu-boost \
  --timeout=3600 \
  --set-env-vars="NODE_ENV=production,TZ=Asia/Bangkok,SCHOOL_NAME=${SCHOOL},STORAGE_DRIVER=gcs,GCS_BUCKET=${BUCKET},CLOUD_SYNC=on,CLOUD_RESTORE_ON_BOOT=if-empty,GOOGLE_CLOUD_PROJECT=${PROJECT}" \
  --set-secrets="JWT_SECRET=cwk-jwt-secret:latest" \
  --quiet

URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --format='value(status.url)')"

echo -e "\n${GREEN}${BOLD}✓ ติดตั้งขึ้น Google Cloud เรียบร้อย${NC}\n"
echo -e "  ที่อยู่เว็บ    : ${BLUE}${URL}${NC}"
echo -e "  ฐานข้อมูล     : Firestore (โครงการ ${PROJECT})"
echo -e "  ไฟล์ภาพ      : gs://${BUCKET}"
echo ""
echo -e "  ${BOLD}เข้าสู่ระบบครั้งแรก${NC}"
echo -e "    ชื่อผู้ใช้ : admin"
echo -e "    รหัสผ่าน  : Admin@1234  ${YELLOW}(ต้องเปลี่ยนทันทีเมื่อเข้าสู่ระบบ)${NC}"
echo ""
echo -e "  ${YELLOW}${BOLD}ข้อควรทราบ${NC}"
echo -e "    • ตั้งค่าไว้ที่เครื่องเดียว (max-instances=1) เพราะใช้ฐานข้อมูลไฟล์เดียว"
echo -e "      ข้อมูลถาวรอยู่ที่ Firestore และถูกดึงกลับอัตโนมัติเมื่อสร้างเครื่องใหม่"
echo -e "    • Cloud Run ให้บริการผ่าน HTTPS อยู่แล้ว จึงใช้โหมดเต็มหน้าจอและกล้องได้"
echo -e "    • จำกัดผู้เข้าถึงเพิ่มเติมได้ที่ Cloud Run → Networking หากต้องการ"
