// @ts-check
// The four looks (assessment D-1, UX-2): Aurora (dark, the chosen direction), Midnight (navy, teal and violet),
// Light (warm ivory) and Field (high contrast and larger targets, for receiving bays and kitchens in daylight).
import { lang } from './i18n.js';

export const THEMES = /** @type {const} */ (['aurora', 'midnight', 'light', 'field']);
const NAMES = { aurora: ['Aurora', 'أورورا'], midnight: ['Midnight', 'منتصف الليل'], light: ['Light', 'فاتح'], field: ['Field', 'ميداني'] };
export const current = () => /** @type {typeof THEMES[number]} */ (document.documentElement.getAttribute('data-theme') || 'aurora');
export const themeName = () => NAMES[current()]?.[lang === 'ar' ? 1 : 0] || 'Aurora';
export function applyTheme(/** @type {string} */ t) {
  const v = THEMES.includes(/** @type {any} */ (t)) ? t : 'aurora';
  document.documentElement.setAttribute('data-theme', v);
  const meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.setAttribute('content', { aurora: '#07090C', midnight: '#101C2C', light: '#F8FAF8', field: '#FFFFFF' }[v] || '#07090C');
  try { localStorage.setItem('kulfa_theme', v); } catch { /* per-viewer convenience only */ }
}
export const cycleTheme = () => applyTheme(THEMES[(THEMES.indexOf(current()) + 1) % THEMES.length]);
