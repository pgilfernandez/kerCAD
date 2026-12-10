"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowDownToLine, ArrowUp, ArrowUpRight, Container } from "lucide-react";
import { DashboardBrandLogo } from "@/components/DashboardBrandLogo";
import { EditorHeaderActions } from "@/components/EditorHeaderActions";
import { PublicSiteFooter } from "@/components/PublicSiteFooter";
import { getLocaleContent, uiText } from "@/lib/kercadI18n";
import { useAppLocale } from "@/lib/useAppLocale";
import { downloadGroups, DOWNLOAD_VERSION, releaseDownloadUrl } from "@/lib/downloads";
import "../(landing)/index/index.css";
import "./downloads.css";

const dockerCommands = {
  load: "docker load -i kerCAD.tar.gz",
  run: "docker run -d --name kercad --restart unless-stopped -p 3000:3000 -v kercad-projects:/data/projects kercad:local",
};
const archiveFormat = "ZIP";
const localServerUrl = "http://localhost:3000";

export default function DownloadsContent() {
  const [locale, setLocale] = useAppLocale();
  const text = getLocaleContent(locale, "downloads");
  const index = getLocaleContent(locale, "about2");
  const home = `/?lang=${locale}`;
  const scroller = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const [showBackToTop, setShowBackToTop] = useState(false);
  useEffect(() => {
    const root = scroller.current;
    if (!root) return;
    const update = () => setShowBackToTop(root.scrollTop > 240);
    update();
    root.addEventListener("scroll", update, { passive: true });
    return () => root.removeEventListener("scroll", update);
  }, []);

  return <main ref={scroller} className="about2-page downloads-page">
    <header className="about2-header kercad-dashboard-topbar" data-visible="true">
      <a className="about2-brand kercad-dashboard-brand" href={home} aria-label={index.brand}><DashboardBrandLogo /><span>{index.brand}</span></a>
      <h1 ref={title} tabIndex={-1} className="kercad-documentation-header-title">{text.navigationLabel}</h1>
      <EditorHeaderActions locale={locale} onLocaleChange={setLocale} onShowLanding={() => { window.location.href = `/app?lang=${locale}`; }} showDocumentation={false} startDesigning compactInformation />
    </header>

    <div className="about2-container downloads-content">
      <nav className="downloads-platform-nav" aria-label={text.chooseSystem}>
        {downloadGroups.map(({ id }) => <a key={id} href={`#download-${id}`}>{text.platforms[id].title}</a>)}
      </nav>

      <div className="downloads-groups">
        {downloadGroups.map(({ id, icon, targets }) => {
          const platform = text.platforms[id];
          return <section className="downloads-group" key={id} id={`download-${id}`} aria-labelledby={`download-${id}-title`}>
            <header className="downloads-group-heading">
              <span className="downloads-os-icon" aria-hidden="true">{icon
                ? <span style={{ maskImage: `url(/assets/kercad/index/bootstrap-icons/${icon}.svg)` }} />
                : <Container size={32} strokeWidth={1.6} />}</span>
              <div><h2 id={`download-${id}-title`}>{platform.title}</h2><p>{platform.description}</p></div>
            </header>

            <div className={`downloads-options${targets.length === 1 ? " single" : ""}`}>
              {targets.map(({ id: architecture, file }) => {
                const choice = platform.choices[architecture as keyof typeof platform.choices];
                return <article className="downloads-option" key={file}>
                  <div className="downloads-option-heading">
                    <h3>{choice.title}</h3>
                    <span className="downloads-version">kerCAD {DOWNLOAD_VERSION}</span>
                  </div>
                  <p>{choice.description}</p>
                  <a className="downloads-button" href={releaseDownloadUrl(file)}><ArrowDownToLine size={19} aria-hidden="true" /><span>{text.download}</span><small>{archiveFormat}</small></a>
                </article>;
              })}
            </div>

            <div className="downloads-installation">
              <h3>{text.installation}</h3>
              <ol>{platform.steps.map((step, stepIndex) => <li key={stepIndex}>
                <span>{step}</span>
                {id === "docker" && stepIndex > 0 && <pre><code>{stepIndex === 1 ? dockerCommands.load : dockerCommands.run}</code></pre>}
              </li>)}</ol>
              {id === "docker" && <p className="downloads-docker-links"><a href={localServerUrl} target="_blank" rel="noopener noreferrer">{localServerUrl}<ArrowUpRight size={14} aria-hidden="true" /></a><a href="https://docs.docker.com/engine/install/" target="_blank" rel="noopener noreferrer">{text.dockerHelp}<ArrowUpRight size={14} aria-hidden="true" /></a></p>}
              {id === "macos" && <p className="downloads-note">{text.macosNote}</p>}
            </div>
          </section>;
        })}
      </div>

    </div>
    <PublicSiteFooter locale={locale} />
    {showBackToTop && <button type="button" className="kercad-documentation-control kercad-documentation-back-to-top about2-back-to-top"
      aria-label={uiText("documentation.backToTop", {}, locale)} title={uiText("documentation.backToTop", {}, locale)}
      onClick={() => {
        title.current?.focus({ preventScroll: true });
        if (window.location.hash) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
        scroller.current?.scrollTo({ top: 0 });
      }}><ArrowUp size={21} aria-hidden="true" /></button>}
  </main>;
}
