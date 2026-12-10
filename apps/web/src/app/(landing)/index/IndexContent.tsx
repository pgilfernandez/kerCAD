"use client";

import Image from "next/image";
import Markdown from "markdown-to-jsx";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowUp, ArrowUpRight, BadgeDollarSign, CodeXml, Globe, GraduationCap, HardDriveDownload, LockKeyhole, Presentation, ShieldCheck, UserRoundX } from "lucide-react";
import { HeaderToolbarIcon } from "@/components/icons";
import { DashboardBrandLogo } from "@/components/DashboardBrandLogo";
import { EditorHeaderActions } from "@/components/EditorHeaderActions";
import { About2HeroCarousel } from "@/components/About2HeroCarousel";
import { About2FeatureImage } from "@/components/About2FeatureImage";
import { About2CommunityCard } from "@/components/About2CommunityCard";
import { donationOptions } from "@/components/DonationPopup";
import { reportUsage } from "@/lib/usageMetrics";
import { getLocaleContent, uiText } from "@/lib/kercadI18n";
import { useAppLocale } from "@/lib/useAppLocale";
import { ACCENT_COLOR_PRESETS } from "@/lib/colorPalette";
import "./index.css";

const markdownOptions = { disableParsingRawHTML: true, forceInline: true, wrapper: null };
const featureColors = [8, 2, 4, 6, 7, 5, 0].map((index) => ACCENT_COLOR_PRESETS[index]);
const flavorColors = ["#647f2b", "#5476c6", "#c83f46", "#d9843d"];
const essentialIcons = [BadgeDollarSign, CodeXml, Globe, HardDriveDownload, UserRoundX, ShieldCheck, LockKeyhole];
const flavorLinks = [
  "/app",
  "https://github.com/pgilfernandez/kerCAD/tree/main/deploy",
  "/downloads",
];

export default function IndexContent({ heroImages }: { heroImages: string[] }) {
  const [locale, setLocale] = useAppLocale();
  const text = getLocaleContent(locale, "about2");
  const [headerVisible, setHeaderVisible] = useState(false);
  const [headerHovered, setHeaderHovered] = useState(false);
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const [appearanceRequested, setAppearanceRequested] = useState(false);
  const headerExpanded = headerVisible || headerHovered || appearanceOpen || appearanceRequested;
  const [showBackToTop, setShowBackToTop] = useState(false);
  const scroller = useRef<HTMLElement>(null);
  const hero = useRef<HTMLElement>(null);
  const scrollToTop = () => {
    hero.current?.focus({ preventScroll: true });
    scroller.current?.scrollTo({ top: 0 });
  };
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const update = () => {
      setHeaderVisible(root.scrollTop > 0);
      setShowBackToTop(root.scrollTop > 240);
    };
    update();
    root.addEventListener("scroll", update, { passive: true });
    return () => root.removeEventListener("scroll", update);
  }, []);
  useEffect(() => {
    const root = scroller.current;
    if (!root || !("IntersectionObserver" in window)) return;
    const rows = root.querySelectorAll<HTMLElement>(".about2-feature");
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(({ target, isIntersecting }) => {
        if (!isIntersecting) return;
        (target as HTMLElement).dataset.reveal = "visible";
        observer.unobserve(target);
      });
    }, { root, threshold: 0.08 });
    rows.forEach((row) => {
      row.dataset.reveal = "pending";
      observer.observe(row);
    });
    return () => {
      observer.disconnect();
      rows.forEach((row) => { delete row.dataset.reveal; });
    };
  }, []);
  useEffect(() => {
    if (!appearanceRequested) return;
    const delay = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 240;
    const timer = window.setTimeout(() => { setAppearanceOpen(true); setAppearanceRequested(false); }, delay);
    return () => window.clearTimeout(timer);
  }, [appearanceRequested]);
  useEffect(() => {
    const root = scroller.current;
    const header = root?.querySelector<HTMLElement>(".about2-header");
    const trigger = header?.querySelector<HTMLElement>('[data-tutorial="appearance-language"]');
    if (!root || !header || !trigger) return;
    const update = () => {
      const button = trigger.getBoundingClientRect(), bar = header.getBoundingClientRect();
      root.style.setProperty("--about2-appearance-top", String(button.top - bar.top) + "px");
      root.style.setProperty("--about2-appearance-right", String(window.innerWidth - button.right) + "px");
      root.style.setProperty("--about2-appearance-width", String(button.width) + "px");
      root.style.setProperty("--about2-appearance-height", String(button.height) + "px");
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(header); observer.observe(trigger);
    window.addEventListener("resize", update);
    return () => { observer.disconnect(); window.removeEventListener("resize", update); };
  }, []);
  return <main ref={scroller} className="about2-page">
    {!headerExpanded && <button className="about2-appearance-shortcut" type="button" aria-label={uiText("settings.appearanceLanguage", {}, locale)} title={uiText("settings.appearanceLanguage", {}, locale)} aria-controls="kercad-header-language-menu" aria-expanded={false} onClick={() => setAppearanceRequested(true)}><HeaderToolbarIcon file="theme-language" /></button>}
    {!headerVisible && <div className="about2-header-reveal" aria-hidden="true" onPointerEnter={(event) => {
      if (event.pointerType === "mouse") setHeaderHovered(true);
    }} />}
    <header className="about2-header kercad-dashboard-topbar" data-visible={headerExpanded} inert={!headerExpanded}
      onPointerLeave={() => setHeaderHovered(false)}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setHeaderHovered(false); }}>
      <a className="about2-brand kercad-dashboard-brand" href="#about2-home" aria-label={text.brand} onClick={(event) => { event.preventDefault(); scrollToTop(); }}><DashboardBrandLogo /><span>{text.brand}</span></a>
      <nav aria-label={text.navigationLabel}>
        <a href="#about2-home" onClick={(event) => { event.preventDefault(); scrollToTop(); }}>{text.home}</a>
        <a href={`/downloads?lang=${locale}`}>{getLocaleContent(locale, "downloads").navigationLabel}</a>
        {(["features", "community", "stories"] as const).map((id) => <a key={id} href={`#about2-${id}`}>{text[id].title}</a>)}
      </nav>
      <EditorHeaderActions locale={locale} onLocaleChange={setLocale} onShowLanding={() => { window.location.href = "/app"; }} showDocumentation={false} startDesigning compactInformation appearanceOpen={appearanceOpen} onAppearanceOpenChange={(open) => { setAppearanceRequested(false); setAppearanceOpen(open); }} />
    </header>

    <section id="about2-home" ref={hero} className="about2-hero" tabIndex={-1}>
      <div className="about2-container">
        <object className="about2-hero-logo" data="/assets/kercad/kercad_logo_hero2.svg" type="image/svg+xml" role="img" aria-label={text.brand} width={330} height={220}>
          <Image src="/assets/kercad/kercad_logo_hero2.svg" alt={text.brand} width={330} height={220} unoptimized />
        </object>
        <div className="about2-hero-row">
          <div className="about2-hero-copy">
            <h1><span>{text.heroLead}</span><span>{text.heroMiddle}</span><strong>{text.heroEnd}</strong></h1>
            <div className="about2-hero-actions">
              <a className="about2-primary" href={`/app?lang=${locale}`}>{text.startProject}</a>
              <a className="about2-secondary" href="#about2-learning">{text.moreInformation}</a>
            </div>
          </div>
          <About2HeroCarousel images={heroImages} alt={text.tagline} />
        </div>
        <ul className="about2-promises">{text.essentials.split(",").map((item, index) => {
          const Icon = essentialIcons[index];
          return <li key={item}>{Icon && <Icon size={16} strokeWidth={1.6} aria-hidden="true" />}<span>{item.trim()}</span></li>;
        })}</ul>
      </div>
    </section>
    <section className="about2-container about2-demo" aria-labelledby="about2-demo-title">
      <h2 id="about2-demo-title">{text.quickDemo}</h2>
      <div className="about2-example-video">
        <video src="/assets/kercad/videos/example_keychain.mp4" aria-label={text.keychainVideo} width={1280} height={720} autoPlay muted loop playsInline controls preload="metadata" />
      </div>
    </section>
    <div id="about2-learning" className="about2-learning-band">
      <div className="about2-container about2-intro">
      {text.intro.map((paragraph, index) => <article key={paragraph}>
        <h2>{index === 0 ? <GraduationCap aria-hidden="true" /> : <Presentation aria-hidden="true" />}{index === 0 ? text.students : text.teachers}</h2>
        <p><Markdown options={markdownOptions}>{paragraph.slice(paragraph.indexOf(":") + 1).trim()}</Markdown></p>
      </article>)}
      </div>
    </div>
    <section id="about2-flavors" className="about2-container about2-section">
      <h2 className="about2-section-title"><Markdown options={markdownOptions}>{text.flavorsHeading}</Markdown></h2>
      <div className="about2-flavors">
        {text.flavors.items.map((item, index) => <article className="about2-card about2-flavor" key={item.title} style={{ "--card-color": flavorColors[index] } as CSSProperties}>
          <h3>{item.title}</h3>
          <p>{index === 3 ? null : index === 2 ? item.description.replace(" Linux / macOS / Windows", "") : item.description}
            {index === 2 && <span className="about2-desktop-platforms">
              <span role="img" aria-label={text.platforms.linux} title={text.platforms.linux}><span className="about2-platform-icon" style={{ maskImage: "url(/assets/kercad/index/bootstrap-icons/tux.svg)" }} /></span>
              <span role="img" aria-label={text.platforms.macos} title={text.platforms.macos}><span className="about2-platform-icon" style={{ maskImage: "url(/assets/kercad/index/bootstrap-icons/apple.svg)" }} /></span>
              <span role="img" aria-label={text.platforms.windows} title={text.platforms.windows}><span className="about2-platform-icon" style={{ maskImage: "url(/assets/kercad/index/bootstrap-icons/windows.svg)" }} /></span>
            </span>}
            {index === 3 && <span className="about2-desktop-platforms">
              <span role="img" aria-label={text.platforms.android} title={text.platforms.android}><span className="about2-platform-icon" style={{ maskImage: "url(/assets/kercad/index/bootstrap-icons/android.svg)" }} /></span>
              <span role="img" aria-label={text.platforms.ios} title={text.platforms.ios}><span className="about2-platform-icon" style={{ maskImage: "url(/assets/kercad/index/bootstrap-icons/apple.svg)" }} /></span>
            </span>}
          </p>
          {index === 0 && <a className="about2-flavor-action about2-flavor-open" href={`/app?lang=${locale}`}><ArrowUpRight size={19} aria-hidden="true" />{uiText("common.open", {}, locale)}</a>}
          {index === 1 && <a className="about2-flavor-action" href={flavorLinks[index]} target="_blank" rel="noopener noreferrer"><span className="about2-action-icon" style={{ maskImage: "url(/assets/kercad/index/bootstrap-icons/github.svg)" }} aria-hidden="true" />{uiText("ui.editorheaderactions.github.5442e2", {}, locale)}</a>}
          {index === 2 && <a className="about2-flavor-action" href={`${flavorLinks[index]}?lang=${locale}`}><span className="about2-action-icon" style={{ maskImage: "url(/assets/kercad/index/bootstrap-icons/download.svg)" }} aria-hidden="true" />{text.download}</a>}
          {index === 3 && <button type="button" className="about2-flavor-action coming-soon" disabled>{text.comingSoon}</button>}
        </article>)}
      </div>
    </section>
    <section id="about2-features" className="about2-features">
      <h2 className="about2-container about2-section-title">{text.features.title}</h2>
      {text.features.items.map((feature, index) => <article className={`about2-feature-band ${index % 2 === 0 ? "tinted" : ""}`} key={feature.id} data-feature-id={feature.id} style={{ "--feature-color": featureColors[index % featureColors.length] } as CSSProperties}>
        <div className={`about2-container about2-feature ${index % 2 ? "reverse" : ""}`}>
          <figure><About2FeatureImage src={feature.image} alt={feature.title} width={feature.width} height={feature.height} /></figure>
          <div className="about2-feature-copy"><h3>{feature.title}</h3>{feature.description && <p><Markdown options={markdownOptions}>{feature.description}</Markdown></p>}</div>
        </div>
      </article>)}
      <article className="about2-feature-band tinted" style={{ "--feature-color": featureColors[text.features.items.length % featureColors.length] } as CSSProperties}>
        <div className="about2-container about2-feature-copy about2-extra-features">
          <h3>{text.extraFeatures.title}</h3>
          <ul>{text.extraFeatures.items.map((item, index) => <li key={index}>{item}</li>)}</ul>
        </div>
      </article>
    </section>

    <section className="about2-container about2-section about2-more">
      <h2>{text.more.title}</h2>
      <div className="about2-alternatives">
        {text.more.items.map((item) => <article key={item.name}><p><Markdown options={markdownOptions}>{item.description}</Markdown></p><a className="about2-alternative" href={item.href} target="_blank" rel="noopener noreferrer"><Image src={item.logo} alt={item.name} width={280} height={80} unoptimized /></a></article>)}
      </div>
    </section>

    <section id="about2-community" className="about2-community about2-section">
      <div className="about2-container"><h2>{text.community.title}</h2><p>{text.community.description}</p>
        <div className="about2-community-cards">
          {text.community.institutions.map((institution) => <About2CommunityCard key={institution.name} {...institution} />)}
        </div>
      </div>
    </section>

    <section id="about2-stories" className="about2-container about2-section about2-stories"><h2>{text.stories.title}</h2><p>{text.stories.description}</p></section>
    <footer className="about2-footer">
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
    </footer>
    {showBackToTop && <button type="button" className="kercad-documentation-control kercad-documentation-back-to-top about2-back-to-top"
      aria-label={uiText("documentation.backToTop", {}, locale)} title={uiText("documentation.backToTop", {}, locale)}
      onClick={scrollToTop}>
      <ArrowUp size={21} aria-hidden="true" />
    </button>}
  </main>;
}
