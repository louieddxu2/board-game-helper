import { useSyncExternalStore } from 'react';

/** Device-level browsing preference. Post and review actions have their own scope. */
export type SiteMode = 'wrong' | 'uncertain' | 'all';

export const SITE_MODE_STORAGE_KEY = 'site_mode';
const SITE_MODE_EVENT = 'site-mode-change';

export const SITE_TITLES = {
  wrong: '玩錯的桌遊規則',
  uncertain: '不確定的桌遊規則',
};

export const SITE_MODES: ReadonlyArray<{ value: SiteMode; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'wrong', label: SITE_TITLES.wrong },
  { value: 'uncertain', label: SITE_TITLES.uncertain },
];

export const parseSiteMode = (value: string | null): SiteMode => value === 'all' || value === 'uncertain' ? value : 'wrong';

export const gameContentMode = (preference: SiteMode, hash: string, canReadQuestions: boolean): SiteMode => {
  if (preference === 'all') return 'all';
  if (hash.startsWith('#rule-')) return 'wrong';
  if (canReadQuestions && hash.startsWith('#question-')) return 'uncertain';
  return preference;
};

export const readSiteMode = (): SiteMode => {
  try { return parseSiteMode(localStorage.getItem(SITE_MODE_STORAGE_KEY)); } catch { return 'wrong'; }
};

export const writeSiteMode = (mode: SiteMode) => {
  try { localStorage.setItem(SITE_MODE_STORAGE_KEY, mode); } catch { /* storage may be unavailable; the switch still applies until reload */ }
  memoryMode = mode;
  window.dispatchEvent(new Event(SITE_MODE_EVENT));
};

// Holds this page view's switch so it still applies when storage is blocked; another tab's change clears it.
let memoryMode: SiteMode | undefined;
const snapshot = () => memoryMode ?? readSiteMode();

const subscribe = (onChange: () => void) => {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== SITE_MODE_STORAGE_KEY) return;
    memoryMode = undefined;
    onChange();
  };
  window.addEventListener(SITE_MODE_EVENT, onChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(SITE_MODE_EVENT, onChange);
    window.removeEventListener('storage', onStorage);
  };
};

/** The stored mode; callers gate it by who may use the uncertain side. */
export const useStoredSiteMode = () => useSyncExternalStore(subscribe, snapshot, () => 'wrong' as SiteMode);
