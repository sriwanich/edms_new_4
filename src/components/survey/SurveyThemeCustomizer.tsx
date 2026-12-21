import React, { useState } from 'react';
import { 
  Palette, 
  Sparkles, 
  Check, 
  Image as ImageIcon, 
  Type, 
  Square, 
  Layers, 
  Sun, 
  Moon, 
  Calendar, 
  MapPin, 
  Phone, 
  Clock, 
  FileCheck,
  Zap,
  Shield,
  Crown,
  Leaf,
  Heart,
  Waves,
  AlertTriangle,
  Building2,
  Upload,
  RefreshCw,
  CheckCircle2,
  Link2,
  X
} from 'lucide-react';
import { SurveySettings, SurveyThemeConfig } from '../../types/survey';
import { 
  SURVEY_THEME_PRESETS, 
  getMergedThemeConfig, 
  getFontFamilyClass, 
  getBorderRadiusClass, 
  getCardShadowClass 
} from '../../data/surveyThemes';
import { getSystemBrandingInfo, getResolvedSurveyLogoUrl } from '../../utils/surveyLogoHelper';

interface SurveyThemeCustomizerProps {
  settings: SurveySettings;
  onChangeSettings: (newSettings: SurveySettings) => void;
  department?: string;
  onChangeDepartment?: (department: string) => void;
}

const PRESET_ICONS: Record<string, any> = {
  Shield,
  AlertTriangle,
  Crown,
  Leaf,
  Moon,
  Heart,
  Waves,
  Zap
};

const COLOR_SWATCHES = [
  { label: 'น้ำเงินกรมท่า (ปภ.)', hex: '#1e3a8a' },
  { label: 'ฟ้าครามระยอง', hex: '#0284c7' },
  { label: 'ส้มแสดเตือนภัย', hex: '#ea580c' },
  { label: 'เขียวเอเมอรัลด์', hex: '#047857' },
  { label: 'ม่วงกษัตริย์', hex: '#6b21a8' },
  { label: 'ชมพูกุหลาบ', hex: '#e11d48' },
  { label: 'ทองคำพรีเมียม', hex: '#d97706' },
  { label: 'เทาดำไทเทเนียม', hex: '#0f172a' },
];

export const SurveyThemeCustomizer: React.FC<SurveyThemeCustomizerProps> = ({
  settings,
  onChangeSettings,
  department,
  onChangeDepartment
}) => {
  const [brandingInfo, setBrandingInfo] = useState(() => getSystemBrandingInfo());
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const currentTheme = getMergedThemeConfig(settings.themeConfig, settings.themeColor);

  // Re-sync with System Settings
  const handleRefreshSystemBranding = () => {
    const latest = getSystemBrandingInfo();
    setBrandingInfo(latest);
    if (onChangeDepartment && (!department || department.trim() === '')) {
      onChangeDepartment(latest.orgName);
    }
    setSyncMessage('อัปเดตข้อมูลตราสัญลักษณ์และชื่อองค์กรจากระบบเรียบร้อยแล้ว');
    setTimeout(() => setSyncMessage(null), 3500);
  };

  // Helper to update theme config
  const updateTheme = (patch: Partial<SurveyThemeConfig>) => {
    const updatedTheme: SurveyThemeConfig = {
      ...(settings.themeConfig || {}),
      ...patch,
      presetId: patch.presetId || 'custom'
    };

    onChangeSettings({
      ...settings,
      themeColor: updatedTheme.primaryColor || settings.themeColor,
      themeConfig: updatedTheme
    });
  };

  // Select Preset
  const handleSelectPreset = (presetId: string) => {
    const found = SURVEY_THEME_PRESETS.find(p => p.id === presetId);
    if (found) {
      onChangeSettings({
        ...settings,
        themeColor: found.config.primaryColor || settings.themeColor,
        themeConfig: { ...found.config }
      });
    }
  };

  // Handle Custom Logo Upload
  const handleLogoFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 5 * 1024 * 1024) {
      setUploadError('ขนาดไฟล์ต้องไม่เกิน 5MB');
      return;
    }

    setUploadError(null);
    setIsUploadingLogo(true);
    const reader = new FileReader();
    reader.onload = (event) => {
      const dataUrl = event.target?.result as string;
      onChangeSettings({
        ...settings,
        headerLogoType: 'custom',
        customLogoUrl: dataUrl
      });
      setIsUploadingLogo(false);
    };
    reader.onerror = () => {
      setUploadError('เกิดข้อผิดพลาดในการอ่านไฟล์รูปภาพ');
      setIsUploadingLogo(false);
    };
    reader.readAsDataURL(file);
  };

  // Resolved logo for live preview
  const previewLogoUrl = getResolvedSurveyLogoUrl(settings.headerLogoType, settings.customLogoUrl);
  const displayOrgTitle = department || brandingInfo.orgName;

  return (
    <div className="space-y-8 text-left animate-fade-in pb-12">
      {/* Top Banner */}
      <div className="p-5 rounded-[10px] bg-[var(--bg-card)] text-[var(--text-primary)] border border-[var(--border-light)] relative overflow-hidden">
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-md bg-[var(--bg-elevated)] text-[var(--text-secondary)] text-xs font-semibold border border-[var(--border-light)]">
              <Sparkles className="w-3.5 h-3.5" />
              <span>การตั้งค่าธีมและเอกลักษณ์องค์กร (Theme & Branding)</span>
            </div>
            <h2 className="text-lg sm:text-xl font-semibold tracking-tight text-[var(--text-primary)]">
              ออกแบบธีม & ตราสัญลักษณ์หน่วยงาน (DDPM / Official Crest)
            </h2>
            <p className="text-xs text-[var(--text-secondary)] max-w-2xl leading-relaxed">
              ดึงรูปโลโก้ ตราครุฑ ตรา ปภ. และชื่อหน่วยงานจากตั้งค่าระบบ (System Settings) และผู้ดูแลองค์กรโดยอัตโนมัติ
            </p>
          </div>

          <button
            type="button"
            onClick={handleRefreshSystemBranding}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[var(--primary-color)] text-[var(--primary-foreground)] hover:opacity-90 font-semibold text-xs transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw className="w-4 h-4" />
            <span>ดึงค่าจากระบบผู้ดูแลองค์กร</span>
          </button>
        </div>

        {syncMessage && (
          <div className="mt-3 p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-600 dark:text-emerald-400 text-xs flex items-center gap-2 animate-fade-in">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{syncMessage}</span>
          </div>
        )}
        {uploadError && (
          <div className="mt-3 p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-600 dark:text-rose-400 text-xs flex items-center justify-between gap-2">
            <span>{uploadError}</span>
            <button type="button" onClick={() => setUploadError(null)} className="underline text-[11px] cursor-pointer">ปิด</button>
          </div>
        )}
      </div>

      {/* 1. Theme Presets Gallery */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--text-primary)] flex items-center gap-2">
            <Palette className="w-4 h-4 text-[var(--text-secondary)]" />
            <span>ตัวอย่างแม่แบบ Theme สำเร็จรูป (Theme Presets)</span>
          </h3>
          <span className="text-xs text-[var(--text-muted)]">
            คลิกเพื่อใช้ธีมตั้งต้น
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {SURVEY_THEME_PRESETS.map((preset) => {
            const isSelected = currentTheme.presetId === preset.id;
            const IconComp = PRESET_ICONS[preset.icon] || Palette;

            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                className={`group relative p-3.5 rounded-[10px] border text-left transition-colors cursor-pointer flex flex-col justify-between h-full ${
                  isSelected
                    ? 'border-[var(--border-strong)] bg-[var(--bg-secondary)]'
                    : 'border-[var(--border-light)] bg-[var(--bg-card)] hover:border-[var(--border-medium)]'
                }`}
              >
                {/* Header Preview Bar */}
                <div className={`h-12 w-full rounded-lg bg-gradient-to-r ${preset.previewGradient} p-2 flex items-center justify-between text-white relative overflow-hidden mb-3`}>
                  <div className="flex items-center gap-1.5 relative z-10">
                    <IconComp className="w-4 h-4" />
                    <span className="text-[11px] font-bold truncate">{preset.badgeText}</span>
                  </div>
                  {isSelected && (
                    <div className="w-5 h-5 rounded-md bg-white text-slate-900 flex items-center justify-center shrink-0 relative z-10">
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                    </div>
                  )}
                </div>

                {/* Preset Info */}
                <div>
                  <h4 className="text-xs font-semibold text-[var(--text-primary)]">
                    {preset.name}
                  </h4>
                  <p className="text-[11px] text-[var(--text-secondary)] mt-1 line-clamp-2 leading-relaxed">
                    {preset.description}
                  </p>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column: Customization Controls */}
        <div className="lg:col-span-2 space-y-6">
          
          {/* Section 1: Organization Crest & Branding (ตราสัญลักษณ์ & เอกลักษณ์องค์กร) */}
          <div className="p-5 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-5">
            <div className="flex items-center justify-between pb-2.5 border-b border-[var(--border-light)]">
              <h3 className="text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wider flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[var(--text-secondary)]" />
                <span>1. ตราสัญลักษณ์ & เอกลักษณ์องค์กร (Theme & Organization Branding)</span>
              </h3>
              <span className="px-2 py-0.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-secondary)] text-[10px] font-semibold whitespace-nowrap shrink-0">
                ดึงรูปจากระบบผู้ดูแลองค์กร
              </span>
            </div>

            {/* Department / Org Name Field */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold text-[var(--text-primary)] block">
                  ชื่อหน่วยงานบนหัวแบบสำรวจ (Organization / Department Name):
                </label>
                {onChangeDepartment && (
                  <button
                    type="button"
                    onClick={() => onChangeDepartment(brandingInfo.orgName)}
                    className="text-[11px] font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>ใช้ชื่อระบบ ({brandingInfo.orgName.slice(0, 25)}...)</span>
                  </button>
                )}
              </div>
              <input
                type="text"
                value={department || ''}
                onChange={(e) => onChangeDepartment?.(e.target.value)}
                placeholder="เช่น สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง"
                className="w-full px-3.5 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] focus:border-[var(--border-strong)] text-xs font-semibold text-[var(--text-primary)] outline-none transition-colors"
              />
            </div>

            {/* Header Logo Type Selection Grid */}
            <div className="space-y-3">
              <label className="text-xs font-semibold text-[var(--text-primary)] block">
                เลือกตราสัญลักษณ์หัวแบบสำรวจ (Official Crest / Agency Logo):
              </label>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {/* 1. Garuda Official */}
                <button
                  type="button"
                  onClick={() => onChangeSettings({ ...settings, headerLogoType: 'garuda' })}
                  className={`p-3 rounded-lg border text-center transition-colors cursor-pointer relative flex flex-col items-center justify-between h-28 ${
                    settings.headerLogoType === 'garuda'
                      ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)]'
                      : 'border-[var(--border-light)] bg-[var(--bg-secondary)] hover:border-[var(--border-medium)]'
                  }`}
                >
                  <img 
                    src={brandingInfo.garudaLogoUrl} 
                    alt="Garuda" 
                    className="w-10 h-10 object-contain mx-auto" 
                  />
                  <div>
                    <span className="text-xs font-semibold block text-[var(--text-primary)]">ตราครุฑระบบ</span>
                    <span className="text-[10px] text-[var(--text-muted)] block">
                      {brandingInfo.hasCustomGaruda ? 'ไฟล์จากตั้งค่าระบบ' : 'มาตรฐานราชการ'}
                    </span>
                  </div>
                  {settings.headerLogoType === 'garuda' && (
                    <div className="absolute top-1.5 right-1.5 w-4 h-4 rounded-md bg-[var(--primary-color)] text-[var(--primary-foreground)] flex items-center justify-center text-[10px]">✓</div>
                  )}
                </button>

                {/* 2. DDPM Official Crest */}
                <button
                  type="button"
                  onClick={() => onChangeSettings({ ...settings, headerLogoType: 'ddpm' })}
                  className={`p-3 rounded-lg border text-center transition-colors cursor-pointer relative flex flex-col items-center justify-between h-28 ${
                    settings.headerLogoType === 'ddpm'
                      ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)]'
                      : 'border-[var(--border-light)] bg-[var(--bg-secondary)] hover:border-[var(--border-medium)]'
                  }`}
                >
                  <img 
                    src={brandingInfo.ddpmLogoUrl} 
                    alt="DDPM Crest" 
                    className="w-10 h-10 object-contain mx-auto" 
                  />
                  <div>
                    <span className="text-xs font-semibold block text-[var(--text-primary)]">ตรา กรม ปภ.</span>
                    <span className="text-[10px] text-[var(--text-muted)] block">โลโก้ทางการ ปภ.</span>
                  </div>
                  {settings.headerLogoType === 'ddpm' && (
                    <div className="absolute top-1.5 right-1.5 w-4 h-4 rounded-md bg-[var(--primary-color)] text-[var(--primary-foreground)] flex items-center justify-center text-[10px]">✓</div>
                  )}
                </button>

                {/* 3. Rayong Provincial Seal */}
                <button
                  type="button"
                  onClick={() => onChangeSettings({ ...settings, headerLogoType: 'rayong' })}
                  className={`p-3 rounded-lg border text-center transition-colors cursor-pointer relative flex flex-col items-center justify-between h-28 ${
                    settings.headerLogoType === 'rayong'
                      ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)]'
                      : 'border-[var(--border-light)] bg-[var(--bg-secondary)] hover:border-[var(--border-medium)]'
                  }`}
                >
                  <img 
                    src={brandingInfo.rayongLogoUrl} 
                    alt="Rayong Seal" 
                    className="w-10 h-10 object-contain mx-auto" 
                  />
                  <div>
                    <span className="text-xs font-semibold block text-[var(--text-primary)]">ตราประจำจังหวัด</span>
                    <span className="text-[10px] text-[var(--text-muted)] block">ตราจังหวัดระยอง</span>
                  </div>
                  {settings.headerLogoType === 'rayong' && (
                    <div className="absolute top-1.5 right-1.5 w-4 h-4 rounded-md bg-[var(--primary-color)] text-[var(--primary-foreground)] flex items-center justify-center text-[10px]">✓</div>
                  )}
                </button>

                {/* 4. System / Custom Org Logo */}
                <button
                  type="button"
                  onClick={() => onChangeSettings({ ...settings, headerLogoType: 'custom' })}
                  className={`p-3 rounded-lg border text-center transition-colors cursor-pointer relative flex flex-col items-center justify-between h-28 ${
                    settings.headerLogoType === 'custom'
                      ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)]'
                      : 'border-[var(--border-light)] bg-[var(--bg-secondary)] hover:border-[var(--border-medium)]'
                  }`}
                >
                  <img 
                    src={settings.customLogoUrl || brandingInfo.systemOrgLogoUrl} 
                    alt="System Org Logo" 
                    className="w-10 h-10 object-contain mx-auto" 
                  />
                  <div>
                    <span className="text-xs font-semibold block text-[var(--text-primary)]">ตราสัญลักษณ์หน่วยงาน</span>
                    <span className="text-[10px] text-[var(--text-muted)] block truncate max-w-[100px]">
                      {settings.customLogoUrl ? 'ไฟล์อัปโหลดเฉพาะ' : 'โลโก้จากตั้งค่าระบบ'}
                    </span>
                  </div>
                  {settings.headerLogoType === 'custom' && (
                    <div className="absolute top-1.5 right-1.5 w-4 h-4 rounded-md bg-[var(--primary-color)] text-[var(--primary-foreground)] flex items-center justify-center text-[10px]">✓</div>
                  )}
                </button>

                {/* 5. None */}
                <button
                  type="button"
                  onClick={() => onChangeSettings({ ...settings, headerLogoType: 'none' })}
                  className={`p-3 rounded-lg border text-center transition-colors cursor-pointer relative flex flex-col items-center justify-between h-28 ${
                    settings.headerLogoType === 'none'
                      ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)]'
                      : 'border-[var(--border-light)] bg-[var(--bg-secondary)] hover:border-[var(--border-medium)]'
                  }`}
                >
                  <div className="w-10 h-10 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] flex items-center justify-center text-xs font-bold text-[var(--text-muted)] my-auto">
                    ✕
                  </div>
                  <div>
                    <span className="text-xs font-semibold block text-[var(--text-primary)]">ไม่แสดงตรา</span>
                    <span className="text-[10px] text-[var(--text-muted)] block">เน้นชื่ออย่างเดียว</span>
                  </div>
                  {settings.headerLogoType === 'none' && (
                    <div className="absolute top-1.5 right-1.5 w-4 h-4 rounded-md bg-[var(--primary-color)] text-[var(--primary-foreground)] flex items-center justify-center text-[10px]">✓</div>
                  )}
                </button>
              </div>
            </div>

            {/* Custom Logo Upload & URL Box (if custom is active or user wants to specify custom) */}
            {settings.headerLogoType === 'custom' && (
              <div className="p-4 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                    <ImageIcon className="w-4 h-4 text-[var(--text-secondary)]" />
                    <span>อัปโหลดหรือระบุลิงก์ตราสัญลักษณ์เฉพาะฟอร์มนี้:</span>
                  </span>
                  {settings.customLogoUrl && (
                    <button
                      type="button"
                      onClick={() => onChangeSettings({ ...settings, customLogoUrl: undefined })}
                      className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>คืนค่าเป็นโลโก้ระบบ</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                  {/* File Upload Button */}
                  <label className="flex items-center justify-center gap-2 p-2.5 rounded-lg border border-dashed border-[var(--border-medium)] bg-[var(--bg-card)] hover:bg-[var(--bg-elevated)] cursor-pointer transition-colors font-semibold text-[var(--text-primary)]">
                    <Upload className="w-4 h-4" />
                    <span>{isUploadingLogo ? 'กำลังอ่านไฟล์...' : 'เลือกไฟล์รูปภาพ (PNG/JPG/SVG)'}</span>
                    <input 
                      type="file" 
                      accept="image/*" 
                      onChange={handleLogoFileUpload} 
                      className="hidden" 
                    />
                  </label>

                  {/* URL Input */}
                  <div className="flex items-center gap-2">
                    <Link2 className="w-4 h-4 text-[var(--text-muted)] shrink-0" />
                    <input
                      type="text"
                      value={settings.customLogoUrl || ''}
                      onChange={(e) => onChangeSettings({ ...settings, customLogoUrl: e.target.value })}
                      placeholder="https://example.com/logo.png"
                      className="w-full px-3 py-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border-light)] focus:border-[var(--border-strong)] text-xs font-mono text-[var(--text-primary)] outline-none"
                    />
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Section 2: Color Palette Customization */}
          <div className="p-5 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-4">
            <h3 className="text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wider flex items-center gap-2">
              <Palette className="w-4 h-4 text-[var(--text-secondary)]" />
              <span>2. สีและโทนเน้นหลัก (Color Palette)</span>
            </h3>

            {/* Quick Swatches */}
            <div className="space-y-2">
              <label className="text-xs font-semibold text-[var(--text-secondary)]">จานสีมาตรฐาน (Quick Swatches):</label>
              <div className="flex flex-wrap gap-2">
                {COLOR_SWATCHES.map((s) => (
                  <button
                    key={s.hex}
                    type="button"
                    onClick={() => updateTheme({ primaryColor: s.hex })}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                      currentTheme.primaryColor === s.hex
                        ? 'border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)] font-semibold'
                        : 'border-[var(--border-light)] bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span className="w-3 h-3 rounded-full border border-black/10 shrink-0" style={{ backgroundColor: s.hex }} />
                    <span>{s.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Custom Pickers */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div>
                <label className="text-xs font-semibold text-[var(--text-primary)] mb-1.5 block">สีหลัก (Primary Color):</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={currentTheme.primaryColor}
                    onChange={(e) => updateTheme({ primaryColor: e.target.value })}
                    className="w-10 h-10 rounded-lg cursor-pointer border border-[var(--border-light)] p-1 bg-transparent"
                  />
                  <input
                    type="text"
                    value={currentTheme.primaryColor}
                    onChange={(e) => updateTheme({ primaryColor: e.target.value })}
                    className="flex-1 px-3 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-xs font-mono uppercase text-[var(--text-primary)] outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-[var(--text-primary)] mb-1.5 block">สีพื้นหลังแคนวาส (Canvas Background):</label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={currentTheme.bgColor}
                    onChange={(e) => updateTheme({ bgColor: e.target.value })}
                    className="w-10 h-10 rounded-lg cursor-pointer border border-[var(--border-light)] p-1 bg-transparent"
                  />
                  <input
                    type="text"
                    value={currentTheme.bgColor}
                    onChange={(e) => updateTheme({ bgColor: e.target.value })}
                    className="flex-1 px-3 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-xs font-mono uppercase text-[var(--text-primary)] outline-none"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Section 3: Typography & Shape Styling */}
          <div className="p-5 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-4">
            <h3 className="text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wider flex items-center gap-2">
              <Type className="w-4 h-4 text-[var(--text-secondary)]" />
              <span>3. รูปแบบอักษรและความโค้งมน (Typography & Shapes)</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Font Selection */}
              <div>
                <label className="text-xs font-semibold text-[var(--text-primary)] mb-1.5 block">แบบอักษร (Font Family):</label>
                <select
                  value={currentTheme.fontFamily}
                  onChange={(e) => updateTheme({ fontFamily: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer outline-none"
                >
                  <option value="sarabun">Sarabun (สารบรรณ - มาตรฐานราชการ)</option>
                  <option value="prompt">Prompt (พร้อม - สโมสรโมเดิร์น)</option>
                  <option value="kanit">Kanit (คณิต - คมชัดล้ำสมัย)</option>
                  <option value="noto_sans">Noto Sans Thai (เนียนสบายตา)</option>
                  <option value="inter">Inter / Standard (สากล)</option>
                </select>
              </div>

              {/* Border Radius */}
              <div>
                <label className="text-xs font-semibold text-[var(--text-primary)] mb-1.5 block">ความโค้งมนของกล่อง (Border Radius):</label>
                <select
                  value={currentTheme.borderRadius}
                  onChange={(e) => updateTheme({ borderRadius: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer outline-none"
                >
                  <option value="none">เหลี่ยมตรงคมชัด (0px - Cyber/Formal)</option>
                  <option value="sm">มนเล็กน้อย (8px - Soft Compact)</option>
                  <option value="md">มนมาตรฐาน (12px - Balanced)</option>
                  <option value="xl">มนโค้งสไตล์แอป (16px - Modern App)</option>
                  <option value="full">มนโค้งมนทรงแคปซูล (24px - Pill Soft)</option>
                </select>
              </div>
            </div>

            {/* Header Style & Pattern */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div>
                <label className="text-xs font-semibold text-[var(--text-primary)] mb-1.5 block">สไตล์สีแบนเนอร์ส่วนหัว (Header Style):</label>
                <select
                  value={currentTheme.headerStyle}
                  onChange={(e) => updateTheme({ headerStyle: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer outline-none"
                >
                  <option value="gradient">ไล่เฉดสีทูโทน (Linear Gradient)</option>
                  <option value="solid">สีทึบเรียบหรู (Solid Color)</option>
                  <option value="banner_pattern">ลวดลายการ์ด (Textured Pattern)</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-[var(--text-primary)] mb-1.5 block">ลวดลายพื้นหลังแบนเนอร์ (Header Pattern):</label>
                <select
                  value={currentTheme.headerPattern}
                  onChange={(e) => updateTheme({ headerPattern: e.target.value as any })}
                  className="w-full px-3 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-xs font-semibold text-[var(--text-primary)] cursor-pointer outline-none"
                >
                  <option value="thai_motif">ลายไทยประยุกต์ / ตราครุฑ (Thai Elegance)</option>
                  <option value="waves">ลายคลื่นน้ำเตือนภัย (Disaster Waves)</option>
                  <option value="grid">ลายตารางเทคโนโลยี (Tech Grid)</option>
                  <option value="dots">ลายจุดมินิมอล (Subtle Dots)</option>
                  <option value="none">ไม่มีลวดลาย (None)</option>
                </select>
              </div>
            </div>
          </div>

          {/* Section 4: RSVP & Attendance Form Settings */}
          <div className="p-5 rounded-[10px] bg-[var(--bg-card)] border border-[var(--border-light)] space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-[var(--text-primary)] uppercase tracking-wider flex items-center gap-2">
                <FileCheck className="w-4 h-4 text-[var(--text-secondary)]" />
                <span>4. ตั้งค่าแบบตอบรับเข้าร่วมงาน / รับทราบคำสั่ง (RSVP & Acknowledgment)</span>
              </h3>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={!!settings.isRsvpForm}
                  onChange={(e) => onChangeSettings({
                    ...settings,
                    isRsvpForm: e.target.checked,
                    showRsvpReceipt: e.target.checked
                  })}
                  className="sr-only peer"
                />
                <div className="w-9 h-5 bg-[var(--border-medium)] peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-[var(--border-light)] after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-[var(--primary-color)]"></div>
              </label>
            </div>

            {settings.isRsvpForm && (
              <div className="space-y-3 pt-2 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="font-semibold text-[var(--text-primary)] mb-1 block">ชื่อกิจกรรม / ประกาศคำสั่ง:</label>
                    <input
                      type="text"
                      value={settings.rsvpEventTitle || ''}
                      onChange={(e) => onChangeSettings({ ...settings, rsvpEventTitle: e.target.value })}
                      placeholder="เช่น การประชุมสัมมนาจัดทำแผน ปภ. ระยอง"
                      className="w-full px-3 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none"
                    />
                  </div>

                  <div>
                    <label className="font-semibold text-[var(--text-primary)] mb-1 block">กำหนดการ / วันเวลากิจกรรม:</label>
                    <input
                      type="text"
                      value={settings.rsvpEventDate || ''}
                      onChange={(e) => onChangeSettings({ ...settings, rsvpEventDate: e.target.value })}
                      placeholder="เช่น 28 กันยายน 2026 (08:30 - 16:30 น.)"
                      className="w-full px-3 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none"
                    />
                  </div>

                  <div>
                    <label className="font-semibold text-[var(--text-primary)] mb-1 block">สถานที่จัดงาน / เป้าหมาย:</label>
                    <input
                      type="text"
                      value={settings.rsvpEventLocation || ''}
                      onChange={(e) => onChangeSettings({ ...settings, rsvpEventLocation: e.target.value })}
                      placeholder="เช่น ห้องประชุมศาลากลางจังหวัดระยอง"
                      className="w-full px-3 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none"
                    />
                  </div>

                  <div>
                    <label className="font-semibold text-[var(--text-primary)] mb-1 block">เบอร์โทรศัพท์ประสานงาน:</label>
                    <input
                      type="text"
                      value={settings.rsvpContactPhone || ''}
                      onChange={(e) => onChangeSettings({ ...settings, rsvpContactPhone: e.target.value })}
                      placeholder="เช่น 038-694000 ต่อ 102"
                      className="w-full px-3 py-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] text-[var(--text-primary)] outline-none"
                    />
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-light)] flex items-center justify-between gap-3">
                  <div>
                    <span className="font-semibold text-[var(--text-primary)] block">เปิดระบบออกบัตรตอบรับ (E-RSVP Ticket Receipt):</span>
                    <span className="text-[11px] text-[var(--text-secondary)]">ผู้ตอบแบบสำรวจจะได้รับบัตรตอบรับอิเล็กทรอนิกส์พร้อม QR Code หลังกดส่ง</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.showRsvpReceipt !== false}
                    onChange={(e) => onChangeSettings({ ...settings, showRsvpReceipt: e.target.checked })}
                    className="w-4 h-4 rounded accent-[var(--primary-color)] cursor-pointer shrink-0"
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Live Interactive Device Preview */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-[var(--vc-text)] flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-[var(--vc-text-muted)]" />
              <span>ตัวอย่างแสดงผลสด (Live Preview)</span>
            </h3>
            <span className="text-[10px] font-mono font-medium px-2 py-0.5 rounded-[6px] bg-[var(--vc-surface-subtle)] border border-[var(--vc-border)] text-[var(--vc-text-secondary)]">
              {currentTheme.fontFamily.toUpperCase()}
            </span>
          </div>

          {/* Simulated Mobile Device Frame */}
          <div 
            className={`p-4 rounded-[12px] border border-[var(--border-light)] shadow-sm transition-colors duration-200 ${getFontFamilyClass(currentTheme.fontFamily)}`}
            style={{ backgroundColor: currentTheme.bgColor }}
          >
            {/* Top Bar simulation */}
            <div className="w-16 h-1 bg-zinc-300 dark:bg-zinc-700 rounded-full mx-auto mb-3 opacity-60" />

            {/* Header Card Preview */}
            <div 
              className={`p-4 text-white mb-3 relative overflow-hidden ${getBorderRadiusClass(currentTheme.borderRadius)}`}
              style={{
                background: currentTheme.headerStyle === 'gradient'
                  ? `linear-gradient(135deg, ${currentTheme.headerGradientFrom || currentTheme.primaryColor}, ${currentTheme.headerGradientTo || currentTheme.accentColor})`
                  : currentTheme.primaryColor
              }}
            >
              <div className="flex items-center gap-2.5 mb-2">
                {previewLogoUrl && (
                  <img 
                    src={previewLogoUrl} 
                    alt="Logo" 
                    className="w-7 h-7 object-contain shrink-0" 
                  />
                )}
                <span className="text-[11px] font-semibold tracking-wide opacity-90 line-clamp-1">
                  {displayOrgTitle}
                </span>
              </div>
              <h4 className="text-sm font-semibold leading-snug">
                {settings.isRsvpForm ? (settings.rsvpEventTitle || 'แบบตอบรับการเข้าร่วมประชุม') : 'แบบสำรวจความคิดเห็นและความพึงพอใจ'}
              </h4>
              <p className="text-[10px] opacity-80 mt-1 line-clamp-2">
                {settings.isRsvpForm ? 'กรุณากรอกข้อมูลเพื่อออกบัตรตอบรับการเข้าร่วม' : 'แบบสำรวจข้อมูลมาตรฐานฉบับย่อ'}
              </p>
            </div>

            {/* Questions Sample Card Preview */}
            <div 
              className={`p-3.5 space-y-3 border border-zinc-200 dark:border-zinc-800 ${getBorderRadiusClass(currentTheme.borderRadius)} ${getCardShadowClass(currentTheme.cardShadow)}`}
              style={{ backgroundColor: currentTheme.cardBgColor, color: currentTheme.textColor }}
            >
              <div className="space-y-1">
                <span className="text-[10px] font-medium text-[var(--vc-text-muted)]">
                  คำถามตัวอย่างที่ 1
                </span>
                <h5 className="text-xs font-semibold">
                  {settings.isRsvpForm ? 'ยืนยันสถานะการเข้าร่วมงาน' : 'ท่านมีความพึงพอใจต่อการให้บริการระดับใด?'}
                </h5>
              </div>

              {/* Sample Option Pills */}
              <div className="space-y-1.5 text-xs">
                <div 
                  className="p-2 rounded-[8px] border flex items-center justify-between text-[11px] font-medium"
                  style={{ borderColor: currentTheme.primaryColor, backgroundColor: `${currentTheme.primaryColor}12` }}
                >
                  <span className="font-semibold" style={{ color: currentTheme.primaryColor }}>
                    {settings.isRsvpForm ? 'ตอบรับเข้าร่วมงานด้วยตนเอง' : 'มากที่สุด (5)'}
                  </span>
                  <span className="w-3.5 h-3.5 rounded-full flex items-center justify-center text-white text-[9px]" style={{ backgroundColor: currentTheme.primaryColor }}>
                    ✓
                  </span>
                </div>

                <div className="p-2 rounded-[8px] border border-zinc-200 dark:border-zinc-800 text-[11px] text-[var(--text-secondary)] opacity-75">
                  <span>{settings.isRsvpForm ? 'มอบหมายผู้แทนเข้าร่วม' : 'มาก (4)'}</span>
                </div>
              </div>

              {/* Sample Button */}
              <button
                type="button"
                className={`w-full py-2 px-3 text-xs font-semibold text-white transition-opacity cursor-default ${getBorderRadiusClass(currentTheme.borderRadius)}`}
                style={{
                  backgroundColor: currentTheme.primaryColor,
                }}
              >
                {settings.isRsvpForm ? 'ยืนยันแบบตอบรับ (Submit RSVP)' : 'ส่งแบบสำรวจ (Submit Survey)'}
              </button>
            </div>

            {/* Live RSVP Receipt Preview Banner if RSVP — Crisp Monochrome */}
            {settings.isRsvpForm && (
              <div className="mt-3 p-3 rounded-[10px] bg-[var(--vc-surface)] border border-[var(--vc-border-strong)] text-[var(--vc-text)] text-xs space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-medium text-[var(--vc-text-muted)]">ตัวอย่างตั๋วตอบรับ (E-RSVP Ticket)</span>
                  <span className="px-1.5 py-0.5 rounded-[5px] text-[9px] font-mono tabular-nums bg-[var(--vc-surface-subtle)] border border-[var(--vc-border)] text-[var(--vc-text)]">#RSVP-9812</span>
                </div>
                <div className="font-semibold text-xs truncate">
                  {settings.rsvpEventTitle || 'กิจกรรมประชุม ปภ. ระยอง'}
                </div>
                <div className="text-[10px] text-[var(--vc-text-muted)] flex items-center gap-1 font-mono tabular-nums">
                  <Calendar className="w-3 h-3 shrink-0" />
                  <span className="truncate">{settings.rsvpEventDate || '28 ก.ย. 2026'}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
