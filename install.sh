#!/usr/bin/env bash
# =============================================================================
#  CWK Smart Exam — ติดตั้งระบบด้วยคำสั่งเดียว
# -----------------------------------------------------------------------------
#    ./install.sh                  ติดตั้งพร้อมข้อมูลตัวอย่าง แล้วเริ่มระบบ
#    ./install.sh --production     ติดตั้งสำหรับใช้งานจริง (ไม่มีข้อมูลตัวอย่าง)
#    ./install.sh --no-start       ติดตั้งอย่างเดียว ไม่เริ่มระบบ
#    ./install.sh --port=8080 --school="โรงเรียนของเรา"
# =============================================================================
set -euo pipefail

GREEN='\033[32m'; YELLOW='\033[33m'; RED='\033[31m'; BLUE='\033[36m'; BOLD='\033[1m'; NC='\033[0m'
cd "$(dirname "$0")"

START_AFTER=1
SETUP_ARGS=()
for arg in "$@"; do
  case "$arg" in
    --no-start) START_AFTER=0 ;;
    *) SETUP_ARGS+=("$arg") ;;
  esac
done

echo -e "${BOLD}"
echo "╔══════════════════════════════════════════════════════════╗"
echo "║            CWK Smart Exam — ติดตั้งระบบอัตโนมัติ            ║"
echo "╚══════════════════════════════════════════════════════════╝"
echo -e "${NC}"

# --------------------------- ตรวจสอบ Node.js ---------------------------
if ! command -v node >/dev/null 2>&1; then
  echo -e "${RED}✗ ไม่พบ Node.js บนเครื่องนี้${NC}"
  echo "  กรุณาติดตั้ง Node.js รุ่น 18 ขึ้นไปก่อน: https://nodejs.org"
  echo ""
  echo "  Ubuntu/Debian : curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - && sudo apt install -y nodejs"
  echo "  macOS         : brew install node"
  exit 1
fi

NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo -e "${RED}✗ ต้องใช้ Node.js รุ่น 18 ขึ้นไป (พบรุ่น $(node -v))${NC}"
  exit 1
fi
echo -e "${GREEN}✓${NC} พบ Node.js $(node -v)"

# --------------------------- ติดตั้งไลบรารี ---------------------------
echo -e "\n${BLUE}[1/2]${NC} ติดตั้งไลบรารีที่จำเป็น..."
if [ -f package-lock.json ]; then
  npm ci --no-audit --no-fund 2>&1 | tail -3 || npm install --no-audit --no-fund 2>&1 | tail -3
else
  npm install --no-audit --no-fund 2>&1 | tail -3
fi
echo -e "${GREEN}✓${NC} ติดตั้งไลบรารีเรียบร้อย"

# --------------------------- ตั้งค่าระบบ ---------------------------
echo -e "\n${BLUE}[2/2]${NC} ตั้งค่าระบบ..."
if [ ${#SETUP_ARGS[@]} -gt 0 ]; then
  node scripts/setup.js "${SETUP_ARGS[@]}"
else
  node scripts/setup.js
fi

# --------------------------- เริ่มระบบ ---------------------------
if [ "$START_AFTER" -eq 1 ]; then
  PORT_VALUE="$(grep -E '^PORT=' .env 2>/dev/null | cut -d= -f2 || echo 3000)"
  echo -e "\n${GREEN}${BOLD}กำลังเริ่มระบบ...${NC}"
  echo -e "เปิดเบราว์เซอร์ที่ ${BLUE}http://localhost:${PORT_VALUE}${NC}  (กด Ctrl+C เพื่อหยุด)\n"
  exec npm start
else
  echo -e "\n${YELLOW}เริ่มระบบด้วยคำสั่ง:${NC} npm start"
fi
