# เว็บแอป "ตั้งราคา · น่าทำไหม" (`https://swumkt.org/pricing`)

เครื่องมือตั้งราคาขายออนไลน์และเช็กกำไร-ขาดทุนจริงต่อชิ้น สำหรับแม่ค้าออนไลน์ ร้านอาหารเดลิเวอรี และผู้ประกอบการ — คำนวณในเครื่องผู้ใช้ 100% (Client-side) พร้อมระบบอัปเดตเรต เพิ่ม/ลบแพลตฟอร์ม และปรับสูตรสดโดยไม่ต้อง Deploy โค้ดใหม่

---

## 1. เส้นทางหลัก & ไฟล์สำคัญ

- **URL หน้าเว็บ:** `https://swumkt.org/pricing` (มี Redirect จาก `/natummai/pricing` และลิงก์ไป-กลับกับ `/natummai`)
- **เครื่องมือคำนวณ (Pure Client Engine):**
  - `frontend/src/pages/pricing/pricingDefaults.js` — ข้อมูลออฟไลน์สำรอง (`DEFAULT_PRICING_CONFIG`)
  - `frontend/src/pages/pricing/pricingEngine.js` — สูตรคำนวณล้วน (`calculateTargetPrice`, `checkSellingPrice`, `calculateDeliveryMenu`, `calculateRetailEntry`, `roundDisplayPrice`, `runBuiltInSanityTests`)
  - `frontend/src/pages/pricing/pricingEngine.test.mjs` — ชุดทดสอบทั้ง 18 ข้อ + ไป-กลับทุกช่องทางและ 15 หมวด
- **หน้าจอ & แชร์ผล:**
  - `frontend/src/pages/pricing/PricingAppPage.jsx`
  - `frontend/src/pages/pricing/PricingAdminPanel.jsx`
  - `frontend/src/pages/pricing/pricingShare.js` — แชร์ผลผ่าน URL Fragment (`#s=...`) และดาวน์โหลดรูป PNG
  - `frontend/src/pages/pricing/pricing.css` — ธีม `#0F172A` ฟอนต์ Prompt รองรับมือถือ 375px+
- **Backend & ฐานข้อมูล (Zero-Redeploy Live Management):**
  - `backend/data/pricing_seed.json` — ชุดเรตตั้งต้น v`2026-12-17.1`
  - `backend/routes/pricing_tool.py` — API `/api/pricing/config`, `/api/pricing/rates.json`, `/api/pricing/versions`, `/api/pricing/reports` และ `/api/pricing/admin/*`
  - `backend/scripts/pricing_rate_checker.py` — สคริปต์เช็กเรตรายวันอย่างสุภาพ (ไม่ล็อกอิน ไม่แก้ CAPTCHA ไม่ขึ้นเว็บเอง)
  - `backend/tests/test_pricing_tool.py` — ชุดทดสอบ Backend

---

## 2. การรันชุดทดสอบ (ก่อนแก้หรือหลังแก้สูตร)

```bash
# 1) ทดสอบสูตรคำนวณ 18 ข้อ + Round-trip ทุกแพลตฟอร์ม & 15 หมวดสินค้า
node frontend/src/pages/pricing/pricingEngine.test.mjs

# 2) ตรวจ Syntax และทดสอบ API/Schema ฝั่ง Backend
python -m py_compile backend/routes/pricing_tool.py backend/scripts/pricing_rate_checker.py backend/tests/test_pricing_tool.py
pytest backend/tests/test_pricing_tool.py

# 3) Build Frontend เพื่อตรวจความพร้อม Deploy
npm --prefix frontend run build
```

---

## 3. วิธีอัปเดตเรต / เพิ่มแพลตฟอร์ม / ปรับสูตร / ย้อนรุ่น (ไม่ต้อง Deploy ใหม่)

### วิธี A: ผ่านหน้าเว็บหลังบ้าน (`/pricing` -> แท็บ `หลังบ้าน`)
1. ล็อกอินด้วยบัญชีแอดมิน (`user.role === "admin"`) แล้วเปิดแท็บ **หลังบ้าน** บน `/pricing`
2. **คิวรอตรวจ:** กด `เช็กเรตจากแหล่งข้อมูลตอนนี้` ระบบจะดึงแหล่งที่อ่านได้ เก็บ SHA-256 และเทียบ KhumMai CSV ให้ — รายการที่เปลี่ยนจะค้างอยู่ในคิวรอเจ้าของกด **อนุมัติขึ้นเว็บ** หรือ **ปฏิเสธ**
3. **เพิ่ม/ลบ/แก้แพลตฟอร์ม:** เปิดแท็บ `จัดการแพลตฟอร์ม & เรต` เลือกแพลตฟอร์มเดิมหรือกด `+ เพิ่มแพลตฟอร์มใหม่` แก้ค่าคอม 15 หมวด (`nonmall`/`mall`), ค่าบริการมีเพดาน/ต่อออร์เดอร์, หรือตั้งวันมีผลล่วงหน้า (`scheduled_rates`) แล้วกดบันทึกขึ้นเว็บทันที
4. **ปรับสูตร & เงื่อนไขพิเศษ:** เปิดแท็บ `ปรับสูตร & เงื่อนไขพิเศษ` เพื่อแก้ `vat_rate`, ค่าเริ่มต้น, โปรลดค่าธรรมเนียม ก.พาณิชย์, เงื่อนไขร้านเล็ก หรือข้อความกำกับ กด `ทดสอบสูตรทุกช่องทางก่อนบันทึก` แล้วกดบันทึก
5. **ย้อนรุ่น (Rollback):** เปิดแท็บ `เวอร์ชัน & แจ้งเรตไม่ตรง` กด `ย้อนมาใช้รุ่นนี้` ได้ทันทีจากประวัติใน `db.pricing_versions`

### วิธี B: ผ่านตัวเก็บเรตรายวัน (`pricing_rate_checker.py`)
```bash
# รันทดสอบแบบ Dry-run (ไม่ส่งเข้าคิว)
python backend/scripts/pricing_rate_checker.py --dry-run

# รันจริงพร้อมส่งข้อเสนอเข้าคิวรอตรวจบน swumkt.org (ต้องมี ~/.swumkt/credentials.json)
python backend/scripts/pricing_rate_checker.py --api https://swumkt.org

# รวมหน้าที่ต้องใช้เบราว์เซอร์จริง (Shopee MOC / Lazada) ด้วย Playwright
python backend/scripts/pricing_rate_checker.py --playwright --api https://swumkt.org
```

> **กติกาความเป็นส่วนตัว (Privacy by Design):** การคำนวณทุกหน้าเกิดขึ้น 100% ในเบราว์เซอร์ของผู้ใช้เท่านั้น ตัวเลขต้นทุน ราคาขาย และกำไรไม่ถูกส่งหรือจัดเก็บบนเซิร์ฟเวอร์ ลิงก์แชร์เก็บสถานะไว้หลังเครื่องหมาย `#` เท่านั้น
