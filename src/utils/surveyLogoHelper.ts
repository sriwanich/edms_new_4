export interface SystemBrandingInfo {
  orgName: string;
  garudaLogoUrl: string;
  ddpmLogoUrl: string;
  rayongLogoUrl: string;
  systemOrgLogoUrl: string;
  hasCustomGaruda?: boolean;
  address?: string;
  phone?: string;
  email?: string;
}

export function getSystemBrandingInfo(): SystemBrandingInfo {
  let settings: any = {};
  if (typeof window !== 'undefined') {
    try {
      const raw = localStorage.getItem('moi_settings');
      if (raw) settings = JSON.parse(raw);
    } catch {
      settings = {};
    }
  }
  const logoUrl = settings.logoUrl || '/saraban/ddpm-logo.svg';
  const customGaruda = settings.garuda15Url || settings.garuda30Url || '';
  const garudaUrl = customGaruda || '/saraban/garuda-authentic-clean.png';

  return {
    orgName: settings.orgName || 'สำนักงานป้องกันและบรรเทาสาธารณภัยจังหวัดระยอง',
    garudaLogoUrl: garudaUrl,
    ddpmLogoUrl: '/saraban/ddpm-logo.svg',
    rayongLogoUrl: logoUrl,
    systemOrgLogoUrl: logoUrl,
    hasCustomGaruda: Boolean(customGaruda),
    address: settings.address || '',
    phone: settings.phone || '',
    email: settings.email || '',
  };
}

export function getResolvedSurveyLogoUrl(
  headerLogoType?: string | null,
  customLogoUrl?: string | null,
  resolvedLogoUrl?: string | null
): string | null {
  if (resolvedLogoUrl) return resolvedLogoUrl;
  if (headerLogoType === 'none') return null;
  if (headerLogoType === 'custom' && customLogoUrl) return customLogoUrl;
  const branding = getSystemBrandingInfo();
  if (headerLogoType === 'garuda') return branding.garudaLogoUrl;
  if (headerLogoType === 'rayong' || headerLogoType === 'province') return branding.rayongLogoUrl;
  if (headerLogoType === 'ddpm') return branding.ddpmLogoUrl;
  return customLogoUrl || branding.ddpmLogoUrl;
}
