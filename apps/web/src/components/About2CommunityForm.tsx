"use client";

import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useAccessibleDialog } from "@/components/useAccessibleDialog";
import { uiText, type KercadLocale } from "@/lib/kercadI18n";

export function About2CommunityForm({ locale, onClose }: { locale: KercadLocale; onClose: () => void }) {
  const dialog = useAccessibleDialog<HTMLFormElement>(true, onClose);
  const t = (key: Parameters<typeof uiText>[0]) => uiText(key, {}, locale);
  return createPortal(<div className="about2-form-backdrop" onPointerDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <form ref={dialog} className="about2-community-form" role="dialog" aria-modal="true" aria-labelledby="about2-community-form-title" aria-describedby="about2-community-form-notice" tabIndex={-1} onSubmit={(event) => event.preventDefault()}>
      <header><h2 id="about2-community-form-title">{t("about2.formTitle")}</h2><button type="button" aria-label={t("common.close")} onClick={onClose}><X size={20} /></button></header>
      <p className="about2-form-recipient">{t("about2.formRecipient")}</p>
      <label>{t("about2.formEmail")}<input type="email" name="email" autoComplete="email" required maxLength={254} /></label>
      <label>{t("about2.formSubject")}<input name="subject" required maxLength={160} /></label>
      <label>{t("about2.formBody")}<textarea name="body" required rows={6} maxLength={5000} /></label>
      <p id="about2-community-form-notice" role="status">{t("about2.formPending")}</p>
      <footer><button type="button" onClick={onClose}>{t("common.cancel")}</button><button type="submit" disabled>{t("about2.formSend")}</button></footer>
    </form>
  </div>, document.body);
}
