import realisticStudioBg from '../assets/images/lenzy_studio_bg_1798036249710.jpg';
import christmasIceBg from '../assets/images/lenzy_ice_winter_bg_1798114722651.jpg';
import frozenIceOverlayImg from '../assets/images/frozen_ice_overlay_1798115211921.jpg';
import santaHatImg from '../assets/images/santa_hat_transparent.png';

export type AppThemeId = 'realistic' | 'christmas';

export interface AppThemeConfig {
  id: AppThemeId;
  nameUz: string;
  bgImage: string;
  bgImageClass: string;
  overlayClass: string;
  vignetteClass: string;
  outerBgClass: string;
  shellBgClass: string;
  showSnow: boolean;
  isChristmas: boolean;
}

/**
 * Christmas Event runs through the end of December 2026
 * and automatically ends entering January 1, 2027 00:00 (Asia/Tashkent, UTC+5).
 */
export const CHRISTMAS_EVENT_END_MS = new Date('2027-01-01T00:00:00+05:00').getTime();

export const FROZEN_ICE_OVERLAY = frozenIceOverlayImg;
export const SANTA_HAT_IMG = santaHatImg;

export function isChristmasEventActive(nowMs: number = Date.now()): boolean {
  return nowMs < CHRISTMAS_EVENT_END_MS;
}

export const APP_THEMES: Record<AppThemeId, AppThemeConfig> = {
  realistic: {
    id: 'realistic',
    nameUz: 'Realistik',
    bgImage: realisticStudioBg,
    bgImageClass: 'object-cover object-center brightness-[0.82] contrast-[1.06]',
    overlayClass: 'bg-gradient-to-b from-black/60 via-black/22 to-black/78',
    vignetteClass:
      'bg-[radial-gradient(ellipse_at_50%_42%,rgba(245,158,11,0.08)_0%,rgba(0,0,0,0.18)_52%,rgba(0,0,0,0.68)_100%)]',
    outerBgClass: 'bg-[#070605]',
    shellBgClass: 'bg-[#0b0908] border-amber-200/10',
    showSnow: false,
    isChristmas: false,
  },
  christmas: {
    id: 'christmas',
    nameUz: 'Qishki Event',
    bgImage: christmasIceBg,
    bgImageClass: 'object-cover object-center brightness-[0.88] contrast-[1.06] saturate-[1.08]',
    overlayClass: 'bg-gradient-to-b from-[#020814]/58 via-[#041022]/22 to-[#02060f]/76',
    vignetteClass:
      'bg-[radial-gradient(ellipse_at_50%_44%,rgba(125,211,252,0.12)_0%,rgba(56,189,248,0.07)_36%,rgba(2,6,18,0.6)_100%)]',
    outerBgClass: 'bg-[#030812]',
    shellBgClass: 'bg-[#040c18] border-sky-200/20',
    showSnow: true,
    isChristmas: true,
  },
};

export function getActiveTheme(nowMs: number = Date.now()): AppThemeConfig {
  return isChristmasEventActive(nowMs) ? APP_THEMES.christmas : APP_THEMES.realistic;
}

export const ACTIVE_THEME_ID: AppThemeId = isChristmasEventActive() ? 'christmas' : 'realistic';
export const ACTIVE_THEME: AppThemeConfig = getActiveTheme();
