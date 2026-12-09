"use client";

import { useEffect, useSyncExternalStore } from "react";
import { applyAppLocale, getCurrentLocale, LOCALE_CHANGE_EVENT, LOCALE_STORAGE_KEY, normalizeKercadLocale, getInitialLocale, getSystemLocale, getLocalePreference, type KercadLocale } from "@/lib/kercadI18n";

function activateLocale(locale: KercadLocale) {
  const url = new URL(window.location.href);
  url.searchParams.set("lang", locale);
  window.history.replaceState(window.history.state, "", url);
  applyAppLocale(locale);
}

function subscribe(listener: () => void) {
  const sync = (event: StorageEvent) => {
    if (event.key === LOCALE_STORAGE_KEY || event.key === null) {
      try { activateLocale(getInitialLocale()); } catch { /* Keep the active language. */ }
    }
  };
  window.addEventListener(LOCALE_CHANGE_EVENT, listener);
  const languageChanged = () => { if (getLocalePreference() === "system") activateLocale(getSystemLocale()); };
  window.addEventListener("languagechange", languageChanged);
  window.addEventListener("storage", sync);
  return () => { window.removeEventListener(LOCALE_CHANGE_EVENT, listener); window.removeEventListener("storage", sync); window.removeEventListener("languagechange", languageChanged); };
}

export function useAppLocale() {
  const locale = useSyncExternalStore(subscribe, getCurrentLocale, (): KercadLocale => "en");
  useEffect(() => {
    try {
      if (!localStorage.getItem(LOCALE_STORAGE_KEY) && !new URLSearchParams(window.location.search).has("lang")) {
        localStorage.setItem(LOCALE_STORAGE_KEY, "system");
      }
    } catch { /* Browser preferences also work when storage is blocked. */ }
    applyAppLocale(getInitialLocale());
  }, []);
  const setLocale = (value: KercadLocale) => {
    const next = normalizeKercadLocale(value);
    try { localStorage.setItem(LOCALE_STORAGE_KEY, next); } catch { /* Apply for this session. */ }
    activateLocale(next);
  };
  return [locale, setLocale] as const;
}

export function useSystemLocalePreference() {
  const preference = useSyncExternalStore(subscribe, getLocalePreference, () => "system" as const);
  const selectSystem = () => {
    try { localStorage.setItem(LOCALE_STORAGE_KEY, "system"); } catch { /* Apply for this session. */ }
    activateLocale(getSystemLocale());
  };
  return [preference, selectSystem] as const;
}
