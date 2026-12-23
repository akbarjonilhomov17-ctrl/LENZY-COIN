import realisticStudioBg from '../assets/images/lenzy_studio_bg_1798036249710.jpg';

export type AppThemeId = 'realistic';

export interface AppThemeConfig {
  id: AppThemeId;
  bgImage: string;
  bgImageClass: string;
  overlayClass: string;
  vignetteClass: string;
}

/**
 * Active visual theme for Lenzy Coin.
 * Swap ACTIVE_THEME_ID when activating future seasonal events (e.g. Christmas).
 */
export const ACTIVE_THEME_ID: AppThemeId = 'realistic';

export const APP_THEMES: Record<AppThemeId, AppThemeConfig> = {
  realistic: {
    id: 'realistic',
    bgImage: realisticStudioBg,
    bgImageClass: 'object-cover object-center brightness-[0.82] contrast-[1.06]',
    overlayClass: 'bg-gradient-to-b from-black/60 via-black/22 to-black/78',
    vignetteClass:
      'bg-[radial-gradient(ellipse_at_50%_42%,rgba(245,158,11,0.08)_0%,rgba(0,0,0,0.18)_52%,rgba(0,0,0,0.68)_100%)]',
  },
};

export const ACTIVE_THEME: AppThemeConfig = APP_THEMES[ACTIVE_THEME_ID];
