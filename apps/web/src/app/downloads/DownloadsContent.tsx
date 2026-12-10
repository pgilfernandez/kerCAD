"use client";

import { ArrowDownToLine, ArrowUpRight, Container } from "lucide-react";
import { DashboardBrandLogo } from "@/components/DashboardBrandLogo";
import { EditorHeaderActions } from "@/components/EditorHeaderActions";
import { getLocaleContent, uiText } from "@/lib/kercadI18n";
import { useAppLocale } from "@/lib/useAppLocale";
import { downloadGroups, DOWNLOAD_RELEASE_URL, DOWNLOAD_VERSION, releaseDownloadUrl } from "@/lib/downloads";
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

  return <main className="about2-page downloads-page">
    <header className="about2-header kercad-dashboard-topbar" data-visible="true">
      <a className="about2-brand kercad-dashboard-brand" href={home} aria-label={index.brand}><DashboardBrandLogo /><span>{index.brand}</span></a>
      <nav aria-label={index.navigationLabel}>
        <a href={`${home}#about2-home`}>{index.home}</a>
        <a href={`/downloads?lang=${locale}`} aria-current="page">{text.navigationLabel}</a>
        {(["features", "community", "stories"] as const).map((id) => <a key={id} href={`${home}#about2-${id}`}>{index[id].title}</a>)}
      </nav>
      <EditorHeaderActions locale={locale} onLocaleChange={setLocale} onShowLanding={() => { window.location.href = `/app?lang=${locale}`; }} showDocumentation={false} startDesigning compactInformation />
    </header>

    <div className="about2-container downloads-content">
      <section className="downloads-intro" aria-labelledby="downloads-title">
        <h1 id="downloads-title">{text.title}</h1>
        <p>{text.description}</p>
        <a className="downloads-web-link" href={`/app?lang=${locale}`}>{text.webAction}<ArrowUpRight size={18} aria-hidden="true" /></a>
      </section>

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

      <footer className="downloads-footer"><a href={home}>{index.home}</a><a href={`/documentation?lang=${locale}`}>{uiText("about.documentation", {}, locale)}</a><a href={DOWNLOAD_RELEASE_URL} target="_blank" rel="noopener noreferrer">{text.releaseNotes}<ArrowUpRight size={14} aria-hidden="true" /></a></footer>
    </div>
  </main>;
}
