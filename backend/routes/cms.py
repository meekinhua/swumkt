"""
CMS — Content Management for SWU MKT Marketing Research Platform
================================================================
Manages: Article, Insight, Case Story posts.
Sources: Brand Equity studies + Conjoint studies + cross-referenced CMS posts.
AI: Gemini 2.5 Flash (text/summary/translate) + Gemini Nano Banana (image gen).
Auth: Admin only (instructor role not formalised in UserRole).
Soft delete via `deleted_at`.
"""

import os
import uuid
import json
import asyncio
import logging
import base64
from pathlib import Path
from datetime import datetime, timezone
from typing import List, Optional, Dict, Any, Literal

from fastapi import APIRouter, HTTPException, Depends
from pydantic import BaseModel, Field

from lib.ttl_cache import async_ttl_cache, invalidate_prefix
from lib import llm_policy
from lib import external_prompts as ext
from lib.inline_media import externalize, externalize_many, rehydrate

cms_router = APIRouter(prefix="/cms", tags=["CMS"])

# ============ MODELS ============

POST_TYPES = ["article", "video", "insight", "case_story", "announcement"]
PROMPT_SCOPES = ["text", "image", "summary", "translate"]


class SourceRef(BaseModel):
    type: Literal["be_study", "conjoint_study", "cms_post"]
    id: str
    title: Optional[str] = None


class CmsPostCreate(BaseModel):
    type: Literal["article", "video", "insight", "case_story", "announcement"] = "article"
    title: str
    title_en: Optional[str] = None
    slug: Optional[str] = None
    category: Optional[str] = None
    track: Optional[Literal["academic", "practical", "both"]] = None
    excerpt: Optional[str] = None
    body_md: Optional[str] = ""
    cover_image: Optional[str] = None  # base64 data URL
    cover_caption: Optional[str] = None
    read_min: Optional[int] = 5
    video_url: Optional[str] = None
    video_duration: Optional[str] = None
    related_tool: Optional[str] = None
    seo_title: Optional[str] = None
    seo_description: Optional[str] = None
    seo_keywords: Optional[List[str]] = None
    same_as: Optional[List[str]] = None
    citations: Optional[List[str]] = None
    tags: Optional[List[str]] = []
    source_refs: Optional[List[SourceRef]] = []
    generation_meta: Optional[Dict[str, Any]] = None
    # Announcement-specific (also usable on any post type, but ignored by Learn UI)
    media: Optional[List["SlideMediaItem"]] = []          # multi-image + YouTube
    pinned_to_home: Optional[bool] = False                # surface on HomePage hero
    pinned_order: Optional[int] = 0                       # sort within pinned
    cta_url: Optional[str] = None                         # destination link (overrides default /learn/{slug})
    hero_title_lines: Optional[List[str]] = None          # 1-2 short lines shown in homepage hero (overrides title)
    hero_accent_idx: Optional[int] = 1                    # which hero line gets italic-accent red (0 or 1)
    # Lecturers who wrote it (faculty ids). Drives the byline link to their
    # profile, the article list on that profile, and the Person in JSON-LD.
    author_faculty_ids: Optional[List[str]] = []


class CmsPostUpdate(BaseModel):
    title: Optional[str] = None
    title_en: Optional[str] = None
    slug: Optional[str] = None
    category: Optional[str] = None
    track: Optional[Literal["academic", "practical", "both"]] = None
    excerpt: Optional[str] = None
    body_md: Optional[str] = None
    cover_image: Optional[str] = None
    cover_caption: Optional[str] = None
    read_min: Optional[int] = None
    video_url: Optional[str] = None
    video_duration: Optional[str] = None
    related_tool: Optional[str] = None
    seo_title: Optional[str] = None
    seo_description: Optional[str] = None
    seo_keywords: Optional[List[str]] = None
    same_as: Optional[List[str]] = None
    citations: Optional[List[str]] = None
    tags: Optional[List[str]] = None
    source_refs: Optional[List[SourceRef]] = None
    status: Optional[Literal["draft", "published"]] = None
    media: Optional[List["SlideMediaItem"]] = None
    pinned_to_home: Optional[bool] = None
    pinned_order: Optional[int] = None
    cta_url: Optional[str] = None
    hero_title_lines: Optional[List[str]] = None
    hero_accent_idx: Optional[int] = None
    # The byline used to be stamped from whoever was logged in at creation and
    # could never change; an article written by a lecturer and entered by an
    # admin credited the admin forever.
    author_faculty_ids: Optional[List[str]] = None
    author_name: Optional[str] = None


class PromptTemplateCreate(BaseModel):
    name: str
    description: Optional[str] = ""
    scope: Literal["text", "image", "summary", "translate"]
    post_type: Optional[Literal["article", "video", "insight", "case_story", "announcement"]] = None
    template: str  # use {placeholders}
    is_default: Optional[bool] = False


class PromptTemplateUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    template: Optional[str] = None
    is_default: Optional[bool] = None


class AITextRequest(BaseModel):
    base_prompt: str  # template text already filled by client OR raw prompt
    extra_prompt: Optional[str] = ""
    sources: Optional[List[SourceRef]] = []
    target_lang: Optional[Literal["th", "en", "auto"]] = "th"


class AIFullRequest(BaseModel):
    """One-shot generation: AI fills in title, body, hero short headline, excerpt all at once
    based on a user-provided description (and optional sources / template hint)."""
    description: str  # user's raw idea/brief — primary input
    post_type: Optional[Literal["article", "video", "insight", "case_story", "announcement"]] = "announcement"
    category: Optional[str] = None  # hint for category-aware template selection
    base_prompt: Optional[str] = ""  # template body (already filled)
    sources: Optional[List[SourceRef]] = []


class AIImageRequest(BaseModel):
    prompt: str
    style: Optional[str] = "editorial photograph, marketing magazine, modern Thai context"
    aspect: Optional[Literal["16:9", "1:1", "4:3", "9:16"]] = "16:9"


class AISummarizeRequest(BaseModel):
    sources: List[SourceRef]
    extra_prompt: Optional[str] = ""


class AITranslateRequest(BaseModel):
    text: str
    to: Literal["th", "en"]


# ============ LANDING PAGE MODELS ============

class SlideMediaItem(BaseModel):
    """A single media item attached to a hero slide.
    kind=`image` → src is URL (https://) or data: URI
    kind=`youtube` → src is YouTube URL or video id (we extract id at render)
    """
    kind: Literal["image", "youtube"] = "image"
    src: str
    alt: Optional[str] = ""
    caption: Optional[str] = ""


class LandingSlide(BaseModel):
    eyebrow: str
    heroPre: List[str]
    heroAccentIdx: int = 1
    lede: str
    mantra: List[str]
    mantraAccentIdx: int = 1
    image: str = ""  # legacy — single image fallback when `media` is empty
    imageAlt: Optional[str] = ""
    imageCaption: Optional[str] = ""
    media: List[SlideMediaItem] = []  # NEW — multi-image + YouTube; takes precedence over `image`
    cta_url: Optional[str] = None     # NEW — clickable destination for the whole slide (internal path or external URL)


class LandingTool(BaseModel):
    tag: str
    t: str  # title
    s: str  # subtitle/description
    p: str  # path


class LandingSection(BaseModel):
    eyebrow: Optional[str] = ""
    heading: Optional[str] = ""
    accent: Optional[str] = ""
    lede: Optional[str] = ""
    cta_label: Optional[str] = ""
    cta_path: Optional[str] = ""


class FeaturedConfig(BaseModel):
    mode: Literal["auto", "random", "fixed"] = "auto"
    count: int = 4
    ids: List[str] = []  # slugs for articles, study_ids for brands


class EditorPickConfig(BaseModel):
    enabled: bool = False
    study_id: Optional[str] = None       # BE study_id or CJ study_id
    study_method: Optional[Literal["brand_equity", "conjoint"]] = None
    headline: Optional[str] = None       # custom title; if blank use the study name
    subhead: Optional[str] = None        # short editorial blurb
    image_base64: Optional[str] = None   # uploaded or AI-gen image (no data: prefix)
    image_mime: Optional[str] = None     # e.g. image/png
    image_url: Optional[str] = None      # alt: http URL


class LandingDoc(BaseModel):
    slides: List[LandingSlide]
    tools: List[LandingTool]
    knowledge_hub: LandingSection
    about_band: LandingSection
    rotation_ms: Optional[int] = 5500
    featured_articles: Optional[FeaturedConfig] = None
    featured_brands: Optional[FeaturedConfig] = None
    showcase_editor_pick: Optional[EditorPickConfig] = None


# Default landing content — mirrors current HomePage.jsx hardcoded values.
DEFAULT_LANDING: Dict[str, Any] = {
    "key": "home",
    "rotation_ms": 5500,
    "slides": [
        {
            "eyebrow": "Consumer Foresight Lab · SWU MKT",
            "heroPre": ["เห็นในสิ่งที่ตลาด", "ยังมองไม่เห็น"],
            "heroAccentIdx": 1,
            "lede": "แพลตฟอร์มวิจัยตลาดของสาขาการตลาด มศว. — ใช้ data, AI และทฤษฎีการตลาดสากล เพื่อเห็นพฤติกรรมและความต้องการของผู้บริโภค ก่อนที่ตลาดจะส่งสัญญาณ",
            "mantra": ["วิจัย", "เห็นก่อน", "ชนะก่อน"],
            "mantraAccentIdx": 1,
            "image": "https://images.unsplash.com/photo-1508009603885-50cf7c579365?crop=entropy&cs=srgb&fm=jpg&q=85&w=900",
            "imageAlt": "Bangkok night street — Thai consumer pulse",
            "imageCaption": "● BANGKOK PULSE · LIVE",
        },
        {
            "eyebrow": "Consumer Insight Studio · SWU MKT",
            "heroPre": ["อ่านใจ", "ผู้บริโภค", "ก่อนใคร"],
            "heroAccentIdx": 2,
            "lede": "อ่านความรู้สึก ความต้องการ และเหตุผลที่ลูกค้าเลือกแบรนด์ — ด้วยเครื่องมือมาตรฐานวิชาการที่นักการตลาดจริงใช้อยู่",
            "mantra": ["เห็น", "เข้าใจ", "นำตลาด"],
            "mantraAccentIdx": 2,
            "image": "https://images.unsplash.com/photo-1556560984-36a7ec2ba544?crop=entropy&cs=srgb&fm=jpg&q=85&w=900",
            "imageAlt": "Modern Thai marketing student — consumer of tomorrow",
            "imageCaption": "● FIELD RESEARCH · 2026",
        },
        {
            "eyebrow": "Marketing Intelligence · มศว.",
            "heroPre": ["รู้ก่อนตลาด", "หนึ่งก้าว"],
            "heroAccentIdx": 1,
            "lede": "Insight ที่เร็วกว่าเทรนด์ — งานวิจัยจริงจากสาขาการตลาด มศว. ที่นำสิ่งที่ลูกค้าจะชอบ มาบอกคุณก่อนคู่แข่ง",
            "mantra": ["Insight", "ที่เร็ว", "กว่าเทรนด์"],
            "mantraAccentIdx": 1,
            "image": "https://images.pexels.com/photos/4350061/pexels-photo-4350061.jpeg?auto=compress&cs=tinysrgb&w=900",
            "imageAlt": "Asian marketing team collaborating in modern cafe",
            "imageCaption": "● TEAM SYNC · MKT LAB",
        },
    ],
    "tools": [
        {"tag": "SECONDARY DATA · LIVE", "t": "Brand Image Monitor", "s": "ส่องภาพลักษณ์แบรนด์เทียบคู่แข่งในอุตสาหกรรมจากข้อมูลข่าว การค้นหา และ Wikipedia — ไม่ต้องเก็บแบบสอบถาม", "p": "/brand-monitor"},
        {"tag": "BRAND", "t": "Brand Health Check", "s": "วัด Brand Equity ตามกรอบ Aaker — Awareness · Quality · Identity · Loyalty อ่านสุขภาพแบรนด์ก่อนคู่แข่งจะรู้ตัว", "p": "/brand-equity"},
        {"tag": "RESEARCH", "t": "Conjoint Analysis", "s": "Choice-Based Conjoint + D-Optimal — รู้ว่าลูกค้ายอมแลกอะไรเพื่ออะไร ก่อนปล่อยสินค้าจริง", "p": "/market-research/conjoint-analysis"},
        {"tag": "CX", "t": "Customer Journey", "s": "แผนที่ touchpoint และ pain point — เห็นจุดที่ลูกค้าจะหลุดมือ ก่อนที่ยอดจะตก", "p": "/market-research/customer-journey"},
        {"tag": "PSYCH", "t": "Customer Perception", "s": "Perceptual Map + Sentiment AI — อ่านภาพแบรนด์ในหัวลูกค้า ก่อนที่ตลาดจะให้คำตอบ", "p": "/market-research/customer-perception"},
        {"tag": "PSYCH", "t": "Customer Behavior", "s": "EBM Decision-process analytics — เห็นว่าลูกค้าตัดสินใจซื้อยังไง ตั้งแต่ search ถึง post-purchase", "p": "/market-research/customer-behavior"},
        {"tag": "TOOL", "t": "Survey Builder", "s": "ออกแบบแบบสอบถาม AI-assisted — ถามคำถามที่ใช่ ได้ insight ที่จริง", "p": "/surveys/create"},
        {"tag": "LEARN", "t": "Content Hub", "s": "ฐานความรู้การตลาด — อ่านเทรนด์ก่อนคนอื่น เชื่อมทฤษฎีกับเครื่องมือจริง", "p": "/learn"},
        {"tag": "WORKFLOW", "t": "Kanban Projects", "s": "จัดการทีมวิจัย — board, sprint, และ research log สำหรับ insight ที่ส่งทันเวลา", "p": "/projects"},
    ],
    "knowledge_hub": {
        "eyebrow": "● Knowledge Hub",
        "heading": "อ่านเทรนด์",
        "accent": "ก่อนคนอื่น",
        "lede": "บทความวิชาการเขียนโดย SWU Marketing Research Team — เชื่อมทฤษฎีคลาสสิก (Aaker · Kotler · Trout & Ries) เข้ากับเครื่องมือจริง เพื่อให้คุณเห็นจังหวะของผู้บริโภคก่อนตลาดจะส่งสัญญาณ",
        "cta_label": "อ่านทั้งหมด →",
        "cta_path": "/learn",
    },
    "about_band": {
        "eyebrow": "About SWU MKT",
        "heading": "",
        "accent": "",
        "lede": "สาขาการตลาด มหาวิทยาลัยศรีนครินทรวิโรฒ — ผลิตงานวิจัยและบุคลากรการตลาดระดับประเทศมา 50 ปี เปิดแพลตฟอร์มนี้เพื่อให้ทุกแบรนด์เข้าถึง insight ที่อ่านใจลูกค้าได้ก่อนคู่แข่ง",
        "cta_label": "อ่านเรื่องเรา →",
        "cta_path": "/about/swu-marketing",
    },
    "featured_articles": {"mode": "auto", "count": 6, "ids": []},
    "featured_brands": {"mode": "auto", "count": 5, "ids": []},
    "showcase_editor_pick": {
        "enabled": False,
        "study_id": None,
        "study_method": None,
        "headline": None,
        "subhead": None,
        "image_base64": None,
        "image_mime": None,
        "image_url": None,
    },
}


# ============ DEFAULT PROMPT TEMPLATES (seeded on first read) ============

DEFAULT_TEMPLATES = [
    {
        "id": "default-article-text",
        "name": "บทความวิจัยตลาด (Default)",
        "description": "เขียนบทความเชิงลึก จาก study + insight",
        "scope": "text",
        "post_type": "article",
        "template": (
            "คุณคือนักวิจัยตลาดมืออาชีพของ SWU Marketing Research Lab.\n"
            "เขียนบทความวิชาการที่อ่านง่าย ความยาว 600-900 คำ ในหัวข้อ '{title}'.\n"
            "Tone: เห็นก่อน · อ่านใจก่อน · นำตลาด (avoid 'transparent/เปิดเผย').\n"
            "ใช้ข้อมูลจาก source ที่แนบมาเพื่ออ้างอิง (อย่าแต่งตัวเลข).\n"
            "โครงสร้าง: hook → consumer insight → ทฤษฎีอ้างอิง (Aaker/Kotler) → "
            "ตัวเลขสำคัญ → ข้อเสนอแนะการตลาด.\n"
            "ภาษา: ไทยเป็นหลัก, ใช้ศัพท์ EN ตามจริง.\n"
            "Output ในรูปแบบ Markdown."
        ),
        "is_default": True,
    },
    {
        "id": "default-insight-text",
        "name": "Insight Post สั้น (Default)",
        "description": "Post สั้นๆ 150-250 คำ สำหรับ feed",
        "scope": "text",
        "post_type": "insight",
        "template": (
            "เขียน Insight Post สั้นๆ 150-250 คำ จาก data ที่แนบมา.\n"
            "หัวข้อ: '{title}'.\n"
            "Tone: เก่ง, มั่นใจ, อ่านใจตลาด, ไม่ยาวเกินไป.\n"
            "เริ่มด้วย key finding ที่น่าตกใจ → อธิบายเหตุผล → ส่งสัญญาณให้นักการตลาด.\n"
            "Output Markdown."
        ),
        "is_default": True,
    },
    {
        "id": "default-case-text",
        "name": "Case Story (Default)",
        "description": "เล่า case study ของแบรนด์",
        "scope": "text",
        "post_type": "case_story",
        "template": (
            "เล่า Case Story ของแบรนด์ในรูปแบบ storytelling.\n"
            "หัวข้อ: '{title}'.\n"
            "โครงสร้าง: บริบท → ปัญหา → วิธีวิจัย → ผลลัพธ์ → บทเรียน.\n"
            "ความยาว 500-800 คำ. ใช้ตัวเลขและคำพูดจริงจาก source ที่แนบ.\n"
            "Tone: น่าอ่าน, เป็นมิตร, แต่ลึกเชิงวิชาการ. Output Markdown."
        ),
        "is_default": True,
    },
    # ============ Announcement templates ============
    {
        "id": "default-announce-activity",
        "name": "ประชาสัมพันธ์ · กิจกรรมนิสิต (Default)",
        "description": "เขียนข่าวประชาสัมพันธ์กิจกรรมนิสิต (เช่น สัมมนา, ทริป, workshop)",
        "scope": "text",
        "post_type": "announcement",
        "template": (
            "คุณคือฝ่ายประชาสัมพันธ์ของสาขาการตลาด มศว (SWU MKT).\n"
            "เขียนข่าวประชาสัมพันธ์ \"กิจกรรมนิสิต\" หัวข้อ '{title}' ความยาว 250-400 คำ.\n"
            "Tone: เป็นทางการแต่อบอุ่น, ภูมิใจในศักยภาพนิสิต, ชวนติดตาม.\n"
            "โครงสร้าง:\n"
            "1) ย่อหน้านำ — กิจกรรมอะไร ใครจัด ที่ไหน เมื่อไหร่\n"
            "2) วัตถุประสงค์และความสำคัญของกิจกรรม\n"
            "3) กิจกรรมเด่น/วิทยากร/ไฮไลต์\n"
            "4) ใครได้ประโยชน์/กลุ่มเป้าหมาย\n"
            "5) ปิดท้าย — เชิญชวน, ช่องทางลงทะเบียน, ติดตามเพิ่มเติม\n"
            "ใช้ภาษาไทยเป็นหลัก, ระบุวันเวลา/สถานที่ให้ชัด, ใส่ #hashtag ที่เกี่ยวข้องตอนท้าย.\n"
            "Output Markdown."
        ),
        "is_default": True,
    },
    {
        "id": "default-announce-contest",
        "name": "ประชาสัมพันธ์ · การประกวดของนิสิต",
        "description": "เขียนข่าวประกวด/แข่งขัน/ผลรางวัล",
        "scope": "text",
        "post_type": "announcement",
        "template": (
            "คุณคือฝ่ายประชาสัมพันธ์ของสาขาการตลาด มศว (SWU MKT).\n"
            "เขียนข่าวประชาสัมพันธ์ \"การประกวด/แข่งขันของนิสิต\" หัวข้อ '{title}' ความยาว 250-400 คำ.\n"
            "Tone: ภูมิใจ เชิดชู สร้างแรงบันดาลใจ.\n"
            "โครงสร้าง:\n"
            "1) ย่อหน้านำ — การประกวดอะไร จัดโดยใคร ระดับใด (มหาวิทยาลัย/ประเทศ/นานาชาติ)\n"
            "2) โจทย์/หัวข้อการแข่งขัน, เกณฑ์การตัดสิน\n"
            "3) ทีม/นิสิตที่เข้าร่วม (ชื่อ-นามสกุล, ชั้นปี, อาจารย์ที่ปรึกษา)\n"
            "4) ผลงาน/ไอเดียเด่นที่นำเสนอ\n"
            "5) ผลรางวัล (ถ้าได้รับ) + ความรู้สึก/บทเรียน\n"
            "6) ปิดท้าย — ชื่นชม, ลิงก์ดูผลงาน/รายละเอียดเพิ่มเติม\n"
            "ระบุวันเวลา/สถานที่/รางวัลให้ชัด, ใส่ #hashtag เกี่ยวข้องท้ายเรื่อง.\n"
            "Output Markdown."
        ),
        "is_default": False,
    },
    {
        "id": "default-announce-project",
        "name": "ประชาสัมพันธ์ · โครงงานนิสิต",
        "description": "เขียนประชาสัมพันธ์โครงงาน/ผลงานวิจัยของนิสิต",
        "scope": "text",
        "post_type": "announcement",
        "template": (
            "คุณคือฝ่ายประชาสัมพันธ์ของสาขาการตลาด มศว (SWU MKT).\n"
            "เขียนประชาสัมพันธ์ \"โครงงาน/ผลงานวิจัยนิสิต\" หัวข้อ '{title}' ความยาว 300-500 คำ.\n"
            "Tone: วิชาการแต่เข้าถึงง่าย, เน้น insight ที่นิสิตค้นพบ.\n"
            "โครงสร้าง:\n"
            "1) ย่อหน้านำ — โครงงานชื่ออะไร ทำโดยนิสิตชั้นปีไหน อาจารย์ที่ปรึกษา\n"
            "2) ที่มา/ปัญหาวิจัย ที่กระตุ้นให้ทำโครงงานนี้\n"
            "3) วิธีการวิจัย/กลุ่มเป้าหมาย/เครื่องมือที่ใช้ (เช่น Conjoint, Brand Equity, Survey)\n"
            "4) ผลการวิจัย/ข้อค้นพบสำคัญ (3-5 bullet)\n"
            "5) ประโยชน์ต่อวงการการตลาด/อุตสาหกรรม\n"
            "6) ปิดท้าย — เชิญชวนอ่าน full report/ติดตามผลงานนิสิต\n"
            "ใช้ภาษาไทยเป็นหลัก, ใส่ตัวเลข/สถิติเด่น, ระบุวันที่นำเสนอ.\n"
            "Output Markdown."
        ),
        "is_default": False,
    },
    {
        "id": "default-announce-training",
        "name": "ประชาสัมพันธ์ · การอบรมของนิสิต",
        "description": "เขียนประชาสัมพันธ์งานอบรม/workshop/short course",
        "scope": "text",
        "post_type": "announcement",
        "template": (
            "คุณคือฝ่ายประชาสัมพันธ์ของสาขาการตลาด มศว (SWU MKT).\n"
            "เขียนประชาสัมพันธ์ \"การอบรม/Workshop ของนิสิต\" หัวข้อ '{title}' ความยาว 250-400 คำ.\n"
            "Tone: เชิญชวน เป็นมิตร เน้นประโยชน์ที่จับต้องได้.\n"
            "โครงสร้าง:\n"
            "1) ย่อหน้านำ — อบรมเรื่องอะไร จัดเมื่อไหร่ ใครคือกลุ่มเป้าหมาย\n"
            "2) วิทยากร/ผู้เชี่ยวชาญที่บรรยาย (ตำแหน่ง, ประสบการณ์)\n"
            "3) เนื้อหา/หัวข้อหลักที่จะได้เรียนรู้ (3-5 bullet)\n"
            "4) สิ่งที่ผู้เข้าร่วมจะได้รับ (certificate, ทักษะ, networking)\n"
            "5) วัน-เวลา-สถานที่/รูปแบบ (onsite/online/hybrid)\n"
            "6) ปิดท้าย — ค่าใช้จ่าย (ฟรี/มีค่าใช้จ่าย), ช่องทางลงทะเบียน, deadline\n"
            "ระบุวันเวลา/ลิงก์ลงทะเบียนให้ชัด, ใส่ #hashtag เกี่ยวข้องท้ายเรื่อง.\n"
            "Output Markdown."
        ),
        "is_default": False,
    },
    {
        "id": "default-image",
        "name": "Cover Image (Default)",
        "description": "สร้าง cover image สไตล์ editorial Thai+international",
        "scope": "image",
        "post_type": None,
        "template": (
            "Editorial cover photograph for a Thai marketing research article. "
            "Subject: {title}. Style: modern, magazine-grade, soft natural light, "
            "Thai+international consumer context, no text on image, "
            "shallow depth-of-field, sophisticated color palette of blue, red, off-white."
        ),
        "is_default": True,
    },
    {
        "id": "default-summary",
        "name": "Summarize Source (Default)",
        "description": "สรุป study เป็น bullet 5-7 ข้อ",
        "scope": "summary",
        "post_type": None,
        "template": (
            "สรุปข้อมูล source ต่อไปนี้เป็น bullet 5-7 ข้อ ที่นักการตลาดใช้ตัดสินใจได้ทันที.\n"
            "ระบุตัวเลขสำคัญ, key consumer insight, opportunity. Output Markdown."
        ),
        "is_default": True,
    },
    {
        "id": "default-translate",
        "name": "Translate TH↔EN (Default)",
        "description": "แปลงานเขียนการตลาดอย่างเป็นธรรมชาติ",
        "scope": "translate",
        "post_type": None,
        "template": (
            "Translate the following content to {to}. Keep marketing tone, "
            "preserve numbers and proper nouns, do not add commentary. Output only the translation."
        ),
        "is_default": True,
    },
]


# ============ AI HELPERS ============

# Limit concurrent LLM calls to prevent proxy 502s
_AI_SEM = asyncio.Semaphore(3)


async def _gemini_text(prompt: str, system: str = "You are a senior marketing research writer.") -> str:
    """Call Gemini 2.5 Flash for text. Returns string. Bounded concurrency + 55s timeout."""
    try:
        from emergentintegrations.llm.chat import LlmChat, UserMessage
    except Exception as e:
        logging.error(f"[CMS] emergentintegrations import error: {e}")
        return ""
    api_key = os.environ.get("EMERGENT_LLM_KEY")
    if not api_key:
        return ""

    async def _do():
        chat = LlmChat(
            api_key=api_key,
            session_id=f"cms-{uuid.uuid4().hex[:8]}",
            system_message=system,
        ).with_model("gemini", "gemini-2.5-flash")
        resp = await chat.send_message(UserMessage(text=prompt))
        return resp if isinstance(resp, str) else str(resp)

    try:
        async with _AI_SEM:
            return await asyncio.wait_for(_do(), timeout=55.0)
    except asyncio.TimeoutError:
        logging.error("[CMS] Gemini text timeout")
        return ""
    except llm_policy.SystemLLMDisabled:
        raise  # admin switched the system LLM off: surface the 409, never "AI failed (timeout or quota)"
    except Exception as e:
        logging.error(f"[CMS] Gemini text error: {e}")
        return ""


async def _gemini_image(prompt: str) -> Optional[str]:
    """Call Gemini Nano Banana. Returns base64 data URL string or None."""
    try:
        from emergentintegrations.llm.chat import LlmChat, UserMessage
    except Exception as e:
        logging.error(f"[CMS] emergentintegrations import error: {e}")
        return None
    api_key = os.environ.get("EMERGENT_LLM_KEY")
    if not api_key:
        return None

    async def _do():
        chat = LlmChat(
            api_key=api_key,
            session_id=f"cms-img-{uuid.uuid4().hex[:8]}",
            system_message="You are an editorial illustrator.",
        ).with_model("gemini", "gemini-3.1-flash-image-preview").with_params(
            modalities=["image", "text"]
        )
        text, images = await chat.send_message_multimodal_response(UserMessage(text=prompt))
        if images and len(images) > 0:
            img = images[0]
            mime = img.get("mime_type", "image/png")
            data = img.get("data", "")
            if data:
                return f"data:{mime};base64,{data}"
        return None

    try:
        async with _AI_SEM:
            return await asyncio.wait_for(_do(), timeout=90.0)
    except asyncio.TimeoutError:
        logging.error("[CMS] Gemini image timeout")
        return None
    except llm_policy.SystemLLMDisabled:
        raise
    except Exception as e:
        logging.error(f"[CMS] Gemini image error: {e}")
        return None


# ---- prompt builders: ONE source for the system-LLM path and the external-prompt path ----
CMS_TEXT_SYSTEM = "You are a senior marketing research writer."
CMS_TRANSLATE_SYSTEM = "You are a professional bilingual marketing editor."
CMS_IMAGE_SYSTEM = "You are an editorial illustrator."


def _cms_text_prompt(req, ctx: str) -> str:
    full = req.base_prompt or ""
    if req.extra_prompt:
        full += f"\n\n[คำขอเพิ่มเติม]\n{req.extra_prompt}"
    if ctx:
        full += f"\n\n[ข้อมูลอ้างอิง — ใช้ตัวเลขและคำพูดจริง อย่าแต่ง]\n{ctx}"
    return full


_CMS_TYPE_HINTS = {
    "announcement": "ข่าวประชาสัมพันธ์ของคณะการตลาด มศว — โทนเป็นทางการแต่อบอุ่น 250-400 คำ",
    "article": "บทความวิจัยตลาดเชิงลึก 600-900 คำ tone วิชาการ-อ่านง่าย",
    "insight": "Insight Post สั้น 150-250 คำ tone มั่นใจ-เห็นใจตลาด",
    "case_story": "Case Story เล่าแบบ storytelling 500-800 คำ",
}


def _cms_full_prompt(req, ctx: str) -> str:
    type_hint = _CMS_TYPE_HINTS.get(req.post_type or "announcement", _CMS_TYPE_HINTS["announcement"])
    prompt = (
        "คุณคือนักเขียน/ฝ่ายประชาสัมพันธ์ของสาขาการตลาด มศว (SWU MKT).\n"
        f"จากรายละเอียดที่ผู้ใช้ให้มา ให้สร้างเนื้อหา {type_hint}\n\n"
        "ตอบกลับเป็น JSON object อย่างเดียว (ไม่ต้องมี markdown code fence) ตาม schema:\n"
        "{\n"
        '  "title": "หัวเรื่องเต็ม (ไทย, ดึงดูด, 30-90 ตัวอักษร)",\n'
        '  "hero_title_lines": ["บรรทัด1สั้นๆ", "บรรทัด2สั้นๆ"],  // <=2 บรรทัด แต่ละบรรทัด<=24 ตัวอักษร — สำหรับพาดหัว hero หน้าแรก\n'
        '  "hero_accent_idx": 1,  // 0 หรือ 1 — บรรทัดที่ควรเน้นสีแดง (เลือกบรรทัดที่เป็น keyword หลัก)\n'
        '  "excerpt": "สรุป 1-2 ประโยค (<=160 ตัวอักษร) สำหรับ social/preview",\n'
        '  "category": "หมวดหมู่สั้นๆ เช่น กิจกรรมนิสิต, การประกวด, โครงงาน, การอบรม, Brand Strategy",\n'
        '  "body_md": "เนื้อหาเต็มใน Markdown — มี # heading, paragraph, bullet, etc."\n'
        "}\n\n"
        "Tone: เห็นก่อน · อ่านใจก่อน · นำตลาด (avoid 'transparent/เปิดเผย').\n"
        "ใช้ภาษาไทยเป็นหลัก, ระบุวันเวลา/สถานที่/รายชื่อถ้ามี, ใส่ตัวเลข/สถิติเด่นถ้ามี.\n\n"
        f"[รายละเอียดจากผู้ใช้]\n{req.description.strip()}\n"
    )
    if req.category:
        prompt += f"\n[หมวดหมู่ที่ผู้ใช้เลือกไว้แล้ว: {req.category}] — ถ้า field 'category' ใน JSON ตรงกันได้ ให้ใช้ค่านี้\n"
    if req.base_prompt:
        prompt += f"\n[Style/Structure hint]\n{req.base_prompt[:1500]}\n"
    if ctx:
        prompt += f"\n[ข้อมูลอ้างอิง — ใช้ตัวเลข/คำพูดจริง อย่าแต่ง]\n{ctx}\n"
    prompt += "\nสำคัญ: ตอบ JSON object เดียวเท่านั้น ไม่มีข้อความอื่น ไม่มี ```json fence."
    return prompt


def _cms_parse_full(raw: str, category: Optional[str]) -> Dict[str, Any]:
    """Parse + sanitise the generate-full JSON answer (ours or the user's own LLM's).
    Falls back to ``body_md = raw`` with ``parse_warning`` when no JSON object is found."""
    import json as _json
    import re as _re
    cleaned = (raw or "").strip()
    fence_match = _re.search(r"```(?:json)?\s*(\{.*\})\s*```", cleaned, _re.DOTALL)
    if fence_match:
        cleaned = fence_match.group(1)
    else:
        first = cleaned.find("{")
        last = cleaned.rfind("}")
        if first >= 0 and last > first:
            cleaned = cleaned[first:last + 1]
    try:
        data = _json.loads(cleaned)
        if not isinstance(data, dict):
            raise ValueError("not an object")
    except Exception as e:
        logging.warning(f"[CMS] generate-full JSON parse failed: {e}; raw start={(raw or '')[:200]}")
        return {"title": "", "hero_title_lines": [], "hero_accent_idx": 1, "excerpt": "",
                "category": category or "", "body_md": raw, "parse_warning": True}
    hero_lines = data.get("hero_title_lines") or []
    if isinstance(hero_lines, str):
        hero_lines = [hero_lines]
    hero_lines = [str(s).strip()[:60] for s in hero_lines if str(s).strip()][:2]
    accent_idx = data.get("hero_accent_idx", 1)
    try:
        accent_idx = int(accent_idx)
    except Exception:
        accent_idx = 1
    if hero_lines:
        accent_idx = max(0, min(accent_idx, len(hero_lines) - 1))
    return {
        "title": str(data.get("title", "")).strip()[:200],
        "hero_title_lines": hero_lines,
        "hero_accent_idx": accent_idx,
        "excerpt": str(data.get("excerpt", "")).strip()[:320],
        "category": str(data.get("category", category or "")).strip()[:80],
        "body_md": str(data.get("body_md", "")).strip(),
    }


def _cms_summarize_prompt(req, ctx: str) -> str:
    prompt = (
        "สรุปข้อมูล source ต่อไปนี้เป็น bullet 5-7 ข้อ ที่นักการตลาดใช้ตัดสินใจได้ทันที. "
        "ระบุตัวเลขสำคัญ, key consumer insight, opportunity. Output Markdown."
    )
    if req.extra_prompt:
        prompt += f"\n\n[คำขอเพิ่ม] {req.extra_prompt}"
    prompt += f"\n\n[Source]\n{ctx}"
    return prompt


def _cms_translate_prompt(req) -> str:
    target = "Thai" if req.to == "th" else "English"
    return (
        f"Translate the following content to {target}. Keep marketing tone, "
        f"preserve numbers and proper nouns, do not add commentary. Output only the translation.\n\n"
        f"[Source]\n{req.text}"
    )


def _cms_image_prompt(req) -> str:
    return f"{req.prompt}. Style: {req.style}. Aspect: {req.aspect}."


class CMSExternalImport(BaseModel):
    """Body of ``/cms/ai/generate-full/external-import``."""
    content: str
    description: Optional[str] = ""
    category: Optional[str] = None
    part_key: Optional[str] = "main"
    model_label: Optional[str] = None


async def _build_source_context(db, sources: List[SourceRef]) -> str:
    """Fetch each source and produce a compact text context."""
    if not sources:
        return ""
    parts: List[str] = []
    for s in sources[:10]:  # cap at 10 sources to keep prompt small
        try:
            if s.type == "be_study":
                doc = await db.brand_studies.find_one({"id": s.id}, {"_id": 0})
                if not doc:
                    continue
                bs = doc.get("brand_setup", {}) or {}
                summary = doc.get("summary_stats", {}) or {}
                themes = doc.get("ai_themes", []) or []
                parts.append(
                    f"## Brand Equity Study — {bs.get('name', s.id)}\n"
                    f"- หมวดหมู่: {bs.get('category', '-')}\n"
                    f"- คู่แข่ง: {', '.join(bs.get('competitors', []) or []) or '-'}\n"
                    f"- จำนวนผู้ตอบ: {doc.get('response_count', 0)}\n"
                    f"- Awareness score: {summary.get('awareness_score', '-')}\n"
                    f"- Quality score: {summary.get('quality_score', '-')}\n"
                    f"- Loyalty score: {summary.get('loyalty_score', '-')}\n"
                    f"- Themes: {'; '.join((t.get('label', '') for t in themes[:6]))}\n"
                )
            elif s.type == "conjoint_study":
                doc = await db.conjoint_studies.find_one({"id": s.id}, {"_id": 0})
                if not doc:
                    continue
                attrs = doc.get("attributes", []) or []
                parts.append(
                    f"## Conjoint Study — {doc.get('title', s.id)}\n"
                    f"- หมวดหมู่: {doc.get('category', '-')}\n"
                    f"- Attributes: {', '.join((a.get('name', '') for a in attrs))}\n"
                    f"- จำนวนผู้ตอบ: {doc.get('response_count', 0)}\n"
                    f"- คำอธิบาย: {(doc.get('description') or '')[:300]}\n"
                )
            elif s.type == "cms_post":
                doc = await db.cms_posts.find_one({"id": s.id}, {"_id": 0})
                if not doc:
                    continue
                parts.append(
                    f"## CMS Post — {doc.get('title', s.id)}\n"
                    f"- Type: {doc.get('type')}\n"
                    f"- Excerpt: {(doc.get('excerpt') or '')[:300]}\n"
                    f"- Body (first 800 chars): {(doc.get('body_md') or '')[:800]}\n"
                )
        except Exception as e:
            logging.error(f"[CMS] source fetch error {s.type}/{s.id}: {e}")
    return "\n\n".join(parts)


# ============ HELPERS ============

def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _slugify(s: str) -> str:
    import re
    s = (s or "").strip().lower()
    s = re.sub(r"[^a-z0-9\u0E00-\u0E7F\s-]", "", s)
    s = re.sub(r"\s+", "-", s)[:80]
    return s or f"post-{uuid.uuid4().hex[:6]}"


def _is_admin(u) -> bool:
    return getattr(u, "role", None) == "admin"


# ============ ROUTE FACTORY ============

def get_cms_routes(db, get_current_user, snapshot_hook=None):
    """Factory pattern matches brand_equity.py."""

    async def _seed_default_templates():
        """Insert default templates if missing. Idempotent."""
        for t in DEFAULT_TEMPLATES:
            existing = await db.cms_prompt_templates.find_one({"id": t["id"]}, {"_id": 0})
            if not existing:
                doc = dict(t)
                doc["created_at"] = _now()
                doc["updated_at"] = _now()
                await db.cms_prompt_templates.insert_one(doc)

    async def _faculty_bylines(ids):
        """[{slug, display_name_th, display_name_en}] for published faculty,
        in the order the post lists them. Unknown or unpublished ids are
        dropped rather than rendered as a dead link."""
        if not ids:
            return []
        from routes.faculty import display_name, _dedupe
        ids = _dedupe(ids)
        found = {f["id"]: f async for f in db.faculty.find(
            {"id": {"$in": ids}, "status": "published", "deleted_at": {"$exists": False}},
            {"_id": 0, "id": 1, "slug": 1, "title_th": 1, "name_th": 1,
             "title_en": 1, "name_en": 1})}
        return [{"slug": found[i]["slug"],
                 "name_th": found[i].get("name_th"),
                 "name_en": found[i].get("name_en"),
                 "display_name_th": display_name(found[i], "th"),
                 "display_name_en": display_name(found[i], "en")}
                for i in ids if i in found]

    # --------- POSTS (public) ---------

    @cms_router.get("/posts/public")
    async def list_public_posts(type: Optional[str] = None, track: Optional[str] = None, limit: int = 50):
        return await _list_public_posts_cached(type, track, limit)

    @async_ttl_cache(ttl_seconds=120)
    async def _list_public_posts_cached(type: Optional[str], track: Optional[str], limit: int):
        """Public list of published posts (no auth). Supports comma-separated type and track filter."""
        query: Dict[str, Any] = {
            "deleted_at": {"$exists": False},
            "status": "published",
        }
        if type:
            types = [t.strip() for t in str(type).split(",") if t.strip() in POST_TYPES]
            if len(types) == 1:
                query["type"] = types[0]
            elif len(types) > 1:
                query["type"] = {"$in": types}
        if track in ("academic", "practical"):
            query["track"] = {"$in": [track, "both"]}
        elif track == "both":
            query["track"] = "both"
        cur = db.cms_posts.find(
            query,
            {"_id": 0, "body_md": 0},  # exclude body for list view (lighter)
        ).sort("published_at", -1).limit(min(limit, 200))
        items = await cur.to_list(length=limit)
        # Covers and media are base64 in the document; this list was 7 MB on
        # production for nine cards. Hand back cacheable URLs instead.
        items = externalize_many(items, "post")
        return {"items": items, "total": len(items)}

    @cms_router.get("/announcements/pinned")
    async def list_pinned_announcements():
        """Public — pinned announcements for the homepage hero (auto-shown as extra slides)."""
        return await _list_pinned_announcements_cached()

    @async_ttl_cache(ttl_seconds=60)
    async def _list_pinned_announcements_cached():
        cur = db.cms_posts.find(
            {
                "type": "announcement",
                "status": "published",
                "pinned_to_home": True,
                "deleted_at": {"$exists": False},
            },
            {"_id": 0, "body_md": 0},
        ).sort([("pinned_order", 1), ("published_at", -1)]).limit(8)
        items = await cur.to_list(length=8)
        items = externalize_many(items, "post")
        return {"items": items, "total": len(items)}

    @cms_router.get("/posts/public/by-slug/{slug}")
    async def get_public_post_by_slug(slug: str):
        return await _get_public_post_by_slug_cached(slug)

    @async_ttl_cache(ttl_seconds=300)
    async def _get_public_post_by_slug_cached(slug: str):
        """Public single post by slug (no auth, only if published & not deleted)."""
        doc = await db.cms_posts.find_one(
            {"slug": slug, "status": "published", "deleted_at": {"$exists": False}},
            {"_id": 0},
        )
        if not doc:
            raise HTTPException(404, "Post not found or not published")
        doc["authors"] = await _faculty_bylines(doc.get("author_faculty_ids") or [])
        doc.pop("author_faculty_ids", None)
        return externalize(doc, "post", doc.get("id"))

    # --------- POSTS (admin) ---------

    @cms_router.get("/posts")
    async def list_posts(
        type: Optional[str] = None,
        status: Optional[str] = None,
        q: Optional[str] = None,
        current_user=Depends(get_current_user),
    ):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        query: Dict[str, Any] = {"deleted_at": {"$exists": False}}
        if type and type in POST_TYPES:
            query["type"] = type
        if status in ("draft", "published"):
            query["status"] = status
        if q:
            query["$or"] = [
                {"title": {"$regex": q, "$options": "i"}},
                {"excerpt": {"$regex": q, "$options": "i"}},
                {"slug": {"$regex": q, "$options": "i"}},
            ]
        cur = db.cms_posts.find(query, {"_id": 0, "body_md": 0, "cover_image": 0}).sort("updated_at", -1).limit(200)
        items = await cur.to_list(length=200)
        return {"items": items, "total": len(items)}

    @cms_router.get("/posts/trash")
    async def list_trash(current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        cur = db.cms_posts.find(
            {"deleted_at": {"$exists": True}},
            {"_id": 0, "body_md": 0, "cover_image": 0},
        ).sort("deleted_at", -1).limit(200)
        items = await cur.to_list(length=200)
        return {"items": items, "total": len(items)}

    @cms_router.get("/posts/{post_id}")
    async def get_post(post_id: str, current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        doc = await db.cms_posts.find_one({"id": post_id}, {"_id": 0})
        if not doc:
            raise HTTPException(404, "Post not found")
        return doc

    @cms_router.post("/posts")
    async def create_post(data: CmsPostCreate, current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        slug = data.slug or _slugify(data.title)
        # Ensure unique slug
        if await db.cms_posts.find_one({"slug": slug}, {"_id": 0}):
            slug = f"{slug}-{uuid.uuid4().hex[:5]}"
        doc = {
            "id": str(uuid.uuid4()),
            "type": data.type,
            "title": data.title,
            "title_en": data.title_en,
            "slug": slug,
            "category": data.category or "General",
            "track": data.track,
            "excerpt": data.excerpt or "",
            "body_md": data.body_md or "",
            "cover_image": data.cover_image,
            "cover_caption": data.cover_caption,
            "read_min": data.read_min or 5,
            "video_url": (data.video_url or "").strip() or None,
            "video_duration": (data.video_duration or "").strip() or None,
            "related_tool": (data.related_tool or "").strip() or None,
            "seo_title": (data.seo_title or "").strip() or None,
            "seo_description": (data.seo_description or "").strip() or None,
            "seo_keywords": [str(k).strip() for k in (data.seo_keywords or []) if str(k).strip()] or None,
            "tags": data.tags or [],
            "source_refs": [s.model_dump() for s in (data.source_refs or [])],
            "generation_meta": data.generation_meta,
            "media": [m.model_dump() for m in (data.media or [])],
            "pinned_to_home": bool(data.pinned_to_home),
            "pinned_order": int(data.pinned_order or 0),
            "cta_url": (data.cta_url or "").strip() or None,
            "hero_title_lines": [
                str(s).strip() for s in (data.hero_title_lines or []) if str(s).strip()
            ][:2] or None,
            "hero_accent_idx": int(data.hero_accent_idx) if data.hero_accent_idx is not None else 1,
            "status": "draft",
            "author_id": getattr(current_user, "id", None),
            "author_name": getattr(current_user, "full_name", None) or getattr(current_user, "email", "admin"),
            # The model accepted this and the document never kept it, so an
            # article created with its lecturers had no byline.
            "author_faculty_ids": list(dict.fromkeys(data.author_faculty_ids or [])),
            "created_at": _now(),
            "updated_at": _now(),
        }
        await db.cms_posts.insert_one(doc)
        doc.pop("_id", None)
        invalidate_prefix("get_cms_routes.<locals>._list_pinned_announcements_cached")
        invalidate_prefix("get_cms_routes.<locals>._list_public_posts_cached")
        return doc

    @cms_router.put("/posts/{post_id}")
    async def update_post(post_id: str, data: CmsPostUpdate, current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        existing = await db.cms_posts.find_one({"id": post_id}, {"_id": 0})
        if not existing:
            raise HTTPException(404, "Post not found")
        upd: Dict[str, Any] = {"updated_at": _now()}
        for k, v in data.model_dump(exclude_unset=True).items():
            if k == "source_refs" and v is not None:
                upd[k] = [SourceRef(**s).model_dump() if isinstance(s, dict) else s.model_dump() for s in v]
            elif k == "media" and v is not None:
                upd[k] = [SlideMediaItem(**m).model_dump() if isinstance(m, dict) else m.model_dump() for m in v]
            elif k == "status" and v == "published" and existing.get("status") != "published":
                upd[k] = v
                upd["published_at"] = _now()
            else:
                upd[k] = v
        # The admin editor reads the unexternalized `GET /posts/{id}`, so this
        # should be a no-op — but a client that saved a post it had loaded from
        # a public endpoint would otherwise write our own URL over the image.
        upd = rehydrate(upd, existing)
        if snapshot_hook:
            await snapshot_hook("cms_posts", post_id,
                                getattr(current_user, "email", "unknown"), "post edit")
        await db.cms_posts.update_one({"id": post_id}, {"$set": upd})
        doc = await db.cms_posts.find_one({"id": post_id}, {"_id": 0})
        invalidate_prefix("get_cms_routes.<locals>._list_pinned_announcements_cached")
        invalidate_prefix("get_cms_routes.<locals>._list_public_posts_cached")
        invalidate_prefix("get_cms_routes.<locals>._get_public_post_by_slug_cached")
        invalidate_prefix("get_cms_routes.<locals>._get_seo_cached")
        invalidate_prefix("get_share_routes.<locals>.")
        return doc

    @cms_router.delete("/posts/{post_id}")
    async def soft_delete_post(post_id: str, current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        res = await db.cms_posts.update_one(
            {"id": post_id, "deleted_at": {"$exists": False}},
            {"$set": {"deleted_at": _now()}},
        )
        invalidate_prefix("get_cms_routes.<locals>._list_pinned_announcements_cached")
        invalidate_prefix("get_cms_routes.<locals>._list_public_posts_cached")
        invalidate_prefix("get_cms_routes.<locals>._get_public_post_by_slug_cached")
        invalidate_prefix("get_cms_routes.<locals>._get_seo_cached")
        invalidate_prefix("get_share_routes.<locals>.")
        if res.matched_count == 0:
            raise HTTPException(404, "Post not found or already trashed")
        return {"ok": True, "id": post_id}

    @cms_router.post("/posts/{post_id}/restore")
    async def restore_post(post_id: str, current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        res = await db.cms_posts.update_one(
            {"id": post_id, "deleted_at": {"$exists": True}},
            {"$unset": {"deleted_at": ""}},
        )
        if res.matched_count == 0:
            raise HTTPException(404, "Post not in trash")
        invalidate_prefix("get_cms_routes.<locals>._list_pinned_announcements_cached")
        invalidate_prefix("get_cms_routes.<locals>._list_public_posts_cached")
        invalidate_prefix("get_cms_routes.<locals>._get_public_post_by_slug_cached")
        invalidate_prefix("get_cms_routes.<locals>._get_seo_cached")
        invalidate_prefix("get_share_routes.<locals>.")
        return {"ok": True, "id": post_id}

    @cms_router.delete("/posts/{post_id}/purge")
    async def purge_post(post_id: str, current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        if snapshot_hook:
            try:
                await snapshot_hook("cms_posts", post_id,
                                    getattr(current_user, "email", "unknown"),
                                    "before purge", required=True)
            except Exception as e:
                raise HTTPException(
                    503, f"could not save a copy before deleting — refusing to purge ({e})")
        res = await db.cms_posts.delete_one({"id": post_id})
        if res.deleted_count == 0:
            raise HTTPException(404, "Post not found")
        invalidate_prefix("get_cms_routes.<locals>._list_pinned_announcements_cached")
        invalidate_prefix("get_cms_routes.<locals>._list_public_posts_cached")
        invalidate_prefix("get_cms_routes.<locals>._get_public_post_by_slug_cached")
        invalidate_prefix("get_cms_routes.<locals>._get_seo_cached")
        invalidate_prefix("get_share_routes.<locals>.")
        return {"ok": True, "id": post_id}

    # --------- PROMPT TEMPLATES ---------

    @cms_router.get("/prompts")
    async def list_prompts(scope: Optional[str] = None, current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        await _seed_default_templates()
        query: Dict[str, Any] = {}
        if scope in PROMPT_SCOPES:
            query["scope"] = scope
        cur = db.cms_prompt_templates.find(query, {"_id": 0}).sort([("scope", 1), ("post_type", 1), ("name", 1)])
        items = await cur.to_list(length=200)
        return {"items": items}

    @cms_router.post("/prompts")
    async def create_prompt(data: PromptTemplateCreate, current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        doc = {
            "id": str(uuid.uuid4()),
            "name": data.name,
            "description": data.description or "",
            "scope": data.scope,
            "post_type": data.post_type,
            "template": data.template,
            "is_default": bool(data.is_default),
            "created_at": _now(),
            "updated_at": _now(),
        }
        if doc["is_default"]:
            # Unset previous defaults at same scope+post_type
            await db.cms_prompt_templates.update_many(
                {"scope": doc["scope"], "post_type": doc["post_type"], "is_default": True},
                {"$set": {"is_default": False}},
            )
        await db.cms_prompt_templates.insert_one(doc)
        doc.pop("_id", None)
        return doc

    @cms_router.put("/prompts/{prompt_id}")
    async def update_prompt(prompt_id: str, data: PromptTemplateUpdate, current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        existing = await db.cms_prompt_templates.find_one({"id": prompt_id}, {"_id": 0})
        if not existing:
            raise HTTPException(404, "Prompt not found")
        upd: Dict[str, Any] = {"updated_at": _now()}
        for k, v in data.model_dump(exclude_unset=True).items():
            upd[k] = v
        if upd.get("is_default"):
            await db.cms_prompt_templates.update_many(
                {"scope": existing["scope"], "post_type": existing.get("post_type"), "is_default": True, "id": {"$ne": prompt_id}},
                {"$set": {"is_default": False}},
            )
        await db.cms_prompt_templates.update_one({"id": prompt_id}, {"$set": upd})
        doc = await db.cms_prompt_templates.find_one({"id": prompt_id}, {"_id": 0})
        return doc

    @cms_router.delete("/prompts/{prompt_id}")
    async def delete_prompt(prompt_id: str, current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        # Don't allow deleting if the doc started as a hardcoded default seed
        existing = await db.cms_prompt_templates.find_one({"id": prompt_id}, {"_id": 0})
        if not existing:
            raise HTTPException(404, "Prompt not found")
        if str(existing.get("id", "")).startswith("default-"):
            raise HTTPException(400, "Cannot delete built-in default templates. Edit them instead.")
        await db.cms_prompt_templates.delete_one({"id": prompt_id})
        return {"ok": True, "id": prompt_id}

    # --------- SOURCES (for context picker) ---------

    @cms_router.get("/sources")
    async def list_sources(q: Optional[str] = None, current_user=Depends(get_current_user)):
        """Return all picker-friendly source items: BE studies, Conjoint studies, CMS posts."""
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        out: List[Dict[str, Any]] = []
        # BE studies
        be_query: Dict[str, Any] = {"deleted_at": {"$exists": False}}
        if q:
            be_query["$or"] = [
                {"brand_setup.name": {"$regex": q, "$options": "i"}},
                {"brand_setup.category": {"$regex": q, "$options": "i"}},
            ]
        async for s in db.brand_studies.find(be_query, {"_id": 0, "id": 1, "brand_setup": 1, "response_count": 1, "status": 1}).limit(60):
            bs = s.get("brand_setup", {}) or {}
            out.append({
                "type": "be_study",
                "id": s.get("id"),
                "title": bs.get("name") or "(untitled)",
                "subtitle": f"Brand Equity · {bs.get('category', '-')} · n={s.get('response_count', 0)}",
            })
        # Conjoint studies
        cj_query: Dict[str, Any] = {"deleted_at": {"$exists": False}}
        if q:
            cj_query["$or"] = [
                {"title": {"$regex": q, "$options": "i"}},
                {"category": {"$regex": q, "$options": "i"}},
            ]
        async for s in db.conjoint_studies.find(cj_query, {"_id": 0, "id": 1, "title": 1, "category": 1, "response_count": 1}).limit(60):
            out.append({
                "type": "conjoint_study",
                "id": s.get("id"),
                "title": s.get("title") or "(untitled)",
                "subtitle": f"Conjoint · {s.get('category', '-')} · n={s.get('response_count', 0)}",
            })
        # CMS posts (cross-ref)
        cms_query: Dict[str, Any] = {"deleted_at": {"$exists": False}}
        if q:
            cms_query["$or"] = [
                {"title": {"$regex": q, "$options": "i"}},
                {"excerpt": {"$regex": q, "$options": "i"}},
            ]
        async for p in db.cms_posts.find(cms_query, {"_id": 0, "id": 1, "title": 1, "type": 1, "status": 1}).limit(60):
            out.append({
                "type": "cms_post",
                "id": p.get("id"),
                "title": p.get("title") or "(untitled)",
                "subtitle": f"CMS · {p.get('type')} · {p.get('status', 'draft')}",
            })
        return {"items": out, "total": len(out)}

    # --------- AI ENDPOINTS ---------

    def _ext_payload(feature, title, filename, system, prompt, fmt, json_example=None, extra=""):
        return ext.single_part_payload(
            feature=feature, title=title, system_prompt=system, prompt=prompt, expected_format=fmt,
            filename=filename, json_example=json_example, instructions_th=ext.GENERIC_STEPS_TH + extra)

    @cms_router.post("/ai/generate-text")
    async def ai_generate_text(req: AITextRequest, current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        await llm_policy.require_system_llm("cms.ai", current_user)
        ctx = await _build_source_context(db, req.sources or [])
        text = await _gemini_text(_cms_text_prompt(req, ctx))
        if not text:
            raise HTTPException(503, "AI text generation failed (timeout or quota). Try again.")
        return {"text": text, "model": "gemini-2.5-flash"}

    @cms_router.post("/ai/generate-text/external-prompt")
    async def ai_generate_text_external_prompt(req: AITextRequest, current_user=Depends(get_current_user)):
        """The prompt generate-text would send, for the user's own LLM. Paste the answer into the editor."""
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        ctx = await _build_source_context(db, req.sources or [])
        return _ext_payload("cms.ai", "CMS — ผู้ช่วยเขียน", "cms-generate-text-prompt.md",
                            CMS_TEXT_SYSTEM, _cms_text_prompt(req, ctx), "markdown")

    @cms_router.post("/ai/generate-full")
    async def ai_generate_full(req: AIFullRequest, current_user=Depends(get_current_user)):
        """One-shot AI: from a user description, generate title + body + hero short headline + excerpt + category.
        Returns structured JSON so frontend can populate all fields at once."""
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        if not (req.description or "").strip():
            raise HTTPException(400, "กรุณาใส่รายละเอียดเนื้อหาที่อยากให้ AI ช่วยเขียน")
        await llm_policy.require_system_llm("cms.ai", current_user)

        ctx = await _build_source_context(db, req.sources or [])
        prompt = _cms_full_prompt(req, ctx)
        raw = await _gemini_text(prompt)
        if not raw:
            raise HTTPException(503, "AI generation failed (timeout or quota). Try again.")
        out = _cms_parse_full(raw, req.category)
        out["model"] = "gemini-2.5-flash"
        return out

    @cms_router.post("/ai/generate-full/external-prompt")
    async def ai_generate_full_external_prompt(req: AIFullRequest, current_user=Depends(get_current_user)):
        """The prompt generate-full would send (JSON answer expected), for the user's own LLM."""
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        if not (req.description or "").strip():
            raise HTTPException(400, "กรุณาใส่รายละเอียดเนื้อหาที่อยากให้ AI ช่วยเขียน")
        ctx = await _build_source_context(db, req.sources or [])
        return _ext_payload(
            "cms.ai", "CMS — เขียนเนื้อหาครบชุด (JSON)", "cms-generate-full-prompt.md",
            CMS_TEXT_SYSTEM, _cms_full_prompt(req, ctx), "json",
            json_example='{"title":"...","hero_title_lines":["...","..."],"hero_accent_idx":1,"excerpt":"...","category":"...","body_md":"..."}')

    @cms_router.post("/ai/generate-full/external-import")
    async def ai_generate_full_external_import(body: CMSExternalImport, current_user=Depends(get_current_user)):
        """Parse the JSON answer of the user's own LLM into exactly what generate-full returns (the UI fills
        the form from it; nothing is stored here). 422 + Thai message when no JSON object is found."""
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        try:
            text = ext.clean_text_import(body.content, min_chars=20)
        except ext.ExternalImportError as e:
            raise HTTPException(422, str(e))
        out = _cms_parse_full(text, body.category)
        if out.get("parse_warning"):
            raise HTTPException(422, "อ่านคำตอบไม่ได้ — ต้องเป็น JSON ตามตัวอย่างในพรอมต์ (วางทั้งก้อน)")
        out.update(ext.external_stamp(body.model_label, current_user))
        out["model"] = out.get("model_label") or "external"
        return out

    @cms_router.post("/ai/generate-image")
    async def ai_generate_image(req: AIImageRequest, current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        await llm_policy.require_system_llm("cms.image", current_user)
        url = await _gemini_image(_cms_image_prompt(req))
        if not url:
            raise HTTPException(503, "AI image generation failed (timeout or quota). Try again.")
        return {"image_data_url": url, "model": "gemini-3.1-flash-image-preview"}

    @cms_router.post("/ai/generate-image/external-prompt")
    async def ai_generate_image_external_prompt(req: AIImageRequest, current_user=Depends(get_current_user)):
        """The image prompt generate-image would send. No paste-back for images: copy it into your own image
        tool and upload the result with the normal upload."""
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        return ext.single_part_payload(
            feature="cms.image", title="CMS — พรอมต์สร้างภาพ", system_prompt=CMS_IMAGE_SYSTEM,
            prompt=_cms_image_prompt(req), expected_format="image-prompt", filename="cms-image-prompt.md",
            instructions_th="คัดลอกพรอมต์ไปสร้างภาพในเครื่องมือสร้างภาพที่คุณใช้ แล้วอัปโหลดภาพที่ได้เองในหน้านี้")

    @cms_router.post("/ai/summarize")
    async def ai_summarize(req: AISummarizeRequest, current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        await llm_policy.require_system_llm("cms.ai", current_user)
        ctx = await _build_source_context(db, req.sources)
        if not ctx:
            raise HTTPException(400, "No valid sources to summarise")
        text = await _gemini_text(_cms_summarize_prompt(req, ctx))
        if not text:
            raise HTTPException(503, "AI summarize failed")
        return {"text": text}

    @cms_router.post("/ai/summarize/external-prompt")
    async def ai_summarize_external_prompt(req: AISummarizeRequest, current_user=Depends(get_current_user)):
        """The prompt summarize would send (source data embedded), for the user's own LLM."""
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        ctx = await _build_source_context(db, req.sources)
        if not ctx:
            raise HTTPException(400, "No valid sources to summarise")
        return _ext_payload("cms.ai", "CMS — สรุป Source", "cms-summarize-prompt.md",
                            CMS_TEXT_SYSTEM, _cms_summarize_prompt(req, ctx), "markdown")

    @cms_router.post("/ai/translate")
    async def ai_translate(req: AITranslateRequest, current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        await llm_policy.require_system_llm("translate", current_user)
        text = await _gemini_text(_cms_translate_prompt(req), system=CMS_TRANSLATE_SYSTEM)
        if not text:
            raise HTTPException(503, "AI translate failed")
        return {"text": text}

    @cms_router.post("/ai/translate/external-prompt")
    async def ai_translate_external_prompt(req: AITranslateRequest, current_user=Depends(get_current_user)):
        """The prompt translate would send, for the user's own LLM. Paste the translation into the editor."""
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        return _ext_payload("translate", "CMS — แปลเนื้อหา", "cms-translate-prompt.md",
                            CMS_TRANSLATE_SYSTEM, _cms_translate_prompt(req), "markdown")

    # --------- LANDING PAGE ---------

    async def _seed_landing():
        existing = await db.cms_landing.find_one({"key": "home"}, {"_id": 0})
        if not existing:
            doc = dict(DEFAULT_LANDING)
            doc["updated_at"] = _now()
            await db.cms_landing.insert_one(doc)

    @cms_router.get("/landing")
    async def get_landing():
        await _seed_landing()
        return await _get_landing_cached()

    @async_ttl_cache(ttl_seconds=120)
    async def _get_landing_cached():
        """Public — HomePage uses this to render. No auth required."""
        doc = await db.cms_landing.find_one({"key": "home"}, {"_id": 0})
        if not doc:
            return DEFAULT_LANDING
        # Backfill new fields for legacy docs created before this feature
        # `not doc.get(...)`, not `not in`: a partial PUT through the old
        # whole-document route wrote null over these, and a null that only an
        # absent-key check can heal stays null forever.
        for field in ("featured_articles", "featured_brands", "showcase_editor_pick"):
            if not doc.get(field):
                doc[field] = DEFAULT_LANDING[field]
        # Hero slides carry their images as base64 — 2.1 MB of the 2.09 MB this
        # endpoint returned on production, blocking the homepage's first paint.
        # `update_landing` puts them back when the editor saves.
        return externalize(doc, "landing", doc.get("key") or "home")

    @cms_router.put("/landing")
    async def update_landing(data: LandingDoc, current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        await _seed_landing()
        upd = data.model_dump()
        # The editor loads the same document the homepage does, so its hero
        # images arrive back as `/api/media/...` URLs. Swap the base64 in
        # before saving, or the first save overwrites each image with a URL
        # pointing at the field it just replaced.
        stored = await db.cms_landing.find_one({"key": "home"}, {"_id": 0})
        upd = rehydrate(upd, stored)
        upd["updated_at"] = _now()
        # PATCH /api/cms/landing compares against this to detect a concurrent
        # edit, so a full PUT has to move it too.
        upd["version"] = int((stored or {}).get("version", 0)) + 1
        # LandingDoc defaults these to None, so a caller who omits them would
        # erase the stored config. Keep what is there when the body says
        # nothing about them.
        for field in ("featured_articles", "featured_brands", "showcase_editor_pick"):
            if upd.get(field) is None and (stored or {}).get(field) is not None:
                upd[field] = stored[field]
        if snapshot_hook:
            await snapshot_hook("cms_landing", "home",
                                getattr(current_user, "email", "unknown"),
                                "landing full save")
        await db.cms_landing.update_one({"key": "home"}, {"$set": upd})
        invalidate_prefix("get_cms_routes.<locals>._get_landing_cached")
        doc = await db.cms_landing.find_one({"key": "home"}, {"_id": 0})
        return doc

    @cms_router.post("/landing/reset")
    async def reset_landing(current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        prior = await db.cms_landing.find_one({"key": "home"}, {"_id": 0})
        if prior and snapshot_hook:
            # delete_many + insert_one is unrecoverable otherwise.
            try:
                await snapshot_hook("cms_landing", "home",
                                    getattr(current_user, "email", "unknown"),
                                    "before landing reset", required=True)
            except Exception as e:
                raise HTTPException(
                    503, f"could not save a copy before resetting — refusing ({e})")
        doc = dict(DEFAULT_LANDING)
        doc["updated_at"] = _now()
        doc["version"] = int((prior or {}).get("version", 0)) + 1
        await db.cms_landing.delete_many({"key": "home"})
        await db.cms_landing.insert_one(doc)
        invalidate_prefix("get_cms_routes.<locals>._get_landing_cached")
        out = await db.cms_landing.find_one({"key": "home"}, {"_id": 0})
        return out

    @cms_router.post("/seed-marketing-hub")
    async def seed_marketing_hub_endpoint(current_user=Depends(get_current_user)):
        if not _is_admin(current_user):
            raise HTTPException(403, "Admin only")
        res = await seed_marketing_hub_posts(db)
        invalidate_prefix("get_cms_routes.<locals>._list_public_posts_cached")
        invalidate_prefix("get_cms_routes.<locals>._get_public_post_by_slug_cached")
        invalidate_prefix("get_cms_routes.<locals>._get_seo_cached")
        invalidate_prefix("get_share_routes.<locals>.")
        return {"ok": True, **res}

    @cms_router.get("/seo")
    async def get_seo_overview():
        """Public live SEO snapshot: effective page SEO (site settings merged over defaults) + post SEO fields."""
        return await _get_seo_cached()

    @async_ttl_cache(ttl_seconds=30)
    async def _get_seo_cached():
        stored = await db.cms_site_settings.find_one({"key": "site"}, {"_id": 0}) or {}
        seo_over = stored.get("seo") or {}
        pages = {}
        for k, defs in DEFAULT_SEO_PAGES.items():
            ov = seo_over.get(k) or {}
            pages[k] = {
                "path": defs["path"],
                "title": ov.get("title") or defs["title"],
                "description": ov.get("description") or defs["description"],
                "ogImage": ov.get("ogImage") or "",
                "overridden": bool(ov),
            }
        site_ov = seo_over.get("site") or {}
        site = {
            "orgName": site_ov.get("orgName") or DEFAULT_SITE_META["orgName"],
            "orgNameEn": site_ov.get("orgNameEn") or DEFAULT_SITE_META["orgNameEn"],
        }
        cur = db.cms_posts.find(
            {"deleted_at": {"$exists": False}, "status": "published", "type": {"$in": ["article", "video"]}},
            {
                "_id": 0, "id": 1, "slug": 1, "type": 1, "track": 1, "title": 1,
                "seo_title": 1, "seo_description": 1, "seo_keywords": 1,
                "video_url": 1, "video_duration": 1, "updated_at": 1,
            },
        ).sort("published_at", -1).limit(200)
        posts = await cur.to_list(length=200)
        return {"pages": pages, "site": site, "posts": posts, "settings_overrides": seo_over}

    return cms_router


DEFAULT_SITE_META: Dict[str, str] = {
    "orgName": "สาขาการตลาด มหาวิทยาลัยศรีนครินทรวิโรฒ",
    "orgNameEn": "Department of Marketing, Srinakharinwirot University",
}

DEFAULT_SEO_PAGES: Dict[str, Dict[str, str]] = {
    "home": {
        "path": "/",
        "eyebrow": "SWU MKT · MARKETING PORTAL",
        "title": "SWU MKT · สาขาการตลาด มหาวิทยาลัยศรีนครินทรวิโรฒ | ศูนย์วิจัยและเครื่องมือการตลาด",
        "description": "แพลตฟอร์มวิชาการและเครื่องมือวิจัยตลาดจากสาขาการตลาด คณะบริหารธุรกิจเพื่อสังคม มศว — Brand Health Check, Brand Image Monitor, Conjoint Analysis, ผลงานวิจัยอาจารย์ และคลังความรู้การตลาด",
    },
    "learn": {
        "path": "/learn",
        "eyebrow": "MARKETING KNOWLEDGE HUB",
        "title": "ศูนย์ความรู้การตลาด · วิชาการ ผู้ประกอบการ & วิดีโอสอน | SWU MKT",
        "description": "คลังความรู้การตลาดครบ 2 มิติจากสาขาการตลาด มศว — หลักวิชาการ (STP, 4Ps, SWOT, Brand Equity, Conjoint) การตลาด SME ภาคปฏิบัติ และวิดีโอสอนการตลาดฟรี",
    },
    "videos": {
        "path": "/learn/videos",
        "eyebrow": "SWU MKT VIDEO ACADEMY",
        "title": "วิดีโอสอนการตลาดฟรี · เรียนการตลาดวิชาการ & SME | SWU MKT",
        "description": "ดูวิดีโอสอนการตลาดฟรีจากสาขาการตลาด มศว ครอบคลุมทั้งพื้นฐานวิชาการ (STP, Positioning, 4Ps, Brand Equity) และการตลาดภาคปฏิบัติผู้ประกอบการ พร้อมเครื่องมือวิจัยตลาดใช้ฟรี",
    },
    "showcase": {
        "path": "/showcase",
        "eyebrow": "PUBLIC BRAND & MARKETING SHOWCASE",
        "title": "วิจัยแบรนด์ & ภาพลักษณ์แบรนด์ไทย (Brand Equity · Brand Image Monitor · Conjoint) | SWU MKT Showcase",
        "description": "รวมคลังวิจัยแบรนด์ไทยเปิดสาธารณะ วัดคุณค่าแบรนด์ (Brand Equity ตามกรอบ Aaker), ส่องภาพลักษณ์แบรนด์เรียลไทม์ 36 หมวด 269 แบรนด์ (Brand Image Monitor) และ Conjoint Analysis โดยสาขาการตลาด มศว",
    },
    "brand_monitor": {
        "path": "/brand-monitor",
        "eyebrow": "SECONDARY DATA · BRAND RADAR",
        "title": "Brand Image Monitor · ส่องภาพลักษณ์แบรนด์ 36 หมวด 269 แบรนด์ไทยจาก Secondary Data ฟรี | SWU MKT",
        "description": "เปรียบเทียบภาพลักษณ์แบรนด์ไทย 36 หมวดธุรกิจ 269 แบรนด์ (อ้างอิง Thailand Social Awards + Major Players) จาก 8 แหล่งข้อมูลสาธารณะ: Google/Bing News, Pantip, Global Press, App Store TH, Google/YouTube Suggest, Wikipedia และความจำวิกฤต 12 เดือน",
    },
    "if_layoff": {
        "path": "/natummai",
        "eyebrow": "YOUTUBE @natummai × SWU MKT",
        "title": "น่าทำไหม · แกะทีละอาชีพด้วยตัวเลขจริง (YouTube @natummai) × SWU MKT",
        "description": "ดูคลิปแกะ 16 อาชีพและธุรกิจยอดฮิตด้วยตัวเลขจริงจากช่อง YouTube @natummai พร้อมคำนวณเงินทุน Runway 90 วัน คู่มือเปลี่ยนอาชีพ และเครื่องมือวิจัยตลาดฟรีจากสาขาการตลาด มศว",
    },
    "pricing": {
        "path": "/pricing",
        "eyebrow": "SWUMKT × น่าทำไหม · PRICING CALCULATOR",
        "title": "ตั้งราคาขายออนไลน์ · คำนวณค่าธรรมเนียม TikTok Shop, Shopee, Lazada, เดลิเวอรี, เข้าห้าง ฟรี | SWUMKT × น่าทำไหม",
        "description": "เครื่องคิดเลขตั้งราคาขายออนไลน์ฟรี 18 ช่องทาง คำนวณค่าธรรมเนียม TikTok Shop, Shopee, Lazada, GP GrabFood, LINE MAN, ShopeeFood, Robinhood และเข้าห้าง 7-Eleven, Makro, Lotus's, Big C พร้อม ROAS เท่าทุน คำนวณในเครื่อง 100%",
    },
    "announcements": {
        "path": "/announcements",
        "eyebrow": "SWU MKT · ANNOUNCEMENTS",
        "title": "ประชาสัมพันธ์ & กิจกรรม · สาขาการตลาด มศว | SWU MKT",
        "description": "รวมข่าวประชาสัมพันธ์ กิจกรรมวิชาการ และผลงานนิสิต-คณาจารย์ สาขาการตลาด คณะบริหารธุรกิจเพื่อสังคม มหาวิทยาลัยศรีนครินทรวิโรฒ",
    },
    "alumni": {
        "path": "/alumni",
        "eyebrow": "SWU MKT · ALUMNI NETWORK",
        "title": "เครือข่ายศิษย์เก่าและนิสิต การตลาด มศว | SWU MKT Alumni",
        "description": "เชื่อมสายเทคและเครือข่ายศิษย์เก่า-นิสิต สาขาการตลาด มหาวิทยาลัยศรีนครินทรวิโรฒ พร้อมกิจกรรมและสิทธิประโยชน์จากสาขา",
    },
}


MARKETING_SEED_FILE = Path(__file__).resolve().parent.parent / "data" / "marketing_seo_seed.json"


async def seed_marketing_hub_posts(db, data_path: Optional[Path] = None) -> Dict[str, int]:
    """Idempotently seed Marketing Pillar, SME practical articles, and Video Academy lessons.
    Never overwrites existing admin-edited title, body_md, or video_url; only inserts missing
    slugs and backfills unset track / related_tool / video_duration fields."""
    path = Path(data_path) if data_path else MARKETING_SEED_FILE
    if not path.exists():
        return {"inserted": 0, "updated": 0, "skipped": 0}
    raw = json.loads(path.read_text(encoding="utf-8"))
    items = raw if isinstance(raw, list) else raw.get("posts") or []
    now = datetime.now(timezone.utc).isoformat()
    inserted, updated, skipped = 0, 0, 0

    # Resolve any optional author_faculty_slugs -> published faculty ids cleanly
    faculty_slug_map: Dict[str, str] = {}
    faculty_coll = getattr(db, "faculty", None)
    want_fac_slugs = sorted({
        s for item in items for s in (item.get("author_faculty_slugs") or []) if s
    })
    if faculty_coll is not None and want_fac_slugs:
        async for fdoc in faculty_coll.find(
            {"slug": {"$in": want_fac_slugs}, "status": "published", "deleted_at": {"$exists": False}},
            {"_id": 0, "id": 1, "slug": 1},
        ):
            if fdoc.get("slug") and fdoc.get("id"):
                faculty_slug_map[fdoc["slug"]] = fdoc["id"]

    for item in items:
        slug = (item.get("slug") or "").strip()
        if not slug:
            continue
        fac_ids = [
            faculty_slug_map[s]
            for s in (item.get("author_faculty_slugs") or [])
            if s in faculty_slug_map
        ]
        existing = await db.cms_posts.find_one({"slug": slug, "deleted_at": {"$exists": False}}, {"_id": 0})
        if existing:
            patch: Dict[str, Any] = {}
            for k in ("track", "related_tool", "video_duration", "seo_title", "seo_description", "seo_keywords", "same_as", "citations"):
                if item.get(k) and not existing.get(k):
                    patch[k] = item[k]
            if fac_ids and not existing.get("author_faculty_ids"):
                patch["author_faculty_ids"] = fac_ids
            if (
                existing.get("author_id") == "system-seed"
                and "## บรรณานุกรมและเอกสารอ้างอิง" in (item.get("body_md") or "")
                and "## บรรณานุกรมและเอกสารอ้างอิง" not in (existing.get("body_md") or "")
            ):
                patch["body_md"] = item["body_md"]
                if item.get("excerpt"):
                    patch["excerpt"] = item["excerpt"]
                if item.get("read_min"):
                    patch["read_min"] = int(item["read_min"])
                if item.get("tags"):
                    patch["tags"] = item["tags"]
            if patch:
                patch["updated_at"] = now
                await db.cms_posts.update_one({"id": existing["id"]}, {"$set": patch})
                updated += 1
            else:
                skipped += 1
            continue
        doc = {
            "id": str(uuid.uuid4()),
            "type": item.get("type") if item.get("type") in POST_TYPES else "article",
            "title": item["title"],
            "title_en": item.get("title_en") or "",
            "slug": slug,
            "category": item.get("category") or "Marketing",
            "track": item.get("track") or "both",
            "excerpt": item.get("excerpt") or "",
            "body_md": item.get("body_md") or "",
            "cover_image": item.get("cover_image"),
            "cover_caption": item.get("cover_caption"),
            "read_min": int(item.get("read_min") or 6),
            "video_url": (item.get("video_url") or "").strip() or None,
            "video_duration": (item.get("video_duration") or "").strip() or None,
            "related_tool": (item.get("related_tool") or "").strip() or None,
            "seo_title": (item.get("seo_title") or "").strip() or None,
            "seo_description": (item.get("seo_description") or "").strip() or None,
            "seo_keywords": item.get("seo_keywords") or None,
            "same_as": item.get("same_as") or [],
            "citations": item.get("citations") or [],
            "tags": item.get("tags") or [],
            "source_refs": [],
            "media": item.get("media") or [],
            "pinned_to_home": False,
            "pinned_order": 0,
            "cta_url": None,
            "hero_title_lines": None,
            "hero_accent_idx": 1,
            "status": "published",
            "author_id": "system-seed",
            "author_name": item.get("author_name") or "SWU Marketing Research Lab",
            "author_faculty_ids": fac_ids,
            "published_at": item.get("published_at") or now,
            "created_at": now,
            "updated_at": now,
        }
        await db.cms_posts.insert_one(doc)
        inserted += 1
    return {"inserted": inserted, "updated": updated, "skipped": skipped}
