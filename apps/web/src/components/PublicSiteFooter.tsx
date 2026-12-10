"use client";

import { ArrowUpRight } from "lucide-react";
import { DashboardBrandLogo } from "@/components/DashboardBrandLogo";
import { donationOptions } from "@/components/DonationPopup";
import { getLocaleContent, uiText, type KercadLocale } from "@/lib/kercadI18n";
import { reportUsage } from "@/lib/usageMetrics";

export function PublicSiteFooter({ locale }: { locale: KercadLocale }) {
  const text = getLocaleContent(locale, "about2");
  return <footer className="about2-footer">
    <div className="about2-container about2-footer-grid">
      <div className="about2-footer-intro">
        <a className="about2-footer-brand" href={`/?lang=${locale}`}><DashboardBrandLogo /><strong>{text.brand}</strong></a>
        <p>{uiText("about.description", { brand: "kerCAD" }, locale)}</p>
      </div>
      <nav aria-label={uiText("about.resources", {}, locale)}>
        <h2>{uiText("about.resources", {}, locale)}</h2>
        <a href={`/documentation?lang=${locale}`}>{uiText("about.documentation", {}, locale)}</a>
        <a href="https://github.com/pgilfernandez/kerCAD" target="_blank" rel="noopener noreferrer">{uiText("ui.editorheaderactions.github.5442e2", {}, locale)}<ArrowUpRight size={14} aria-hidden="true" /></a>
      </nav>
      <nav aria-label={uiText("about.donate", {}, locale)}>
        <h2>{uiText("about.donate", {}, locale)}</h2>
        {donationOptions.map(({ name, event, url }) => <a key={name} href={url} target="_blank" rel="noopener noreferrer" onClick={() => { void reportUsage(event); }}>{name}<ArrowUpRight size={14} aria-hidden="true" /></a>)}
      </nav>
    </div>
    <div className="about2-container about2-footer-bottom"><span>© {new Date().getFullYear()} {text.brand}</span><p>{uiText("about.credit", {}, locale)}</p></div>
  </footer>;
}
