"""Career & Business Reality Check Portal ("น่าทำไหม" × SWU MKT) API + Seeder.

Public visitors can:
  - Read live portal configuration (hero copy, banner, modular services catalog)
  - Browse embedded episodes from YouTube @น่าทำไหม + curated articles & videos tagged `if-layoff`
  - Submit consultation / workshop waitlist / pivot-kit leads (`POST /api/layoff-portal/leads`)

Admins or `cms.settings.write` / `cms.read` API keys can:
  - Edit hero copy & services catalog live without redeploy (`PUT /api/layoff-portal/config`)
  - Review, filter, export CSV, update status, or remove leads (`GET/PATCH/DELETE /api/layoff-portal/leads`)
"""
from __future__ import annotations

import asyncio
import concurrent.futures
import copy
import csv
import io
import json
import re
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field

from lib.ttl_cache import invalidate_prefix

LAYOFF_SEED_FILE = Path(__file__).resolve().parent.parent / "data" / "layoff_portal_seed.json"

NA_THAM_MAI_CHANNEL: Dict[str, Any] = {
    "name": "น่าทำไหม",
    "handle": "@น่าทำไหม",
    "channel_id": "UCb_QIONK_9iJdwStYoIRrrQ",
    "url": "https://www.youtube.com/@น่าทำไหม",
    "subscribe_url": "https://www.youtube.com/@น่าทำไหม?sub_confirmation=1",
    "rss_url": "https://www.youtube.com/feeds/videos.xml?channel_id=UCb_QIONK_9iJdwStYoIRrrQ",
    "tagline": "แกะทีละอาชีพ ด้วยตัวเลขจริง — ซีรีส์ \"มีเท่านี้ ทำอะไรดี\"",
}

NA_THAM_MAI_EPISODES: List[Dict[str, Any]] = [
    {
        "video_id": "lJoJOoWKeDc",
        "title": "ล้างรถ คาร์แคร์ ตู้หยอดเหรียญ คืนทุนกี่ปี? ทุน ใบอนุญาต ภาษี ทำไมขาดทุน | น่าทำไหม",
        "short_title": "ล้างรถ คาร์แคร์ ตู้หยอดเหรียญ คืนทุนกี่ปี?",
        "category": "แฟรนไชส์และตู้หยอดเหรียญ",
        "duration_sec": 662,
        "duration_label": "11:02",
        "published_at": "2026-12-15",
        "summary": "แกะตัวเลขคาร์แคร์ ร้านล้างมือ ตู้หยอดเหรียญ 3 ตู้ 220,000 บาท ล้างวันละกี่คันถึงคืนทุน ค่าประกันตู้ ใบอนุญาต และภาษีที่มือใหม่มักลืมคิด",
        "related_path": "/learn/if-layoff-test-business-idea-low-budget",
        "related_label": "วิธีทดสอบตลาดก่อนลงเงินก้อน",
        "secondary_path": "/brand-monitor?industry=automotive&from=na-tham-mai&ep=lJoJOoWKeDc",
        "secondary_label": "ส่องแบรนด์กลุ่มยานยนต์ (Brand Monitor)",
        "brand_monitor_industry": "automotive",
        "brand_monitor_label": "ยานยนต์ & EV",
        "preset": {"capex": 220000, "unit_label": "คัน/วัน", "price_per_unit": 40, "var_cost_per_unit": 12, "fixed_monthly": 5500, "units_per_day": 20, "work_days_month": 30},
    },
    {
        "video_id": "nZjE0M17PXc",
        "title": "ไลฟ์ขายของ นายหน้า TikTok Shop ได้เท่าไหร่? ค่าคอม ภาษี โดนแบน AI ไลฟ์แทน | น่าทำไหม",
        "short_title": "ไลฟ์ขายของ นายหน้า TikTok Shop ได้เท่าไหร่?",
        "category": "ออนไลน์และไรเดอร์",
        "duration_sec": 668,
        "duration_label": "11:08",
        "published_at": "2026-12-15",
        "summary": "เจาะรายได้ครีเอเตอร์ติดตะกร้า TikTok Shop ค่าคอม ค่าธรรมเนียม ภาษี เสี่ยงโดนแบน และเทรนด์ AI ไลฟ์แทนคนจริง",
        "related_path": "/learn/marketing",
        "related_label": "คู่มือการตลาดฉบับสมบูรณ์",
        "secondary_path": "/brand-monitor?industry=ecommerce&from=na-tham-mai&ep=nZjE0M17PXc",
        "secondary_label": "ส่องตลาดอีคอมเมิร์ซ (Brand Monitor)",
        "brand_monitor_industry": "ecommerce",
        "brand_monitor_label": "มาร์เก็ตเพลส & อีคอมเมิร์ซ",
        "preset": {"capex": 25000, "unit_label": "ออเดอร์/วัน", "price_per_unit": 35, "var_cost_per_unit": 8, "fixed_monthly": 4000, "units_per_day": 25, "work_days_month": 26},
    },
    {
        "video_id": "l3hhijQEhio",
        "title": "ปลูกผักขาย รายได้เท่าไหร่? ใช้ทุนเท่าไหร่ มีที่ 1 งานทำได้ไหม | น่าทำไหม",
        "short_title": "ปลูกผักขาย มีที่ 1 งานทำได้ไหม?",
        "category": "อาหารและเครื่องดื่ม",
        "duration_sec": 700,
        "duration_label": "11:40",
        "published_at": "2026-12-15",
        "summary": "ปลูกผักใบ 20–45 วันเก็บขาย มีที่ 1 งานขึ้นทะเบียนเกษตรกรได้ แต่ครัวเรือนเกษตรเหลือเงินเฉลี่ยเท่าไหร่ ใช้ทุนกี่บาท และทำไมบางคนไปไม่รอด",
        "related_path": "/learn/sme-marketing-playbook",
        "related_label": "SME Marketing Playbook",
        "secondary_path": "/brand-monitor?industry=hypermarket&from=na-tham-mai&ep=l3hhijQEhio",
        "secondary_label": "ส่องค้าปลีก & ตลาดผักสด (Brand Monitor)",
        "brand_monitor_industry": "hypermarket",
        "brand_monitor_label": "ไฮเปอร์มาร์เก็ต & คอนวีเนียนซ์",
        "preset": {"capex": 45000, "unit_label": "กก./วัน", "price_per_unit": 45, "var_cost_per_unit": 18, "fixed_monthly": 3500, "units_per_day": 12, "work_days_month": 25},
    },
    {
        "video_id": "q16q1mJVLNo",
        "title": "ขายอาหารตามสั่ง ข้าวแกง รายได้เท่าไหร่? ใช้ทุนเท่าไหร่ ทำไมร้านเปิดใหม่ปิดครึ่งหนึ่ง | น่าทำไหม",
        "short_title": "ขายอาหารตามสั่ง ข้าวแกง ทำไมปิดครึ่งหนึ่ง?",
        "category": "อาหารและเครื่องดื่ม",
        "duration_sec": 731,
        "duration_label": "12:11",
        "published_at": "2026-12-15",
        "summary": "ข้อมูลร้านอาหารเปิดใหม่ราวครึ่งหนึ่งปิดภายใน 1 ปี แกะต้นทุนวัตถุดิบ ค่า GP แอป ค่าเช่าที่ และจุดคุ้มทุนที่ต้องขายให้ถึงต่อวัน",
        "related_path": "/learn/sme-marketing-playbook",
        "related_label": "SME Marketing Playbook",
        "secondary_path": "/brand-monitor?industry=restaurant&from=na-tham-mai&ep=q16q1mJVLNo",
        "secondary_label": "ส่องคู่แข่งร้านอาหาร (Brand Monitor)",
        "brand_monitor_industry": "restaurant",
        "brand_monitor_label": "ร้านอาหาร",
        "preset": {"capex": 120000, "unit_label": "จาน/วัน", "price_per_unit": 65, "var_cost_per_unit": 32, "fixed_monthly": 24000, "units_per_day": 45, "work_days_month": 26},
    },
    {
        "video_id": "kt3V6FGEKLw",
        "title": "หมอนวดแผนไทย รายได้เท่าไหร่? เรียน 150 ชั่วโมง ทำงานได้เลย | น่าทำไหม",
        "short_title": "หมอนวดแผนไทย เรียน 150 ชม. ได้เงินเท่าไหร่?",
        "category": "บริการและช่าง",
        "duration_sec": 627,
        "duration_label": "10:27",
        "published_at": "2026-12-15",
        "summary": "ไทยยังขาดหมอนวดราว 50,000 คน เรียน 150 ชั่วโมงทำงานได้เลย แกะส่วนแบ่งค่ามือ ใบรับรองที่ต้องมี และวิธีเลี่ยงนายหน้าเถื่อน",
        "related_path": "/learn/if-layoff-skill-audit-career-pivot",
        "related_label": "ถอดทักษะ & เปลี่ยนสายงาน",
        "secondary_path": "/brand-monitor?industry=hospital&from=na-tham-mai&ep=kt3V6FGEKLw",
        "secondary_label": "ส่องกลุ่มสุขภาพ & บริการ (Brand Monitor)",
        "brand_monitor_industry": "hospital",
        "brand_monitor_label": "โรงพยาบาล & สุขภาพ",
        "preset": {"capex": 18000, "unit_label": "ชม./วัน", "price_per_unit": 150, "var_cost_per_unit": 20, "fixed_monthly": 3500, "units_per_day": 5, "work_days_month": 25},
    },
    {
        "video_id": "YN5TTuB2wUw",
        "title": "ซื้อแฟรนไชส์ น่าทำไหม? งบเริ่มต้น ค่าใช้จ่ายแฝง เจ๊งแล้วเงินคืนไหม | น่าทำไหม",
        "short_title": "ซื้อแฟรนไชส์ น่าทำไหม? งบเริ่มต้น & ค่าใช้จ่ายแฝง",
        "category": "แฟรนไชส์และตู้หยอดเหรียญ",
        "duration_sec": 707,
        "duration_label": "11:47",
        "published_at": "2026-12-15",
        "summary": "แฟรนไชส์งบหลักพันถึงหลายล้าน ค่าใช้จ่ายแฝงที่ไม่อยู่ในโบรชัวร์ กฎหมายช่วยแค่ไหน และคำถาม 7 ข้อที่ต้องถามก่อนเซ็นสัญญา",
        "related_path": "/learn/if-layoff-test-business-idea-low-budget",
        "related_label": "ทดสอบธุรกิจก่อนลงเงิน",
        "secondary_path": "/brand-monitor?industry=cafe-dessert&from=na-tham-mai&ep=YN5TTuB2wUw",
        "secondary_label": "ส่องแบรนด์แฟรนไชส์ดัง (Brand Monitor)",
        "brand_monitor_industry": "cafe-dessert",
        "brand_monitor_label": "ร้านกาแฟ & ของหวาน",
        "preset": {"capex": 350000, "unit_label": "บิล/วัน", "price_per_unit": 75, "var_cost_per_unit": 40, "fixed_monthly": 32000, "units_per_day": 45, "work_days_month": 30},
    },
    {
        "video_id": "8PvRP9xz9iM",
        "title": "ห้องเช่า หอพัก คอนโดปล่อยเช่า คืนทุนกี่ปี? กฎ สคบ. ใหม่ ทำไมขาดทุน | น่าทำไหม",
        "short_title": "ห้องเช่า หอพัก คอนโดปล่อยเช่า คืนทุนกี่ปี?",
        "category": "อสังหาและที่พัก",
        "duration_sec": 829,
        "duration_label": "13:49",
        "published_at": "2026-12-15",
        "summary": "เปิดตัวเลขผลตอบแทนปล่อยเช่าสุทธิเทียบพันธบัตร กฎ สคบ. ใหม่เรื่องค่าน้ำ-ค่าไฟ กับดักคอนโดการันตี และเหตุผลที่คนทำห้องเช่าขาดทุน",
        "related_path": "/dorm",
        "related_label": "สำรวจข้อมูลหอพักจริง SWU Dorm",
        "secondary_path": "/brand-monitor?industry=real-estate&from=na-tham-mai&ep=8PvRP9xz9iM",
        "secondary_label": "ส่องแบรนด์อสังหาริมทรัพย์ (Brand Monitor)",
        "brand_monitor_industry": "real-estate",
        "brand_monitor_label": "อสังหาริมทรัพย์",
        "preset": {"capex": 2500000, "unit_label": "ห้องเช่า", "price_per_unit": 5500, "var_cost_per_unit": 800, "fixed_monthly": 3500, "units_per_day": 2, "work_days_month": 1},
    },
    {
        "video_id": "Kp8YzwuePJA",
        "title": "ช่างแอร์ รายได้เท่าไหร่? ล้างแอร์เครื่องละ 650 ช่างได้จริงเท่าไหร่ | น่าทำไหม",
        "short_title": "ช่างแอร์ ล้างเครื่องละ 650 ช่างได้จริงเท่าไหร่?",
        "category": "บริการและช่าง",
        "duration_sec": 681,
        "duration_label": "11:21",
        "published_at": "2026-12-15",
        "summary": "ล้างแอร์เครื่องละ 650 บาท หักค่าลูกมือ น้ำยา น้ำมัน ค่าอุปกรณ์แล้วเหลือจริงกี่บาท ใบรับรองฝีมือแรงงาน และอนาคตของช่างแอร์",
        "related_path": "/learn/customer-retention-crm",
        "related_label": "รักษาลูกค้าให้เรียกซ้ำ (CRM)",
        "secondary_path": "/brand-monitor?industry=consumer-electronics&from=na-tham-mai&ep=Kp8YzwuePJA",
        "secondary_label": "ส่องแบรนด์เครื่องใช้ไฟฟ้า (Brand Monitor)",
        "brand_monitor_industry": "consumer-electronics",
        "brand_monitor_label": "เครื่องใช้ไฟฟ้า",
        "preset": {"capex": 35000, "unit_label": "เครื่อง/วัน", "price_per_unit": 650, "var_cost_per_unit": 220, "fixed_monthly": 6000, "units_per_day": 4, "work_days_month": 24},
    },
    {
        "video_id": "Eil2BYPrxgY",
        "title": "เปิดร้านหมูกระทะ ชาบู บุฟเฟต์ ต้องได้ลูกค้าวันละกี่คน? ทุน ใบอนุญาต ภาษี ทำไมขาดทุน | น่าทำไหม",
        "short_title": "เปิดร้านหมูกระทะ ชาบู บุฟเฟต์ ต้องได้ลูกค้าวันละกี่คน?",
        "category": "อาหารและเครื่องดื่ม",
        "duration_sec": 642,
        "duration_label": "10:42",
        "published_at": "2026-12-15",
        "summary": "ลองคิดตัวเลขจริงบุฟเฟต์หัวละ 199 บาท ต้องรับลูกค้ากี่คนต่อวันถึงเท่าทุน ทุนเปิดร้าน ใบอนุญาต เหล้าเบียร์ ค่าควัน-กลิ่น และภาษี",
        "related_path": "/learn/pricing-strategy-sme",
        "related_label": "กลยุทธ์ตั้งราคา SME",
        "secondary_path": "/brand-monitor?industry=restaurant&from=na-tham-mai&ep=Eil2BYPrxgY",
        "secondary_label": "ส่องแบรนด์ร้านอาหาร/สุกี้ (Brand Monitor)",
        "brand_monitor_industry": "restaurant",
        "brand_monitor_label": "ร้านอาหาร",
        "preset": {"capex": 600000, "unit_label": "หัว/วัน", "price_per_unit": 219, "var_cost_per_unit": 115, "fixed_monthly": 105000, "units_per_day": 42, "work_days_month": 30},
    },
    {
        "video_id": "HKTLIOfdz5Q",
        "title": "ตู้เต่าบิน ตู้ขายของอัตโนมัติ เหลือตู้ละ 20 แก้ว? ทุน ใบอนุญาต ทำไมขาดทุน | น่าทำไหม",
        "short_title": "ตู้ขายของอัตโนมัติ เต่าบิน ตู้น้ำ เหลือวันละ 20 แก้ว?",
        "category": "แฟรนไชส์และตู้หยอดเหรียญ",
        "duration_sec": 780,
        "duration_label": "13:00",
        "published_at": "2026-12-15",
        "summary": "เปรียบเทียบยอดขายตู้ช่วงพีค vs ปัจจุบัน ทุนลงตู้ ใบอนุญาตตู้น้ำหยอดเหรียญ และกับดักโมเดลลงทุนตู้รับปันผลที่ต้องเช็กก่อนโอนเงิน",
        "related_path": "/learn/marketing-metrics-cac-ltv",
        "related_label": "วัดความคุ้มทุน CAC / LTV",
        "secondary_path": "/brand-monitor?industry=beverage&from=na-tham-mai&ep=HKTLIOfdz5Q",
        "secondary_label": "ส่องตลาดเครื่องดื่ม (Brand Monitor)",
        "brand_monitor_industry": "beverage",
        "brand_monitor_label": "เครื่องดื่ม",
        "preset": {"capex": 180000, "unit_label": "แก้ว/วัน", "price_per_unit": 35, "var_cost_per_unit": 16, "fixed_monthly": 5500, "units_per_day": 20, "work_days_month": 30},
    },
    {
        "video_id": "-tt-a03CAnA",
        "title": "เปิดโรงแรม ที่พัก โฮมสเตย์ ใช้ทุนเท่าไหร่? ได้เงินเท่าไหร่ ทำไมถึงเจ๊ง | น่าทำไหม",
        "short_title": "เปิดโรงแรม ที่พัก โฮมสเตย์ ใช้ทุนเท่าไหร่?",
        "category": "อสังหาและที่พัก",
        "duration_sec": 690,
        "duration_label": "11:30",
        "published_at": "2026-12-15",
        "summary": "ที่พักรายเล็กเกินครึ่งขาดทุน รู้เกณฑ์ที่พักไม่เป็นโรงแรม (ไม่เกิน 8 ห้อง) รายรับตามซีซัน ค่า OTA และต้นทุนดูแลอาคารที่มองไม่เห็น",
        "related_path": "/learn/customer-journey-mapping",
        "related_label": "ออกแบบ Customer Journey",
        "secondary_path": "/brand-monitor?industry=hotel&from=na-tham-mai&ep=-tt-a03CAnA",
        "secondary_label": "ส่องแบรนด์โรงแรม & รีสอร์ท (Brand Monitor)",
        "brand_monitor_industry": "hotel",
        "brand_monitor_label": "โรงแรม & รีสอร์ท",
        "preset": {"capex": 1200000, "unit_label": "ห้องพัก/คืน", "price_per_unit": 1200, "var_cost_per_unit": 380, "fixed_monthly": 42000, "units_per_day": 3, "work_days_month": 20},
    },
    {
        "video_id": "GTXn3BpIHZk",
        "title": "นายหน้าขายบ้าน ค่าคอมเท่าไหร่? ขายบ้าน 3 ล้าน ถึงมือจริงเท่าไหร่ | น่าทำไหม",
        "short_title": "นายหน้าขายบ้าน ค่าคอม 3% ถึงมือจริงเท่าไหร่?",
        "category": "อสังหาและที่พัก",
        "duration_sec": 690,
        "duration_label": "11:30",
        "published_at": "2026-12-15",
        "summary": "ขายบ้าน 3 ล้าน ค่าคอม 90,000 บาท แบ่งบริษัท-ค่านายหน้า-ค่าการตลาดแล้วเหลือจริงเท่าไหร่ วิธีกันโดนเทค่าคอม และภัยมิจฉาชีพ",
        "related_path": "/learn/digital-marketing-funnel",
        "related_label": "วาง Funnel หาลูกค้าซื้อบ้าน",
        "secondary_path": "/brand-monitor?industry=real-estate&from=na-tham-mai&ep=GTXn3BpIHZk",
        "secondary_label": "ส่องแบรนด์อสังหาริมทรัพย์ (Brand Monitor)",
        "brand_monitor_industry": "real-estate",
        "brand_monitor_label": "อสังหาริมทรัพย์",
        "preset": {"capex": 20000, "unit_label": "ดีล/เดือน", "price_per_unit": 45000, "var_cost_per_unit": 12000, "fixed_monthly": 6000, "units_per_day": 1, "work_days_month": 1},
    },
    {
        "video_id": "ZSO6zoYOgXI",
        "title": "อาชีพดูแลผู้สูงอายุ เงินเดือนเท่าไหร่? ต้องเรียนอะไร ไปญี่ปุ่นได้จริงไหม | น่าทำไหม",
        "short_title": "อาชีพดูแลผู้สูงอายุ เงินเดือน & โอกาสไปญี่ปุ่น",
        "category": "บริการและช่าง",
        "duration_sec": 752,
        "duration_label": "12:32",
        "published_at": "2026-12-15",
        "summary": "ตลาด Caregiver ขาดคนเป็นแสนคน รายได้ในไทยvsไปญี่ปุ่น-ไต้หวัน จำนวนชั่วโมงอบรม ความหนักของงานจริง และความเสี่ยงจากหุ่นยนต์",
        "related_path": "/learn/if-layoff-skill-audit-career-pivot",
        "related_label": "วางแผนเปลี่ยนสายอาชีพ",
        "secondary_path": "/brand-monitor?industry=hospital&from=na-tham-mai&ep=ZSO6zoYOgXI",
        "secondary_label": "ส่องตลาดโรงพยาบาล & Care (Brand Monitor)",
        "brand_monitor_industry": "hospital",
        "brand_monitor_label": "โรงพยาบาล & สุขภาพ",
        "preset": {"capex": 25000, "unit_label": "วันทำงาน/เดือน", "price_per_unit": 850, "var_cost_per_unit": 120, "fixed_monthly": 4000, "units_per_day": 1, "work_days_month": 26},
    },
    {
        "video_id": "-8b8VRfiYQ8",
        "title": "เปิดร้านกาแฟ ใช้ทุนเท่าไหร่? ต้องขายวันละกี่แก้วถึงรอด | น่าทำไหม",
        "short_title": "เปิดร้านกาแฟ ต้องขายวันละกี่แก้วถึงรอด?",
        "category": "อาหารและเครื่องดื่ม",
        "duration_sec": 676,
        "duration_label": "11:16",
        "published_at": "2026-12-15",
        "summary": "ร้านกาแฟเปิดใหม่เกือบครึ่งปิดในปีแรก แกะงบลงทุนเครื่อง-แต่งร้าน จุดคุ้มทุนรายวัน ใบอนุญาตที่ต้องขอ และความเสี่ยงเวลาเซ้งร้าน",
        "related_path": "/learn/sme-brand-building",
        "related_label": "สร้างแบรนด์ SME ไม่แข่งตัดราคา",
        "secondary_path": "/brand-monitor?industry=cafe-dessert&from=na-tham-mai&ep=-8b8VRfiYQ8",
        "secondary_label": "ส่องตลาดร้านกาแฟบน Brand Monitor",
        "brand_monitor_industry": "cafe-dessert",
        "brand_monitor_label": "ร้านกาแฟ & ของหวาน",
        "preset": {"capex": 350000, "unit_label": "แก้ว/วัน", "price_per_unit": 65, "var_cost_per_unit": 25, "fixed_monthly": 36000, "units_per_day": 45, "work_days_month": 28},
    },
    {
        "video_id": "G1uGvyC1wXU",
        "title": "ร้านซักผ้าหยอดเหรียญ น่าทำไหม? ใช้ทุนเท่าไหร่ ได้เงินจริงเท่าไหร่ | น่าทำไหม",
        "short_title": "ร้านซักผ้าหยอดเหรียญ น่าทำไหม? ทุน & รายได้จริง",
        "category": "แฟรนไชส์และตู้หยอดเหรียญ",
        "duration_sec": 673,
        "duration_label": "11:13",
        "published_at": "2026-12-15",
        "summary": "เมืองไทยมีร้านสะดวกซักเกิน 5,000 แห่งแล้ว แกะทุนเปิดร้าน ค่าน้ำ-ค่าไฟ-ค่าซ่อม ใบอนุญาต และกับดักแฟรนไชส์ที่ต้องเช็กก่อนลงทุน",
        "related_path": "/learn/swot-analysis",
        "related_label": "วิเคราะห์ SWOT ทำเลและคู่แข่ง",
        "secondary_path": "/brand-monitor?industry=home-decoration&from=na-tham-mai&ep=G1uGvyC1wXU",
        "secondary_label": "ส่องกลุ่มของใช้/บริการบ้าน (Brand Monitor)",
        "brand_monitor_industry": "home-decoration",
        "brand_monitor_label": "ของแต่งบ้าน & วัสดุก่อสร้างปลีก",
        "preset": {"capex": 1500000, "unit_label": "รอบซัก-อบ/วัน", "price_per_unit": 55, "var_cost_per_unit": 18, "fixed_monthly": 32000, "units_per_day": 48, "work_days_month": 30},
    },
    {
        "video_id": "Xo9Kki8eME8",
        "title": "ไรเดอร์ เหลือจริงกี่บาท? รายได้ต่อวัน ค่าน้ำมัน ค่ายไหนจ่ายยังไง | น่าทำไหม",
        "short_title": "ไรเดอร์ เหลือจริงกี่บาท? หักค่าน้ำมัน & ค่าซ่อม",
        "category": "ออนไลน์และไรเดอร์",
        "duration_sec": 1007,
        "duration_label": "16:47",
        "published_at": "2026-12-15",
        "summary": "เจาะรายได้จริงของอาชีพไรเดอร์ส่งอาหาร-พัสดุ หักค่าน้ำมัน ค่าสึกหรอ ค่าอินเทอร์เน็ต โครงสร้างค่ารอบแต่ละค่าย และความเสี่ยงบนท้องถนน",
        "related_path": "/learn/if-layoff-90-day-plan",
        "related_label": "แผนตั้งหลัก 90 วัน & Runway",
        "secondary_path": "/brand-monitor?industry=delivery&from=na-tham-mai&ep=Xo9Kki8eME8",
        "secondary_label": "ส่องค่ายเดลิเวอรีไทย (Brand Monitor)",
        "brand_monitor_industry": "delivery",
        "brand_monitor_label": "เดลิเวอรี & เรียกรถ",
        "preset": {"capex": 15000, "unit_label": "รอบ/วัน", "price_per_unit": 36, "var_cost_per_unit": 11, "fixed_monthly": 2500, "units_per_day": 28, "work_days_month": 26},
    },
]

_RSS_SYNC_STATE: Dict[str, Any] = {"ts": 0.0, "last_synced_at": None}
_RSS_SYNC_TTL = 900.0  # 15 minutes

_YT_ID_RE = re.compile(
    r"(?:[?&]v=|youtu\.be/|youtube\.com/(?:embed|shorts|live)/)([A-Za-z0-9_-]{11})(?:[?&#/]|$)"
)


def _extract_youtube_id(url_or_id: str) -> Optional[str]:
    """Extract an 11-character YouTube video ID from a URL or raw ID."""
    s = (url_or_id or "").strip()
    if not s:
        return None
    m = _YT_ID_RE.search(s)
    if m:
        return m.group(1)
    if "/" not in s and "." not in s and re.fullmatch(r"[A-Za-z0-9_-]{11}", s):
        return s
    return None


_DEFAULT_TRAPS = [
    "เช็กค่าใช้จ่ายแฝง (ค่าเช่า ค่าน้ำไฟ ค่าซ่อม ภาษี และค่าธรรมเนียมแพลตฟอร์ม)",
    "ทดสอบตลาดด้วยงบเล็กก่อนลงเงินก้อนใหญ่หรือเซ็นสัญญาระยะยาว",
    "เผื่อกรณีเลวร้าย (ยอดขายต่ำกว่าที่คิด 40%) ว่าเงินหมุนเวียนยังอยู่รอดได้หรือไม่",
]

_CLASSIFICATION_RULES: List[Dict[str, Any]] = [
    {
        "keywords": ("ไรเดอร์", "ส่งอาหาร", "พัสดุ", "ขับรถ", "แกร็บ", "ไลน์แมน"),
        "category": "ออนไลน์และไรเดอร์",
        "brand_monitor_industry": "delivery",
        "brand_monitor_label": "เดลิเวอรี & เรียกรถ",
        "related_path": "/learn/if-layoff-90-day-plan",
        "related_label": "แผนตั้งหลัก 90 วัน & Runway",
        "preset": {"capex": 15000, "unit_label": "รอบ/วัน", "price_per_unit": 36, "var_cost_per_unit": 11, "fixed_monthly": 2500, "units_per_day": 28, "work_days_month": 26},
    },
    {
        "keywords": ("ไลฟ์", "tiktok", "shopee", "lazada", "นายหน้าออนไลน์", "affiliate", "ขายออนไลน์", "ยิงแอด"),
        "category": "ออนไลน์และไรเดอร์",
        "brand_monitor_industry": "ecommerce",
        "brand_monitor_label": "มาร์เก็ตเพลส & อีคอมเมิร์ซ",
        "related_path": "/learn/marketing",
        "related_label": "คู่มือการตลาดฉบับสมบูรณ์",
        "preset": {"capex": 25000, "unit_label": "ออเดอร์/วัน", "price_per_unit": 35, "var_cost_per_unit": 8, "fixed_monthly": 4000, "units_per_day": 25, "work_days_month": 26},
    },
    {
        "keywords": ("กาแฟ", "คาเฟ่", "ชาไข่มุก", "เบเกอรี่", "ขนมหวาน", "coffee", "cafe"),
        "category": "อาหารและเครื่องดื่ม",
        "brand_monitor_industry": "cafe-dessert",
        "brand_monitor_label": "ร้านกาแฟ & ของหวาน",
        "related_path": "/learn/sme-brand-building",
        "related_label": "สร้างแบรนด์ SME ไม่แข่งตัดราคา",
        "preset": {"capex": 300000, "unit_label": "แก้ว/วัน", "price_per_unit": 65, "var_cost_per_unit": 25, "fixed_monthly": 32000, "units_per_day": 45, "work_days_month": 28},
    },
    {
        "keywords": ("ตู้", "เต่าบิน", "เครื่องดื่ม", "น้ำอัดลม", "ชานม"),
        "category": "แฟรนไชส์และตู้หยอดเหรียญ",
        "brand_monitor_industry": "beverage",
        "brand_monitor_label": "เครื่องดื่ม",
        "related_path": "/learn/marketing-metrics-cac-ltv",
        "related_label": "วัดความคุ้มทุน CAC / LTV",
        "preset": {"capex": 180000, "unit_label": "แก้ว/วัน", "price_per_unit": 35, "var_cost_per_unit": 16, "fixed_monthly": 5500, "units_per_day": 22, "work_days_month": 30},
    },
    {
        "keywords": ("ตามสั่ง", "ข้าวแกง", "หมูกระทะ", "ชาบู", "บุฟเฟต์", "อาหาร", "ก๋วยเตี๋ยว", "ส้มตำ", "หมูปิ้ง", "ร้านอาหาร"),
        "category": "อาหารและเครื่องดื่ม",
        "brand_monitor_industry": "restaurant",
        "brand_monitor_label": "ร้านอาหาร",
        "related_path": "/learn/sme-marketing-playbook",
        "related_label": "SME Marketing Playbook",
        "preset": {"capex": 150000, "unit_label": "จาน/วัน", "price_per_unit": 70, "var_cost_per_unit": 35, "fixed_monthly": 28000, "units_per_day": 45, "work_days_month": 26},
    },
    {
        "keywords": ("ผัก", "เกษตร", "ปลูก", "ฟาร์ม", "ผลไม้", "ปุ๋ย"),
        "category": "อาหารและเครื่องดื่ม",
        "brand_monitor_industry": "hypermarket",
        "brand_monitor_label": "ไฮเปอร์มาร์เก็ต & คอนวีเนียนซ์",
        "related_path": "/learn/pricing-strategy-sme",
        "related_label": "กลยุทธ์ตั้งราคา SME",
        "preset": {"capex": 45000, "unit_label": "กก./วัน", "price_per_unit": 45, "var_cost_per_unit": 18, "fixed_monthly": 3500, "units_per_day": 14, "work_days_month": 25},
    },
    {
        "keywords": ("แฟรนไชส์", "franchise"),
        "category": "แฟรนไชส์และตู้หยอดเหรียญ",
        "brand_monitor_industry": "cafe-dessert",
        "brand_monitor_label": "ร้านกาแฟ & ของหวาน",
        "related_path": "/learn/if-layoff-test-business-idea-low-budget",
        "related_label": "ทดสอบธุรกิจก่อนลงเงิน",
        "preset": {"capex": 250000, "unit_label": "บิล/วัน", "price_per_unit": 70, "var_cost_per_unit": 36, "fixed_monthly": 28000, "units_per_day": 40, "work_days_month": 28},
    },
    {
        "keywords": ("ล้างรถ", "คาร์แคร์", "ซักผ้า", "หยอดเหรียญ", "ev", "รถยนต์"),
        "category": "แฟรนไชส์และตู้หยอดเหรียญ",
        "brand_monitor_industry": "automotive",
        "brand_monitor_label": "ยานยนต์ & EV",
        "related_path": "/learn/if-layoff-test-business-idea-low-budget",
        "related_label": "เช็กความคุ้มทุนก่อนลงทุน",
        "preset": {"capex": 220000, "unit_label": "ครั้ง/วัน", "price_per_unit": 45, "var_cost_per_unit": 14, "fixed_monthly": 8000, "units_per_day": 22, "work_days_month": 30},
    },
    {
        "keywords": ("หอพัก", "ห้องเช่า", "คอนโด", "นายหน้า", "บ้านเช่า", "อสังหา", "ที่ดิน"),
        "category": "อสังหาและที่พัก",
        "brand_monitor_industry": "real-estate",
        "brand_monitor_label": "อสังหาริมทรัพย์",
        "related_path": "/dorm",
        "related_label": "สำรวจข้อมูลหอพักจริง SWU Dorm",
        "preset": {"capex": 500000, "unit_label": "ดีล/ห้อง", "price_per_unit": 8500, "var_cost_per_unit": 1500, "fixed_monthly": 5000, "units_per_day": 1, "work_days_month": 1},
    },
    {
        "keywords": ("โรงแรม", "โฮมสเตย์", "ที่พัก", "รีสอร์ท", "พูลวิลล่า", "airbnb"),
        "category": "อสังหาและที่พัก",
        "brand_monitor_industry": "hotel",
        "brand_monitor_label": "โรงแรม & รีสอร์ท",
        "related_path": "/learn/customer-journey-mapping",
        "related_label": "ออกแบบ Customer Journey",
        "preset": {"capex": 1200000, "unit_label": "ห้องพัก/คืน", "price_per_unit": 1200, "var_cost_per_unit": 380, "fixed_monthly": 42000, "units_per_day": 3, "work_days_month": 20},
    },
    {
        "keywords": ("นวด", "ผู้สูงอายุ", "caregiver", "พยาบาล", "คลินิก", "สุขภาพ", "ความงาม"),
        "category": "บริการและช่าง",
        "brand_monitor_industry": "hospital",
        "brand_monitor_label": "โรงพยาบาล & สุขภาพ",
        "related_path": "/learn/if-layoff-skill-audit-career-pivot",
        "related_label": "ถอดทักษะ & เปลี่ยนสายงาน",
        "preset": {"capex": 25000, "unit_label": "งาน/วัน", "price_per_unit": 300, "var_cost_per_unit": 50, "fixed_monthly": 4000, "units_per_day": 4, "work_days_month": 25},
    },
    {
        "keywords": ("ช่างแอร์", "ช่างไฟ", "ซ่อม", "แอร์", "ช่าง", "ล้างแอร์"),
        "category": "บริการและช่าง",
        "brand_monitor_industry": "consumer-electronics",
        "brand_monitor_label": "เครื่องใช้ไฟฟ้า",
        "related_path": "/learn/customer-retention-crm",
        "related_label": "รักษาลูกค้าให้เรียกซ้ำ (CRM)",
        "preset": {"capex": 35000, "unit_label": "งาน/วัน", "price_per_unit": 650, "var_cost_per_unit": 220, "fixed_monthly": 6000, "units_per_day": 4, "work_days_month": 24},
    },
]


def _infer_episode_metadata(title: str, desc: str = "", video_id: str = "") -> Dict[str, Any]:
    """Automatically classify a newly discovered @น่าทำไหม episode into category, tool preset, and Brand Monitor industry."""
    haystack = f"{title} {desc}".lower()
    matched = None
    for rule in _CLASSIFICATION_RULES:
        if any(kw in haystack for kw in rule["keywords"]):
            matched = rule
            break

    summary_lines = [ln.strip() for ln in (desc or "").splitlines() if ln.strip()]
    summary = summary_lines[0][:240] if summary_lines else title.split("|")[0].strip()
    short_title = title.split("|")[0].strip() or title

    if matched:
        ind = matched["brand_monitor_industry"]
        preset = {
            **matched["preset"],
            "benchmark_note": summary,
            "traps": list(_DEFAULT_TRAPS),
        }
        return {
            "short_title": short_title,
            "category": matched["category"],
            "summary": summary,
            "related_path": matched["related_path"],
            "related_label": matched["related_label"],
            "secondary_path": f"/brand-monitor?industry={ind}&from=na-tham-mai&ep={video_id}" if video_id else f"/brand-monitor?industry={ind}",
            "secondary_label": f"ส่องคู่แข่ง: {matched['brand_monitor_label']} (Brand Monitor)",
            "brand_monitor_industry": ind,
            "brand_monitor_label": matched["brand_monitor_label"],
            "preset": preset,
        }

    return {
        "short_title": short_title,
        "category": "ตอนใหม่ล่าสุด",
        "summary": summary,
        "related_path": "/learn/marketing",
        "related_label": "คู่มือการตลาด SWU MKT",
        "secondary_path": f"/brand-monitor?industry=restaurant&from=na-tham-mai&ep={video_id}" if video_id else "/brand-monitor",
        "secondary_label": "ส่องตลาดคู่แข่ง (Brand Monitor)",
        "brand_monitor_industry": "restaurant",
        "brand_monitor_label": "ตลาดคู่แข่งในไทย",
        "preset": {
            "capex": 100000,
            "unit_label": "ออเดอร์/วัน",
            "price_per_unit": 100,
            "var_cost_per_unit": 45,
            "fixed_monthly": 15000,
            "units_per_day": 15,
            "work_days_month": 26,
            "benchmark_note": summary,
            "traps": list(_DEFAULT_TRAPS),
        },
    }


def _fetch_rss_entries_sync() -> List[Dict[str, str]]:
    """Fetch raw entries from YouTube channel uploads RSS feed synchronously (5s timeout)."""
    req = urllib.request.Request(
        NA_THAM_MAI_CHANNEL["rss_url"],
        headers={"User-Agent": "SWUMKT-Portal/1.0"},
    )
    ctx = ssl.create_default_context()
    with urllib.request.urlopen(req, context=ctx, timeout=5) as resp:
        xml_bytes = resp.read()
    root = ET.fromstring(xml_bytes)
    ns = {
        "atom": "http://www.w3.org/2005/Atom",
        "yt": "http://www.youtube.com/xml/schemas/2015",
        "media": "http://search.yahoo.com/mrss/",
    }
    rows: List[Dict[str, str]] = []
    for entry in root.findall("atom:entry", ns):
        vid_el = entry.find("yt:videoId", ns)
        title_el = entry.find("atom:title", ns)
        pub_el = entry.find("atom:published", ns)
        desc_el = entry.find("media:group/media:description", ns)
        if vid_el is None or not vid_el.text:
            continue
        rows.append({
            "video_id": vid_el.text.strip(),
            "title": (title_el.text or "").strip() if title_el is not None else "ตอนใหม่จาก @น่าทำไหม",
            "published_at": (pub_el.text or "")[:10] if pub_el is not None else datetime.now(timezone.utc).strftime("%Y-%m-%d"),
            "desc": (desc_el.text or "").strip() if desc_el is not None else "",
        })
    return rows


def _fetch_oembed_sync(video_id: str) -> Dict[str, Any]:
    """Fetch single video title/author via YouTube public oEmbed endpoint."""
    watch_url = f"https://www.youtube.com/watch?v={video_id}"
    oembed_url = f"https://www.youtube.com/oembed?url={urllib.parse.quote(watch_url, safe='')}&format=json"
    req = urllib.request.Request(oembed_url, headers={"User-Agent": "SWUMKT-Portal/1.0"})
    ctx = ssl.create_default_context()
    with urllib.request.urlopen(req, context=ctx, timeout=5) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _check_youtube_oembed_status_sync(video_id: str) -> Optional[int]:
    """Check YouTube public availability via oEmbed; return HTTP status code or None on network error."""
    watch_url = f"https://www.youtube.com/watch?v={video_id}"
    oembed_url = f"https://www.youtube.com/oembed?url={urllib.parse.quote(watch_url, safe='')}&format=json"
    req = urllib.request.Request(oembed_url, headers={"User-Agent": "SWUMKT-Portal/1.0"})
    ctx = ssl.create_default_context()
    try:
        with urllib.request.urlopen(req, context=ctx, timeout=4) as resp:
            return int(getattr(resp, "status", 200) or 200)
    except urllib.error.HTTPError as he:
        return int(he.code)
    except Exception:
        return None


async def seed_na_tham_mai_episodes(db) -> Dict[str, int]:
    """Idempotently seed baseline @น่าทำไหม episodes into MongoDB. Never overwrites existing records."""
    now = _now_iso()
    inserted = 0
    skipped = 0
    for idx, ep in enumerate(NA_THAM_MAI_EPISODES):
        existing = await db.na_tham_mai_episodes.find_one({"video_id": ep["video_id"]}, {"_id": 0})
        if existing:
            skipped += 1
            continue
        inferred = _infer_episode_metadata(ep["title"], ep.get("summary", ""), ep["video_id"])
        preset = copy.deepcopy(ep.get("preset") or inferred["preset"])
        preset.setdefault("benchmark_note", ep.get("summary", ""))
        preset.setdefault("traps", list(_DEFAULT_TRAPS))
        doc = {
            **copy.deepcopy(ep),
            "preset": preset,
            "order_index": idx + 1,
            "hidden": False,
            "manually_edited": False,
            "source": "baseline",
            "created_at": now,
            "updated_at": now,
        }
        await db.na_tham_mai_episodes.insert_one(doc)
        inserted += 1
    return {"inserted": inserted, "skipped": skipped}


async def _sync_youtube_rss_into_db(db, force: bool = False) -> Dict[str, Any]:
    """Pull latest uploads from @น่าทำไหม RSS, persist new clips, and auto-hide private/deleted videos."""
    now_mono = time.monotonic()
    if not force and _RSS_SYNC_STATE.get("last_synced_at") and (now_mono - _RSS_SYNC_STATE.get("ts", 0.0)) < _RSS_SYNC_TTL:
        return {
            "inserted": 0,
            "unhidden": 0,
            "hidden_unavailable": 0,
            "checked": 0,
            "skipped_cooldown": True,
            "last_synced_at": _RSS_SYNC_STATE["last_synced_at"],
        }

    try:
        entries = await asyncio.to_thread(_fetch_rss_entries_sync)
    except Exception:
        return {
            "inserted": 0,
            "unhidden": 0,
            "hidden_unavailable": 0,
            "checked": 0,
            "error": "rss_fetch_failed",
            "last_synced_at": _RSS_SYNC_STATE.get("last_synced_at"),
        }

    now_iso = _now_iso()
    inserted = 0
    unhidden = 0
    for idx, entry in enumerate(entries):
        vid = entry["video_id"]
        exists = await db.na_tham_mai_episodes.find_one(
            {"video_id": vid},
            {"_id": 0, "video_id": 1, "hidden": 1, "hidden_reason": 1},
        )
        if exists:
            if exists.get("hidden") and exists.get("hidden_reason") == "youtube_unavailable":
                await db.na_tham_mai_episodes.update_one(
                    {"video_id": vid},
                    {"$set": {"hidden": False, "hidden_reason": None, "updated_at": now_iso}},
                )
                unhidden += 1
            continue
        meta = _infer_episode_metadata(entry["title"], entry["desc"], vid)
        doc = {
            "video_id": vid,
            "title": entry["title"],
            "duration_sec": None,
            "duration_label": "YouTube",
            "published_at": entry["published_at"],
            **meta,
            "order_index": -1000 + idx,
            "hidden": False,
            "manually_edited": False,
            "source": "youtube_rss",
            "created_at": now_iso,
            "updated_at": now_iso,
        }
        await db.na_tham_mai_episodes.insert_one(doc)
        inserted += 1

    hidden_unavailable = 0
    if entries:
        rss_ids = {e["video_id"] for e in entries}
        visible_docs = await db.na_tham_mai_episodes.find(
            {"hidden": {"$ne": True}},
            {"_id": 0, "video_id": 1},
        ).to_list(200)
        off_rss_ids = [d["video_id"] for d in visible_docs if d.get("video_id") and d["video_id"] not in rss_ids][:40]
        if off_rss_ids:
            def _probe_batch(vids: List[str]) -> Dict[str, Optional[int]]:
                with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
                    return dict(zip(vids, pool.map(_check_youtube_oembed_status_sync, vids)))

            statuses = await asyncio.to_thread(_probe_batch, off_rss_ids)
            for vid, st in statuses.items():
                # Only hide on explicit unavailable codes; never hide on None/timeout/429/5xx
                if st in (401, 403, 404):
                    await db.na_tham_mai_episodes.update_one(
                        {"video_id": vid},
                        {"$set": {"hidden": True, "hidden_reason": "youtube_unavailable", "updated_at": now_iso}},
                    )
                    hidden_unavailable += 1

    _RSS_SYNC_STATE["ts"] = now_mono
    _RSS_SYNC_STATE["last_synced_at"] = now_iso
    return {
        "inserted": inserted,
        "unhidden": unhidden,
        "hidden_unavailable": hidden_unavailable,
        "checked": len(entries),
        "last_synced_at": now_iso,
    }


async def _load_episodes_from_db(db, include_hidden: bool = False, auto_sync: bool = True) -> List[Dict[str, Any]]:
    """Load persisted episodes from MongoDB (with auto-seed & 15-min RSS auto-sync)."""
    try:
        if await db.na_tham_mai_episodes.count_documents({}) == 0:
            await seed_na_tham_mai_episodes(db)
        if auto_sync:
            await _sync_youtube_rss_into_db(db, force=False)
        query: Dict[str, Any] = {} if include_hidden else {"hidden": {"$ne": True}}
        rows = await db.na_tham_mai_episodes.find(query, {"_id": 0}).sort([("published_at", -1), ("order_index", 1)]).limit(200).to_list(200)
        return rows or copy.deepcopy(NA_THAM_MAI_EPISODES)
    except Exception:
        return copy.deepcopy(NA_THAM_MAI_EPISODES)


DEFAULT_LAYOFF_CONFIG: Dict[str, Any] = {
    "key": "main",
    "portal_name": "น่าทำไหม",
    "eyebrow": "YOUTUBE @น่าทำไหม × SWU MKT · แกะทีละอาชีพ ด้วยตัวเลขจริง",
    "hero_title": "น่าทำไหม",
    "hero_accent": "แกะทีละอาชีพ ด้วยตัวเลขจริง ก่อนลงเงินหรือเปลี่ยนงาน",
    "hero_subtitle": (
        "รวมคลิปจากช่อง YouTube @น่าทำไหม (ซีรีส์ \"มีเท่านี้ ทำอะไรดี\") คู่กับเครื่องมือการตลาดและตัวคำนวณ "
        "Runway 90 วันจากสาขาการตลาด มศว — เช็กทุนเริ่มต้น รายได้จริง จุดคุ้มทุน กับดักที่ต้องระวัง "
        "แล้วต่อยอดด้วยเครื่องมือวิเคราะห์ตลาดฟรี"
    ),
    "banner_text": "ดูครบ 16 อาชีพจากช่อง @น่าทำไหม พร้อมเครื่องมือวิเคราะห์ตลาด & คำนวณเงินทุนฟรีจาก SWU MKT",
    "banner_active": True,
    "services": [
        {
            "id": "career-pivot-clinic",
            "badge": "1-ON-1 REALITY CHECK",
            "title": "น่าทำไหม? Career & Business Reality Clinic (ปรึกษา 1-on-1)",
            "desc": "เอาอาชีพหรือไอเดียธุรกิจที่คุณดูจากคลิป @น่าทำไหม มาช่วยกางตัวเลขจริง เช็กเงินทุน จุดคุ้มทุน กับดักสัญญา และทำ Action Plan 60 นาทีกับทีมการตลาด มศว",
            "price_label": "เปิดรับคิว · นัดหมายล่วงหน้า",
            "status": "open",
            "cta_label": "จองตรวจตัวเลขก่อนลงทุน →",
            "cta_action": "lead",
            "cta_url": "#layoff-lead-form",
        },
        {
            "id": "sme-launch-workshop",
            "badge": "WORKSHOP · COHORT",
            "title": "\"มีเท่านี้ ทำอะไรดี\" — Small-Budget Launch Lab",
            "desc": "เวิร์กช็อปปั้นธุรกิจงบจำกัดสำหรับคนดูช่อง @น่าทำไหม — ทดสอบราคาด้วย Conjoint ส่องคู่แข่งบน Brand Monitor และทดสอบตลาดก่อนลงเงินก้อนจริง",
            "price_label": "รุ่นถัดไป · ลงทะเบียน Waitlist",
            "status": "waitlist",
            "cta_label": "เข้าคิวรอบถัดไป →",
            "cta_action": "lead",
            "cta_url": "#layoff-lead-form",
        },
        {
            "id": "brand-market-validation",
            "badge": "MARKET VALIDATION",
            "title": "บริการเช็กตลาด & ส่องคู่แข่งก่อนเปิดร้าน/ซื้อแฟรนไชส์",
            "desc": "กันพลาดก่อนเซ็นสัญญาแฟรนไชส์ เซ้งร้านกาแฟ หรือเปิดร้านอาหาร — ช่วยเก็บข้อมูลคู่แข่ง วิเคราะห์ทำเล ตั้งราคา และเช็กภาพลักษณ์แบรนด์ในกลุ่มธุรกิจจริง",
            "price_label": "แพ็กเกจผู้ประกอบการเริ่มต้น",
            "status": "open",
            "cta_label": "ส่งโจทย์ธุรกิจให้ทีมช่วยเช็ก →",
            "cta_action": "lead",
            "cta_url": "#layoff-lead-form",
        },
        {
            "id": "free-starter-kit",
            "badge": "OPEN PLATFORM · ฟรี",
            "title": "เครื่องมือวิจัยตลาด 36 หมวดธุรกิจ (Brand Image Monitor)",
            "desc": "ส่องความนิยม คู่แข่ง เสียงบน Pantip และเทรนด์ค้นหาจริงใน 36 อุตสาหกรรมไทย (ร้านกาแฟ ร้านอาหาร อสังหา ขนส่ง) คู่กับการดูคลิป @น่าทำไหม ฟรี 24 ชม.",
            "price_label": "ใช้งานได้ฟรี 100%",
            "status": "free",
            "cta_label": "ส่องตลาดด้วย Brand Monitor →",
            "cta_action": "link",
            "cta_url": "/brand-monitor",
        },
    ],
}


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _is_admin_or_key(user: Any) -> bool:
    role = getattr(user, "role", None)
    val = getattr(role, "value", role)
    return str(val).lower() == "admin"


async def seed_layoff_portal_posts(db, data_path: Optional[Path] = None) -> Dict[str, int]:
    """Idempotently seed starter articles tagged `if-layoff`. Never overwrites existing admin edits."""
    path = Path(data_path) if data_path else LAYOFF_SEED_FILE
    if not path.exists():
        return {"inserted": 0, "updated": 0, "skipped": 0}
    items = json.loads(path.read_text(encoding="utf-8"))
    now = _now_iso()
    inserted = 0
    updated = 0
    skipped = 0

    for item in items:
        slug = item["slug"]
        existing = await db.cms_posts.find_one({"slug": slug}, {"_id": 0})
        if not existing:
            doc = {
                "id": str(uuid.uuid4()),
                "type": item.get("type", "article"),
                "title": item["title"],
                "title_en": item.get("title_en"),
                "slug": slug,
                "category": item.get("category", "CAREER PIVOT"),
                "track": item.get("track", "practical"),
                "related_tool": item.get("related_tool"),
                "excerpt": item.get("excerpt", ""),
                "body_md": item.get("body_md", ""),
                "cover_image": None,
                "cover_caption": None,
                "read_min": int(item.get("read_min") or 7),
                "tags": list(item.get("tags") or ["if-layoff"]),
                "source_refs": [],
                "media": [],
                "pinned_to_home": False,
                "pinned_order": 0,
                "cta_url": None,
                "status": "published",
                "author_name": "SWU MKT Career & Venture Team",
                "author_faculty_ids": [],
                "published_at": now,
                "created_at": now,
                "updated_at": now,
            }
            await db.cms_posts.insert_one(doc)
            inserted += 1
        else:
            existing_tags = list(existing.get("tags") or [])
            if "if-layoff" not in existing_tags and "deleted_at" not in existing:
                existing_tags.append("if-layoff")
                await db.cms_posts.update_one(
                    {"id": existing["id"]},
                    {"$set": {"tags": existing_tags, "updated_at": now}},
                )
                updated += 1
            else:
                skipped += 1

    if inserted or updated:
        invalidate_prefix("get_cms_routes.<locals>.")
        invalidate_prefix("get_share_routes.<locals>.")

    return {"inserted": inserted, "updated": updated, "skipped": skipped}


# ---------------------------------------------------------------------------
# Request Models
# ---------------------------------------------------------------------------

class ServiceItem(BaseModel):
    id: str = Field(min_length=1, max_length=60)
    badge: str = "SERVICE"
    title: str = Field(min_length=1, max_length=160)
    desc: str = ""
    price_label: str = ""
    status: str = "open"  # open | waitlist | free
    cta_label: str = "สนใจบริการนี้ →"
    cta_action: str = "lead"  # lead | link
    cta_url: str = "#layoff-lead-form"


class LayoffConfigUpdate(BaseModel):
    portal_name: Optional[str] = None
    eyebrow: Optional[str] = None
    hero_title: Optional[str] = None
    hero_accent: Optional[str] = None
    hero_subtitle: Optional[str] = None
    banner_text: Optional[str] = None
    banner_active: Optional[bool] = None
    services: Optional[List[ServiceItem]] = None


class LeadCreateBody(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: Optional[str] = Field(default=None, max_length=160)
    line_id: Optional[str] = Field(default=None, max_length=80)
    phone: Optional[str] = Field(default=None, max_length=40)
    current_role: Optional[str] = Field(default="", max_length=140)
    situation: str = Field(default="preparing", max_length=60)  # preparing | laid_off | pivoting | side_hustle
    goal_path: str = Field(default="own_business", max_length=60)  # career_switch | freelance | own_business | upskill
    interested_service: Optional[str] = Field(default="", max_length=120)
    message: Optional[str] = Field(default="", max_length=2000)
    runway_months: Optional[float] = None
    tenure_years: Optional[float] = None
    severance_days: Optional[int] = None


class LeadPatchBody(BaseModel):
    status: Optional[str] = Field(default=None, pattern="^(new|contacted|converted|archived)$")
    admin_note: Optional[str] = Field(default=None, max_length=1000)


class EpisodePresetBody(BaseModel):
    capex: Optional[float] = None
    unit_label: Optional[str] = Field(default=None, max_length=60)
    price_per_unit: Optional[float] = None
    var_cost_per_unit: Optional[float] = None
    fixed_monthly: Optional[float] = None
    units_per_day: Optional[float] = None
    work_days_month: Optional[int] = Field(default=None, ge=1, le=31)
    benchmark_note: Optional[str] = Field(default=None, max_length=500)
    traps: Optional[List[str]] = None


class EpisodeUpsertBody(BaseModel):
    video_id: Optional[str] = Field(default=None, max_length=40)
    youtube_url: Optional[str] = Field(default=None, max_length=400)
    title: Optional[str] = Field(default=None, max_length=240)
    short_title: Optional[str] = Field(default=None, max_length=160)
    category: Optional[str] = Field(default=None, max_length=80)
    duration_label: Optional[str] = Field(default=None, max_length=24)
    published_at: Optional[str] = Field(default=None, max_length=32)
    summary: Optional[str] = Field(default=None, max_length=1000)
    related_path: Optional[str] = Field(default=None, max_length=200)
    related_label: Optional[str] = Field(default=None, max_length=140)
    brand_monitor_industry: Optional[str] = Field(default=None, max_length=80)
    brand_monitor_label: Optional[str] = Field(default=None, max_length=120)
    hidden: Optional[bool] = None
    preset: Optional[EpisodePresetBody] = None


class EpisodeSyncBody(BaseModel):
    youtube_url: Optional[str] = Field(default=None, max_length=400)
    category: Optional[str] = Field(default=None, max_length=80)
    capex: Optional[float] = None
    unit_label: Optional[str] = Field(default=None, max_length=60)


# ---------------------------------------------------------------------------
# Router Factory
# ---------------------------------------------------------------------------

def get_layoff_portal_routes(db, get_current_user, get_current_user_optional) -> APIRouter:
    router = APIRouter(prefix="/layoff-portal", tags=["layoff-portal"])

    def _require_admin(user: Any) -> None:
        if not _is_admin_or_key(user):
            raise HTTPException(403, "Admin or cms.settings.write API key required")

    @router.get("/config")
    async def get_portal_config():
        stored = await db.layoff_portal_config.find_one({"key": "main"}, {"_id": 0}) or {}
        cfg = {**copy.deepcopy(DEFAULT_LAYOFF_CONFIG), **{k: v for k, v in stored.items() if v is not None}}
        tagged_count = await db.cms_posts.count_documents({
            "status": "published",
            "deleted_at": {"$exists": False},
            "tags": "if-layoff",
        })
        video_count = await db.cms_posts.count_documents({
            "status": "published",
            "deleted_at": {"$exists": False},
            "type": "video",
        })
        episodes = await _load_episodes_from_db(db)
        cfg["youtube_channel"] = NA_THAM_MAI_CHANNEL
        cfg["last_synced_at"] = _RSS_SYNC_STATE.get("last_synced_at")
        cfg["stats"] = {
            "tagged_posts": tagged_count,
            "video_lessons": video_count,
            "episodes_count": len(episodes),
        }
        return cfg

    @router.put("/config")
    async def update_portal_config(body: LayoffConfigUpdate, current_user=Depends(get_current_user)):
        _require_admin(current_user)
        upd: Dict[str, Any] = {"key": "main", "updated_at": _now_iso()}
        data = body.model_dump(exclude_unset=True)
        if "services" in data and data["services"] is not None:
            upd["services"] = [s.model_dump() for s in body.services]
            data.pop("services", None)
        upd.update(data)
        await db.layoff_portal_config.update_one({"key": "main"}, {"$set": upd}, upsert=True)
        stored = await db.layoff_portal_config.find_one({"key": "main"}, {"_id": 0}) or {}
        return {**copy.deepcopy(DEFAULT_LAYOFF_CONFIG), **stored}

    @router.get("/content")
    async def get_portal_content():
        tagged = await db.cms_posts.find(
            {
                "status": "published",
                "deleted_at": {"$exists": False},
                "tags": "if-layoff",
            },
            {"_id": 0, "body_md": 0},
        ).sort("published_at", -1).limit(50).to_list(50)

        recommended_videos = await db.cms_posts.find(
            {
                "status": "published",
                "deleted_at": {"$exists": False},
                "type": "video",
            },
            {"_id": 0, "body_md": 0},
        ).sort("published_at", -1).limit(6).to_list(6)

        pillar = await db.cms_posts.find_one(
            {
                "slug": {"$in": ["sme-marketing-playbook", "marketing"]},
                "status": "published",
                "deleted_at": {"$exists": False},
            },
            {"_id": 0, "body_md": 0},
        )
        episodes = await _load_episodes_from_db(db)
        return {
            "youtube_channel": NA_THAM_MAI_CHANNEL,
            "episodes": episodes,
            "last_synced_at": _RSS_SYNC_STATE.get("last_synced_at"),
            "articles": tagged,
            "recommended_videos": recommended_videos,
            "starter_pillar": pillar,
        }

    @router.get("/episodes")
    async def list_episodes(
        include_hidden: bool = Query(default=False),
        current_user=Depends(get_current_user_optional),
    ):
        can_see_hidden = bool(include_hidden and current_user is not None and _is_admin_or_key(current_user))
        items = await _load_episodes_from_db(db, include_hidden=can_see_hidden, auto_sync=True)
        return {
            "channel": NA_THAM_MAI_CHANNEL,
            "items": items,
            "total": len(items),
            "last_synced_at": _RSS_SYNC_STATE.get("last_synced_at"),
        }

    @router.post("/episodes/sync")
    async def sync_episodes(
        body: Optional[EpisodeSyncBody] = None,
        current_user=Depends(get_current_user),
    ):
        _require_admin(current_user)
        if await db.na_tham_mai_episodes.count_documents({}) == 0:
            await seed_na_tham_mai_episodes(db)

        if body and body.youtube_url and body.youtube_url.strip():
            vid = _extract_youtube_id(body.youtube_url)
            if not vid:
                raise HTTPException(422, "ลิงก์ YouTube ไม่ถูกต้อง กรุณาวาง URL ของคลิปหรือ Video ID 11 ตัวอักษร")
            existing = await db.na_tham_mai_episodes.find_one({"video_id": vid}, {"_id": 0})
            if existing:
                if existing.get("hidden"):
                    await db.na_tham_mai_episodes.update_one(
                        {"video_id": vid},
                        {"$set": {"hidden": False, "updated_at": _now_iso()}},
                    )
                    existing = await db.na_tham_mai_episodes.find_one({"video_id": vid}, {"_id": 0})
                return {"ok": True, "created": False, "episode": existing, "message": "คลิปนี้มีอยู่ในระบบแล้ว (อัปเดตแสดงผลให้เรียบร้อย)"}

            title = f"ตอนใหม่จาก @น่าทำไหม ({vid})"
            try:
                oe = await asyncio.to_thread(_fetch_oembed_sync, vid)
                if oe.get("title"):
                    title = str(oe["title"]).strip()
            except Exception:
                pass
            meta = _infer_episode_metadata(title, title, vid)
            if body.category:
                meta["category"] = body.category.strip()
            if body.capex is not None:
                meta["preset"]["capex"] = float(body.capex)
            if body.unit_label:
                meta["preset"]["unit_label"] = body.unit_label.strip()
            now_iso = _now_iso()
            doc = {
                "video_id": vid,
                "title": title,
                "duration_sec": None,
                "duration_label": "YouTube",
                "published_at": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
                **meta,
                "order_index": -2000,
                "hidden": False,
                "manually_edited": True,
                "source": "youtube_import",
                "created_at": now_iso,
                "updated_at": now_iso,
            }
            await db.na_tham_mai_episodes.insert_one(doc)
            saved = await db.na_tham_mai_episodes.find_one({"video_id": vid}, {"_id": 0})
            return {"ok": True, "created": True, "episode": saved, "message": f"นำเข้าคลิป \"{saved.get('short_title')}\" สำเร็จ"}

        rss_res = await _sync_youtube_rss_into_db(db, force=True)
        items = await _load_episodes_from_db(db, include_hidden=True, auto_sync=False)
        return {"ok": True, "sync": rss_res, "total": len(items), "items": items}

    @router.post("/episodes")
    async def upsert_episode(body: EpisodeUpsertBody, current_user=Depends(get_current_user)):
        _require_admin(current_user)
        vid = _extract_youtube_id(body.video_id or body.youtube_url or "")
        if not vid:
            raise HTTPException(422, "กรุณาระบุ video_id หรือ youtube_url ที่ถูกต้อง")
        existing = await db.na_tham_mai_episodes.find_one({"video_id": vid}, {"_id": 0})
        now_iso = _now_iso()
        if existing:
            return await patch_or_put_episode(vid, body, current_user)
        title = (body.title or body.short_title or f"ตอนใหม่ ({vid})").strip()
        meta = _infer_episode_metadata(title, body.summary or title, vid)
        if body.short_title:
            meta["short_title"] = body.short_title.strip()
        if body.category:
            meta["category"] = body.category.strip()
        if body.summary:
            meta["summary"] = body.summary.strip()
        if body.brand_monitor_industry:
            meta["brand_monitor_industry"] = body.brand_monitor_industry.strip()
        if body.brand_monitor_label:
            meta["brand_monitor_label"] = body.brand_monitor_label.strip()
        if body.preset:
            meta["preset"] = {**meta["preset"], **{k: v for k, v in body.preset.model_dump(exclude_unset=True).items() if v is not None}}
        doc = {
            "video_id": vid,
            "title": title,
            "duration_sec": None,
            "duration_label": (body.duration_label or "YouTube").strip(),
            "published_at": (body.published_at or datetime.now(timezone.utc).strftime("%Y-%m-%d")).strip(),
            **meta,
            "order_index": -2000,
            "hidden": bool(body.hidden) if body.hidden is not None else False,
            "manually_edited": True,
            "source": "manual",
            "created_at": now_iso,
            "updated_at": now_iso,
        }
        await db.na_tham_mai_episodes.insert_one(doc)
        return await db.na_tham_mai_episodes.find_one({"video_id": vid}, {"_id": 0})

    @router.put("/episodes/{video_id}")
    async def patch_or_put_episode(video_id: str, body: EpisodeUpsertBody, current_user=Depends(get_current_user)):
        _require_admin(current_user)
        if await db.na_tham_mai_episodes.count_documents({}) == 0:
            await seed_na_tham_mai_episodes(db)
        existing = await db.na_tham_mai_episodes.find_one({"video_id": video_id}, {"_id": 0})
        if not existing:
            raise HTTPException(404, "Episode not found")
        upd: Dict[str, Any] = {"updated_at": _now_iso(), "manually_edited": True}
        data = body.model_dump(exclude_unset=True)
        data.pop("video_id", None)
        data.pop("youtube_url", None)
        preset_upd = data.pop("preset", None)
        if preset_upd is not None:
            merged_preset = dict(existing.get("preset") or {})
            for pk, pv in preset_upd.items():
                if pv is not None:
                    merged_preset[pk] = pv
            upd["preset"] = merged_preset
        for k, v in data.items():
            if v is not None:
                upd[k] = v.strip() if isinstance(v, str) else v
        ind = upd.get("brand_monitor_industry") or existing.get("brand_monitor_industry")
        stitle = upd.get("short_title") or existing.get("short_title") or existing.get("title") or ""
        if ind:
            upd["secondary_path"] = f"/brand-monitor?industry={urllib.parse.quote(ind)}&from=na-tham-mai&ep={urllib.parse.quote(video_id)}&title={urllib.parse.quote(stitle)}"
            lbl = upd.get("brand_monitor_label") or existing.get("brand_monitor_label")
            if lbl:
                upd["secondary_label"] = f"ส่องคู่แข่ง: {lbl} (Brand Monitor)"
        await db.na_tham_mai_episodes.update_one({"video_id": video_id}, {"$set": upd})
        return await db.na_tham_mai_episodes.find_one({"video_id": video_id}, {"_id": 0})

    @router.delete("/episodes/{video_id}")
    async def delete_or_hide_episode(
        video_id: str,
        hard: bool = Query(default=False),
        current_user=Depends(get_current_user),
    ):
        _require_admin(current_user)
        if hard:
            res = await db.na_tham_mai_episodes.delete_one({"video_id": video_id})
            if res.deleted_count == 0:
                raise HTTPException(404, "Episode not found")
            return {"ok": True, "video_id": video_id, "deleted": True}
        res = await db.na_tham_mai_episodes.update_one(
            {"video_id": video_id},
            {"$set": {"hidden": True, "manually_edited": True, "updated_at": _now_iso()}},
        )
        if res.matched_count == 0:
            raise HTTPException(404, "Episode not found")
        return {"ok": True, "video_id": video_id, "hidden": True}

    @router.post("/leads")
    async def submit_lead(body: LeadCreateBody):
        has_contact = any((v or "").strip() for v in (body.email, body.line_id, body.phone))
        if not has_contact:
            raise HTTPException(422, "กรุณาระบุช่องทางติดต่ออย่างน้อย 1 ช่องทาง (อีเมล, LINE ID หรือเบอร์โทร)")

        doc = {
            "id": str(uuid.uuid4()),
            "name": body.name.strip(),
            "email": (body.email or "").strip(),
            "line_id": (body.line_id or "").strip(),
            "phone": (body.phone or "").strip(),
            "current_role": (body.current_role or "").strip(),
            "situation": body.situation,
            "goal_path": body.goal_path,
            "interested_service": (body.interested_service or "").strip(),
            "message": (body.message or "").strip(),
            "runway_months": body.runway_months,
            "tenure_years": body.tenure_years,
            "severance_days": body.severance_days,
            "status": "new",
            "admin_note": "",
            "created_at": _now_iso(),
            "updated_at": _now_iso(),
        }
        await db.layoff_leads.insert_one(dict(doc))
        doc.pop("_id", None)
        return {
            "ok": True,
            "id": doc["id"],
            "lead": doc,
            "message": "บันทึกข้อมูลเรียบร้อย — ทีม SWU MKT จะติดต่อกลับตามช่องทางที่คุณระบุไว้",
        }

    @router.get("/leads")
    async def list_leads(
        status: Optional[str] = None,
        format: Optional[str] = Query(default=None),
        limit: int = Query(default=100, ge=1, le=500),
        current_user=Depends(get_current_user),
    ):
        _require_admin(current_user)
        q: Dict[str, Any] = {}
        if status:
            q["status"] = status
        rows = await db.layoff_leads.find(q, {"_id": 0}).sort("created_at", -1).limit(limit).to_list(limit)

        if format == "csv":
            buf = io.StringIO()
            cols = [
                "id", "created_at", "status", "name", "email", "line_id", "phone",
                "current_role", "situation", "goal_path", "interested_service",
                "runway_months", "tenure_years", "severance_days", "message", "admin_note",
            ]
            writer = csv.DictWriter(buf, fieldnames=cols)
            writer.writeheader()
            for r in rows:
                writer.writerow({c: r.get(c, "") for c in cols})
            return Response(
                content="\ufeff" + buf.getvalue(),
                media_type="text/csv; charset=utf-8",
                headers={"Content-Disposition": 'attachment; filename="layoff_leads.csv"'},
            )

        return {"items": rows, "total": len(rows)}

    @router.patch("/leads/{lead_id}")
    async def patch_lead(lead_id: str, body: LeadPatchBody, current_user=Depends(get_current_user)):
        _require_admin(current_user)
        upd: Dict[str, Any] = {"updated_at": _now_iso()}
        if body.status is not None:
            upd["status"] = body.status
        if body.admin_note is not None:
            upd["admin_note"] = body.admin_note.strip()
        res = await db.layoff_leads.update_one({"id": lead_id}, {"$set": upd})
        if res.matched_count == 0:
            raise HTTPException(404, "Lead not found")
        return await db.layoff_leads.find_one({"id": lead_id}, {"_id": 0})

    @router.delete("/leads/{lead_id}")
    async def delete_lead(lead_id: str, current_user=Depends(get_current_user)):
        _require_admin(current_user)
        res = await db.layoff_leads.delete_one({"id": lead_id})
        if res.deleted_count == 0:
            raise HTTPException(404, "Lead not found")
        return {"ok": True, "id": lead_id}

    return router
