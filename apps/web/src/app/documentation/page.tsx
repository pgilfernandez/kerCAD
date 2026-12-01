"use client";

import { DashboardBrandLogo } from "@/components/DashboardBrandLogo";

import { useEffect, useMemo, useRef, useState, type ComponentPropsWithoutRef } from "react";
import Markdown from "markdown-to-jsx";
import { EditorHeaderActions } from "@/components/EditorHeaderActions";
import { uiText, getLocaleContent } from "@/lib/kercadI18n";
import { useAppLocale } from "@/lib/useAppLocale";

function GuideTable(props: ComponentPropsWithoutRef<"table">) {
  return <div className="kercad-documentation-table"><table {...props} /></div>;
}

const markdownOptions = {
  disableParsingRawHTML: true,
  forceBlock: true,
  overrides: { table: { component: GuideTable } },
};

export default function DocumentationPage() {
  const [locale, setLocale] = useAppLocale();
  const sections = useMemo(() => getLocaleContent(locale, "documentation").sections, [locale]);
  const [activeSection, setActiveSection] = useState(sections[0].id);
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const root = content.current;
    if (!root) return;
    const headings = [...root.querySelectorAll<HTMLElement>("[data-guide-anchor]")];
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = root.getBoundingClientRect().top + 56;
      let current = sections[0].id;
      for (const heading of headings) {
        if (heading.getBoundingClientRect().top > top) break;
        current = heading.id;
      }
      if (root.scrollTop > 0 && root.scrollHeight - root.clientHeight - root.scrollTop <= 1) {
        current = headings.at(-1)?.id ?? current;
      }
      setActiveSection(current);
    };
    const scroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    root.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("resize", scroll);
    update();
    return () => { root.removeEventListener("scroll", scroll); window.removeEventListener("resize", scroll); cancelAnimationFrame(frame); };
  }, [sections]);

  useEffect(() => {
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: "start", behavior: "instant" });
  }, []);

  return <main className="kercad-documentation-page">
    <header className="kercad-dashboard-topbar">
      <strong className="kercad-dashboard-brand"><DashboardBrandLogo /><span>{uiText("ui.page.kercad.c0bf6d", {}, locale)}</span></strong>
      <strong className="kercad-documentation-header-title">{uiText("ui.page.documentation.9e9cf3", {}, locale)}</strong>
      <EditorHeaderActions locale={locale} onLocaleChange={setLocale} onShowLanding={() => { window.location.href = "/"; }} showDocumentation={false} startDesigning />
    </header>
    <div className="kercad-documentation-layout">
      <aside className="kercad-documentation-sidebar">
        <strong>{uiText("ui.page.in.this.guide.fec75f", {}, locale)}</strong>
        <nav aria-label={uiText("ui.page.documentation.sections.05ee4a", {}, locale)}>
          <ul>{sections.map((section) => <li key={section.id}>
            <a href={`#${section.id}`} aria-current={activeSection === section.id ? "location" : undefined}
              data-active={activeSection === section.id || section.topics.some((topic) => topic.id === activeSection) ? true : undefined}>{section.title}</a>
            {section.topics.length > 0 && <ul>{section.topics.map((topic) => <li key={topic.id}>
              <a href={`#${topic.id}`} aria-current={activeSection === topic.id ? "location" : undefined}>{topic.title}</a>
            </li>)}</ul>}
          </li>)}</ul>
        </nav>
      </aside>
      <div ref={content} className="kercad-documentation-content">
        <article>
          <header className="kercad-documentation-intro">
            <h1>{uiText("ui.page.learn.to.design.with.kercad.527e8b", {}, locale)}</h1>
            <p>{uiText("ui.page.find.user.guides.tutorials.and.resources.for.lea.d0ae27", {}, locale)}</p>
          </header>
          {sections.map((section) => <section className="kercad-documentation-section" key={section.id} aria-labelledby={section.id}>
            <h2 id={section.id} data-guide-anchor>{section.title}</h2>
            {section.content && <Markdown options={markdownOptions}>{section.content}</Markdown>}
            {section.topics.map((topic) => <section className="kercad-documentation-topic" key={topic.id} aria-labelledby={topic.id}>
              <h3 id={topic.id} data-guide-anchor>{topic.title}</h3>
              <Markdown options={{ ...markdownOptions, slugify: (title, slugify) => `${topic.id}-${slugify(title)}` }}>{topic.content}</Markdown>
            </section>)}
          </section>)}
        </article>
      </div>
    </div>
  </main>;
}
