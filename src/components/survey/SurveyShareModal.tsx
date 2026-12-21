import React, { useState, useEffect, useRef } from 'react';
import { 
  X, 
  Copy, 
  Check, 
  QrCode, 
  Download, 
  Share2, 
  Code, 
  ExternalLink, 
  FileText,
  Printer,
  Sparkles
} from 'lucide-react';
import QRCode from 'qrcode';
import { Survey } from '../../types/survey';

interface SurveyShareModalProps {
  survey: Survey;
  onClose: () => void;
  onLinkToEdms?: (survey: Survey) => void;
}

export const SurveyShareModal: React.FC<SurveyShareModalProps> = ({
  survey,
  onClose,
  onLinkToEdms,
}) => {
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedEmbed, setCopiedEmbed] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [activeTab, setActiveTab] = useState<'link' | 'qr' | 'embed'>('link');
  const qrCanvasRef = useRef<HTMLCanvasElement>(null);

  const baseUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const surveyShareUrl = `${baseUrl}/public/survey/${survey.id}`;
  const embedCodeSnippet = `<iframe src="${surveyShareUrl}?embed=true" width="100%" height="700" frameborder="0" style="border:0; border-radius: 12px; box-shadow: 0 4px 20px rgba(0,0,0,0.1);"></iframe>`;

  useEffect(() => {
    generateQr();
  }, [survey.id, survey.settings.themeColor]);

  const generateQr = async () => {
    try {
      const canvas = qrCanvasRef.current;
      if (!canvas) return;

      const primaryColor = '#0a0a0a';
      
      // Generate high-res QR code
      await QRCode.toCanvas(canvas, surveyShareUrl, {
        width: 320,
        margin: 2,
        color: {
          dark: primaryColor,
          light: '#ffffff'
        },
        errorCorrectionLevel: 'H'
      });

      // Draw center DDPM logo emblem
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const logoImg = new Image();
        logoImg.crossOrigin = 'anonymous';
        logoImg.src = '/ddpm-logo.svg';
        logoImg.onload = () => {
          const logoSize = 64;
          const x = (canvas.width - logoSize) / 2;
          const y = (canvas.height - logoSize) / 2;

          // Draw white circle background
          ctx.beginPath();
          ctx.arc(canvas.width / 2, canvas.height / 2, logoSize / 2 + 4, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.lineWidth = 3;
          ctx.strokeStyle = primaryColor;
          ctx.stroke();

          // Draw image
          ctx.drawImage(logoImg, x, y, logoSize, logoSize);
          setQrDataUrl(canvas.toDataURL('image/png'));
        };
        logoImg.onerror = () => {
          setQrDataUrl(canvas.toDataURL('image/png'));
        };
      }
    } catch (e) {
      console.error('Failed to generate survey QR:', e);
    }
  };

  const handleCopyLink = () => {
    navigator.clipboard.writeText(surveyShareUrl);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2500);
  };

  const handleCopyEmbed = () => {
    navigator.clipboard.writeText(embedCodeSnippet);
    setCopiedEmbed(true);
    setTimeout(() => setCopiedEmbed(false), 2500);
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.download = `survey-qr-${survey.id}.png`;
    link.href = qrDataUrl;
    link.click();
  };

  const handlePrintPoster = () => {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    document.body.appendChild(iframe);
    const doc = iframe.contentWindow?.document;
    if (!doc) {
      document.body.removeChild(iframe);
      return;
    }
    doc.open();
    doc.write(`
      <!DOCTYPE html>
      <html>
      <head>
        <title>แบบสำรวจ: ${survey.title}</title>
        <meta charset="utf-8" />
        <style>
          @import url('https://fonts.googleapis.com/css2?family=Sarabun:wght@400;600;700;800&display=swap');
          body { font-family: 'Sarabun', sans-serif; text-align: center; padding: 40px; margin: 0; }
          .poster-card { max-width: 500px; margin: 0 auto; border: 2px solid ${survey.settings.themeColor || '#2563eb'}; border-radius: 24px; padding: 36px; box-shadow: 0 10px 30px rgba(0,0,0,0.08); }
          .dept-badge { font-size: 14px; font-weight: bold; color: #475569; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 8px; }
          h1 { font-size: 22px; color: #0f172a; margin-bottom: 12px; line-height: 1.4; }
          p { font-size: 14px; color: #64748b; margin-bottom: 24px; }
          .qr-box { margin: 20px auto; width: 260px; height: 260px; }
          .qr-box img { width: 100%; height: 100%; border-radius: 12px; }
          .scan-guide { font-size: 16px; font-weight: bold; color: ${survey.settings.themeColor || '#2563eb'}; margin-top: 16px; }
          .footer-note { font-size: 12px; color: #94a3b8; margin-top: 24px; }
        </style>
      </head>
      <body>
        <div class="poster-card">
          <div class="dept-badge">สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง</div>
          <h1>${survey.title}</h1>
          <p>${survey.description || 'ขอเชิญร่วมตอบแบบสำรวจความคิดเห็น เพื่อการพัฒนาการปฏิบัติงานและการให้บริการ'}</p>
          <div class="qr-box">
            <img src="${qrDataUrl}" alt="Survey QR" />
          </div>
          <div class="scan-guide">สแกน QR Code ด้วยมือถือเพื่อตอบแบบสอบถาม</div>
          <div class="footer-note">แบบสำรวจประเมินผลและแบบตอบรับดิจิทัล สนง.ปภ.จังหวัดระยอง</div>
        </div>
      </body>
      </html>
    `);
    doc.close();
    setTimeout(() => {
      iframe.contentWindow?.focus();
      iframe.contentWindow?.print();
      setTimeout(() => {
        if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
      }, 1000);
    }, 250);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
      <div className="bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] rounded-[12px] w-full max-w-xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--vc-border)] bg-[var(--vc-surface)]">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)]">
              <Share2 className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-semibold text-base text-[var(--text-primary)]">
                แชร์และเผยแพร่แบบสำรวจ
              </h3>
              <p className="text-xs text-[var(--text-muted)] truncate max-w-sm">
                {survey.title}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-[var(--text-muted)] hover:text-[var(--text-primary)] rounded-lg hover:bg-[var(--bg-elevated)] transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tab Navigation */}
        <div className="flex border-b border-[var(--border-light)] px-6 pt-2 bg-[var(--bg-secondary)] overflow-x-auto">
          <button
            onClick={() => setActiveTab('link')}
            className={`flex items-center gap-2 pb-3 px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'link'
                ? 'border-[var(--primary-color)] text-[var(--text-primary)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Share2 className="w-4 h-4" /> ลิงก์ออนไลน์
          </button>
          <button
            onClick={() => setActiveTab('qr')}
            className={`flex items-center gap-2 pb-3 px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'qr'
                ? 'border-[var(--primary-color)] text-[var(--text-primary)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <QrCode className="w-4 h-4" /> QR Code &amp; ป้ายประชาสัมพันธ์
          </button>
          <button
            onClick={() => setActiveTab('embed')}
            className={`flex items-center gap-2 pb-3 px-3 text-xs font-semibold border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeTab === 'embed'
                ? 'border-[var(--primary-color)] text-[var(--text-primary)]'
                : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <Code className="w-4 h-4" /> ฝังในเว็บไซต์ (Embed)
          </button>
        </div>

        {/* Body Content */}
        <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto custom-scrollbar">
          {/* Hidden Canvas for QR Rendering */}
          <canvas ref={qrCanvasRef} className="hidden" />

          {activeTab === 'link' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="text-xs font-semibold text-[var(--text-secondary)] block">
                  ลิงก์สำหรับผู้ตอบแบบสำรวจ (Direct Respondent URL)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={surveyShareUrl}
                    className="flex-1 bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg px-3.5 py-2 text-xs text-[var(--text-primary)] font-mono outline-none select-all"
                  />
                  <button
                    onClick={handleCopyLink}
                    className={`flex items-center gap-1.5 px-4 py-2 rounded-[8px] font-medium text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      copiedLink
                        ? 'bg-[var(--vc-surface-subtle)] text-[var(--vc-text)] border border-[var(--vc-border-strong)]'
                        : 'bg-[var(--vc-primary-bg)] text-[var(--vc-primary-text)] hover:bg-[var(--vc-primary-hover)]'
                    }`}
                  >
                    {copiedLink ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    <span>{copiedLink ? 'คัดลอกแล้ว!' : 'คัดลอกลิงก์'}</span>
                  </button>
                </div>
              </div>

              {/* Status Notice */}
              <div className="p-4 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-xs text-[var(--text-secondary)] space-y-1.5">
                <div className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-[var(--text-muted)]" />
                  <span>ระบบรองรับการสแกนตอบผ่านสมาร์ตโฟนและแท็บเล็ตทุกอุปกรณ์ 100%</span>
                </div>
                <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                  ผู้ตอบสามารถเข้าใช้งานได้ทันทีโดยไม่ต้องติดตั้งแอปพลิเคชันเพิ่มเติม รองรับโหมดไม่ระบุตัวตน (Anonymous) หรือเชื่อมกับระบบราชการ
                </p>
              </div>

              {/* Action shortcuts */}
              <div className="flex items-center justify-between pt-2">
                <a
                  href={surveyShareUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)] hover:underline"
                >
                  <ExternalLink className="w-4 h-4" />
                  <span>เปิดหน้าจอผู้ตอบแบบสำรวจในแท็บใหม่</span>
                </a>
              </div>
            </div>
          )}

          {activeTab === 'qr' && (
            <div className="flex flex-col items-center text-center space-y-5">
              {/* QR Preview Card */}
              <div className="p-5 rounded-[10px] bg-white border border-[var(--border-light)] inline-block">
                {qrDataUrl ? (
                  <img src={qrDataUrl} alt="Survey QR" className="w-56 h-56 rounded-lg object-contain mx-auto" />
                ) : (
                  <div className="w-56 h-56 flex items-center justify-center text-slate-400 text-xs">กำลังสร้าง QR Code...</div>
                )}
                <div className="mt-3 text-[11px] font-semibold text-slate-800">
                  สแกนเพื่อตอบ: {survey.title}
                </div>
              </div>

              {/* Download / Print Buttons */}
              <div className="flex flex-wrap items-center justify-center gap-3 w-full">
                <button
                  onClick={handleDownloadQr}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] border border-[var(--border-light)] text-xs font-medium text-[var(--text-primary)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4 text-[var(--text-secondary)]" />
                  <span>ดาวน์โหลดรูปภาพ QR (PNG)</span>
                </button>
                <button
                  onClick={handlePrintPoster}
                  className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[var(--primary-color)] hover:opacity-90 text-[var(--primary-foreground)] text-xs font-semibold transition-opacity cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Printer className="w-4 h-4" />
                  <span>พิมพ์ป้ายตั้งโต๊ะ / ประชาสัมพันธ์</span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'embed' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <label className="text-xs font-semibold text-[var(--text-secondary)] block">
                  โค้ด HTML สำหรับนำไปฝังในหน้าเว็บไซต์หรือพอร์ทัลภายใน (iFrame Embed)
                </label>
                <textarea
                  readOnly
                  rows={4}
                  value={embedCodeSnippet}
                  className="w-full bg-[var(--bg-secondary)] border border-[var(--border-light)] rounded-lg p-3 text-xs text-[var(--text-primary)] font-mono outline-none select-all"
                />
              </div>
              <button
                onClick={handleCopyEmbed}
                className={`flex items-center gap-1.5 px-4 py-2 rounded-[8px] font-medium text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  copiedEmbed
                    ? 'bg-[var(--vc-surface-subtle)] text-[var(--vc-text)] border border-[var(--vc-border-strong)]'
                    : 'bg-[var(--vc-primary-bg)] text-[var(--vc-primary-text)] hover:bg-[var(--vc-primary-hover)]'
                }`}
              >
                {copiedEmbed ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copiedEmbed ? 'คัดลอกโค้ดแล้ว!' : 'คัดลอกโค้ด iFrame'}</span>
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-[var(--border-light)] bg-[var(--bg-secondary)] flex items-center justify-end">
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] hover:bg-[var(--bg-elevated)] text-xs font-medium text-[var(--text-secondary)] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            ปิดหน้าต่าง
          </button>
        </div>
      </div>
    </div>
  );
};
