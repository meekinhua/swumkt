import React from 'react';
import { Link } from 'react-router-dom';
import { Topbar, Footer } from '@/pages/swumkt/SwumktComponents';
import useDocumentMeta from '@/hooks/useDocumentMeta';

const NotFoundPage = () => {
  useDocumentMeta({
    title: 'ไม่พบหน้านี้ (404) · SWU MKT',
    description: 'ไม่พบหน้าที่คุณกำลังค้นหาบนแพลตฟอร์ม SWU MKT สาขาการตลาด มศว',
    robots: 'noindex, follow',
  });

  return (
    <div data-testid="not-found-page" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: '#FFFFFF' }}>
      <Topbar />
      <main className="swu-container" style={{ padding: '96px 24px', maxWidth: 720, textAlign: 'center', flex: 1 }}>
        <div className="meta" style={{ color: '#C8102E', letterSpacing: '0.16em', marginBottom: 14 }}>
          ERROR 404 · PAGE NOT FOUND
        </div>
        <h1 className="h-display" style={{ fontSize: 'clamp(34px, 5vw, 52px)', margin: '0 0 16px' }}>
          404 · ไม่พบหน้าที่ต้องการ
        </h1>
        <p style={{ fontSize: 16, lineHeight: 1.7, color: 'var(--ink-2)', margin: '0 0 28px' }}>
          ลิงก์นี้อาจถูกย้ายหรือยังไม่มีบทความในระบบ สามารถกลับไปเลือกอ่านบทความจากคลังความรู้การตลาดได้เลยครับ
        </p>
        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', flexWrap: 'wrap' }}>
          <Link to="/learn" className="btn-pill btn-pill--blue" data-testid="not-found-learn-link">
            กลับไปคลังความรู้ (/learn) →
          </Link>
          <Link to="/learn/marketing" className="btn-pill btn-pill--ghost" data-testid="not-found-marketing-link">
            อ่านคู่มือ: การตลาดคืออะไร →
          </Link>
          <Link to="/" className="btn-pill btn-pill--ghost" data-testid="not-found-home-link">
            หน้าแรก
          </Link>
        </div>
      </main>
      <Footer />
    </div>
  );
};

export default NotFoundPage;
