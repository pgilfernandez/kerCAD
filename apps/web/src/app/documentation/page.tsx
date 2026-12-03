"use client";

import { DashboardBrandLogo } from "@/components/DashboardBrandLogo";

import { useEffect, useMemo, useRef, useState, type ComponentPropsWithoutRef, type ReactNode } from "react";
import Image from "next/image";
import Markdown from "markdown-to-jsx";
import { ArrowUp, Copy, Download, Maximize, Minimize, PanelLeftClose, PanelLeftOpen, Search, Share2, Trash2, Upload, X } from "lucide-react";
import { EditorHeaderActions } from "@/components/EditorHeaderActions";
import { ToolbarEditOperationIcon, ToolbarParameterManipulatorIcon, ToolbarPositionManipulatorIcon, ToolbarRotationManipulatorIcon, ToolbarScaleManipulatorIcon } from "@/components/icons";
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
const inlineMarkdownOptions = { ...markdownOptions, forceBlock: false, forceInline: true, wrapper: null };

type GuideIllustration = { image: string; width: number; height: number; alt: string; caption?: string };
type GuideToolbarGroup = Omit<GuideIllustration, "alt"> & { id: string; title: string; content: string };
type GuideIconTableContent = {
  tables: { id: string; headers: string[]; rows: { id: string; image: string; name: string; description: string }[] }[];
  after: string;
};

function searchText(text: string, locale: string) {
  return text.replace(/\]\([^)]+\)/g, "]").toLocaleLowerCase(locale).normalize("NFD").replace(/\p{M}/gu, "");
}

function searchableTable(content?: GuideIconTableContent) {
  return content ? [content.after, ...content.tables.flatMap((table) => [
    ...table.headers, ...table.rows.flatMap((row) => [row.name, row.description]),
  ])] : [];
}

function GuideIconTables({ content }: { content: GuideIconTableContent }) {
  return <>
    {content.tables.map((table) => <GuideTable key={table.id} className="kercad-documentation-icon-table">
      <thead><tr>{table.headers.map((header) => <th key={header} scope="col">{header}</th>)}</tr></thead>
      <tbody>{table.rows.map((row) => <tr key={row.id}>
        <td><Image className="kercad-documentation-tool-icon" src={row.image} alt="" width={42} height={42} unoptimized /></td>
        <th scope="row">{row.name}</th>
        <td>{row.description}</td>
      </tr>)}</tbody>
    </GuideTable>)}
    {content.after && <Markdown options={markdownOptions}>{content.after}</Markdown>}
  </>;
}

const manipulatorTools = [
  { id: "position", label: "camera.positionTriad", Icon: ToolbarPositionManipulatorIcon },
  { id: "rotation", label: "camera.rotationTriad", Icon: ToolbarRotationManipulatorIcon },
  { id: "parameters", label: "camera.parameterHandles", Icon: ToolbarParameterManipulatorIcon },
  { id: "scale", label: "camera.scaleManipulator", Icon: ToolbarScaleManipulatorIcon },
] as const;

const dashboardIcons = {
  edit: <ToolbarEditOperationIcon inheritColor />,
  import: <Upload size={19} />,
  share: <Share2 size={17} />,
  duplicate: <Copy size={17} />,
  export: <Download size={17} />,
  delete: <Trash2 size={17} />,
};

type DashboardAction = { icon: keyof typeof dashboardIcons; label: string };
const dashboardActionsByTopic: Partial<Record<string, readonly DashboardAction[]>> = {
  "project-manage": [
    { icon: "edit", label: "dashboard.rename.project.633018" },
    { icon: "share", label: "dashboard.save.to.shared.5476e1" },
    { icon: "duplicate", label: "dashboard.duplicate.project.7c2f4c" },
    { icon: "export", label: "dashboard.export.project.5eff3a" },
    { icon: "delete", label: "dashboard.delete.project.af1456" },
  ],
  "project-import": [{ icon: "import", label: "dashboard.import.project.or.3d.file.b01974" }],
  "project-export": [{ icon: "export", label: "dashboard.export.project.5eff3a" }],
  "challenge-manage": [
    { icon: "edit", label: "dashboard.edit.challenge.9e0613" },
    { icon: "duplicate", label: "dashboard.duplicate.challenge.5f9c28" },
    { icon: "import", label: "dashboard.import.challenge.d5239e" },
    { icon: "export", label: "dashboard.export.challenge.d3c657" },
    { icon: "delete", label: "dashboard.remove.challenge.8354b7" },
  ],
};

const projectTransferIcons: Partial<Record<string, ReactNode>> = {
  "project-import": dashboardIcons.import,
  "project-export": dashboardIcons.export,
};

function GuideInlineIcon({ children }: { children: ReactNode }) {
  return <span className="kercad-documentation-inline-icon" aria-hidden="true">{children}</span>;
}

function GuideFigure({ illustration, title, onEnlarge }: { illustration: GuideIllustration; title?: ReactNode; onEnlarge: (image: GuideIllustration) => void }) {
  return <figure className="kercad-documentation-figure" style={{ maxWidth: illustration.width }}>
    <button type="button" className="kercad-documentation-figure-trigger" aria-haspopup="dialog" onClick={(event) => {
      event.currentTarget.focus({ preventScroll: true });
      onEnlarge(illustration);
    }}>
      <Image src={illustration.image} alt={illustration.alt} width={illustration.width} height={illustration.height} unoptimized />
    </button>
    {(title || illustration.caption) && <figcaption>{title && <strong>{title}</strong>}{illustration.caption}</figcaption>}
  </figure>;
}

export default function DocumentationPage() {
  const [locale, setLocale] = useAppLocale();
  const { sections, illustrations, manipulatorIllustrations, numericFieldIllustrations, toolbarGroups, iconTables, manipulatorDetails, dashboardDetails } = useMemo(() => getLocaleContent(locale, "documentation"), [locale]);
  const illustrationsByAnchor: Partial<Record<string, GuideIllustration>> = illustrations;
  const toolbarGroupsByTopic: Partial<Record<string, GuideToolbarGroup[]>> = toolbarGroups;
  const iconTablesByAnchor: Partial<Record<string, GuideIconTableContent>> = iconTables;
  const dashboardDetailsByTopic: Partial<Record<string, Partial<Record<DashboardAction["icon"], string>>>> = dashboardDetails;
  const [activeSection, setActiveSection] = useState(sections[0].id);
  const [indexCollapsed, setIndexCollapsed] = useState(false);
  const [query, setQuery] = useState("");
  const [showBackToTop, setShowBackToTop] = useState(false);
  const [expandedImage, setExpandedImage] = useState<GuideIllustration | null>(null);
  const [canShowActualSize, setCanShowActualSize] = useState(false);
  const [showActualSize, setShowActualSize] = useState(false);
  const content = useRef<HTMLDivElement>(null);
  const imageDialog = useRef<HTMLDialogElement>(null);
  const pendingAnchor = useRef<string | null>(null);
  const indexToggleLabel = uiText(indexCollapsed ? "documentation.expandIndex" : "documentation.collapseIndex", {}, locale);
  const backToTopLabel = uiText("documentation.backToTop", {}, locale);
  const searchLabel = uiText("documentation.search", {}, locale);
  const visibleSections = useMemo(() => {
    const terms = searchText(query, locale).trim().split(/\s+/).filter(Boolean);
    if (!terms.length) return sections;
    const matches = (parts: Array<string | undefined>) => {
      const text = searchText(parts.join(" "), locale);
      return terms.every((term) => text.includes(term));
    };
    return sections.flatMap((section) => {
      if (matches([section.title, section.content, illustrationsByAnchor[section.id]?.caption])) return [section];
      const topics = section.topics.filter((topic) => {
        const groups = toolbarGroupsByTopic[topic.id] ?? [];
        return matches([
          topic.title, topic.content, illustrationsByAnchor[topic.id]?.caption,
          ...searchableTable(iconTablesByAnchor[topic.id]),
          ...Object.values(dashboardDetailsByTopic[topic.id] ?? {}),
          ...(dashboardActionsByTopic[topic.id] ?? []).map(({ label }) => uiText(label, {}, locale)),
          ...(topic.id === "manipulators" ? [
            ...Object.values(manipulatorDetails),
            ...manipulatorTools.map(({ label }) => uiText(label, {}, locale)),
            ...Object.values(manipulatorIllustrations).map(({ caption }) => caption),
          ] : []),
          ...(topic.id === "numeric-fields" ? Object.values(numericFieldIllustrations).map(({ caption }) => caption) : []),
          ...groups.flatMap((group) => [group.title, group.content, illustrationsByAnchor[group.id]?.caption, ...searchableTable(iconTablesByAnchor[group.id])]),
        ]);
      });
      return topics.length ? [{ ...section, topics }] : [];
    });
  }, [query, locale, sections, illustrationsByAnchor, toolbarGroupsByTopic, iconTablesByAnchor, dashboardDetailsByTopic, manipulatorDetails, manipulatorIllustrations, numericFieldIllustrations]);

  useEffect(() => {
    if (pendingAnchor.current) {
      document.getElementById(pendingAnchor.current)?.scrollIntoView({ block: "start", behavior: "instant" });
      pendingAnchor.current = null;
    } else if (content.current) {
      content.current.scrollTop = 0;
    }
  }, [query]);
  useEffect(() => {
    const root = content.current;
    if (!root) return;
    const headings = [...root.querySelectorAll<HTMLElement>("[data-guide-anchor]")];
    let frame = 0;
    const update = () => {
      frame = 0;
      const top = root.getBoundingClientRect().top + 56;
      let current = visibleSections[0]?.id ?? "";
      for (const heading of headings) {
        if (heading.getBoundingClientRect().top > top) break;
        current = heading.id;
      }
      if (root.scrollTop > 0 && root.scrollHeight - root.clientHeight - root.scrollTop <= 1) {
        current = headings.at(-1)?.id ?? current;
      }
      setActiveSection(current);
      setShowBackToTop(root.scrollTop > 240);
    };
    const scroll = () => { if (!frame) frame = requestAnimationFrame(update); };
    root.addEventListener("scroll", scroll, { passive: true });
    window.addEventListener("resize", scroll);
    update();
    return () => { root.removeEventListener("scroll", scroll); window.removeEventListener("resize", scroll); cancelAnimationFrame(frame); };
  }, [visibleSections, indexCollapsed]);

  useEffect(() => {
    document.getElementById(window.location.hash.slice(1))?.scrollIntoView({ block: "start", behavior: "instant" });
  }, []);

  useEffect(() => {
    const dialog = imageDialog.current;
    if (!expandedImage || !dialog) return;
    if (!dialog.open) dialog.showModal();
    const updateZoom = () => {
      const exceedsViewport = expandedImage.width > window.innerWidth - 32 || expandedImage.height > window.innerHeight - 64;
      setCanShowActualSize(exceedsViewport);
      if (!exceedsViewport) setShowActualSize(false);
    };
    updateZoom();
    window.addEventListener("resize", updateZoom);
    return () => window.removeEventListener("resize", updateZoom);
  }, [expandedImage]);

  return <main className="kercad-documentation-page">
    <header className="kercad-dashboard-topbar">
      <strong className="kercad-dashboard-brand"><DashboardBrandLogo /><span>{uiText("ui.page.kercad.c0bf6d", {}, locale)}</span></strong>
      <h1 className="kercad-documentation-header-title">{uiText("ui.page.documentation.9e9cf3", {}, locale)}</h1>
      <EditorHeaderActions locale={locale} onLocaleChange={setLocale} onShowLanding={() => { window.location.href = "/app"; }} showDocumentation={false} startDesigning />
    </header>
    <div className="kercad-documentation-layout" data-index-collapsed={indexCollapsed || undefined}>
      <aside className="kercad-documentation-sidebar">
        <div className="kercad-documentation-index-controls">
          {!indexCollapsed && <label className="kercad-documentation-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" aria-label={searchLabel} placeholder={searchLabel} value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>}
          <button type="button" className="kercad-documentation-control kercad-documentation-index-toggle"
            aria-expanded={!indexCollapsed} aria-controls="documentation-index"
            aria-label={indexToggleLabel} title={indexToggleLabel} onClick={() => setIndexCollapsed((collapsed) => !collapsed)}>
            {indexCollapsed ? <PanelLeftOpen size={19} aria-hidden="true" /> : <PanelLeftClose size={19} aria-hidden="true" />}
          </button>
        </div>
        <nav id="documentation-index" hidden={indexCollapsed} aria-label={uiText("ui.page.documentation.sections.05ee4a", {}, locale)}>
          <ul>{visibleSections.map((section) => <li key={section.id}>
            <a href={`#${section.id}`} aria-current={activeSection === section.id ? "location" : undefined}
              data-active={activeSection === section.id || section.topics.some((topic) => topic.id === activeSection) ? true : undefined}>{section.title}</a>
            {section.topics.length > 0 && <ul>{section.topics.map((topic) => <li key={topic.id}>
              <a href={`#${topic.id}`} aria-current={activeSection === topic.id ? "location" : undefined}>{topic.title}</a>
            </li>)}</ul>}
          </li>)}</ul>
        </nav>
      </aside>
      <div ref={content} className="kercad-documentation-content">
        <article onClick={(event) => {
          if (!query.trim() || !(event.target instanceof Element)) return;
          const href = event.target.closest("a")?.getAttribute("href");
          if (!href?.startsWith("#") || document.getElementById(href.slice(1))) return;
          pendingAnchor.current = href.slice(1);
          setQuery("");
        }}>
          {!visibleSections.length && <p role="status">{uiText("documentation.searchEmpty", {}, locale)}</p>}
          {visibleSections.map((section) => {
            const sectionIllustration = illustrationsByAnchor[section.id];
            return <section className="kercad-documentation-section" key={section.id} aria-labelledby={section.id}>
              <h2 id={section.id} tabIndex={section.id === sections[0].id ? -1 : undefined} data-guide-anchor>{section.title}</h2>
              {section.content && <Markdown options={markdownOptions}>{section.content}</Markdown>}
              {sectionIllustration && <GuideFigure illustration={sectionIllustration} onEnlarge={setExpandedImage} />}
              {section.topics.map((topic) => {
                const illustration = illustrationsByAnchor[topic.id];
                const topicTables = iconTablesByAnchor[topic.id];
                const isManipulatorTopic = topic.id === "manipulators";
                const dashboardActions = dashboardActionsByTopic[topic.id];
                const headingIcon = projectTransferIcons[topic.id];
                const actionParagraphs = dashboardActions?.map(({ icon, label }) => {
                  const description = dashboardDetailsByTopic[topic.id]?.[icon];
                  if (!description) return null;
                  return <p className="kercad-documentation-action-paragraph" key={icon}>
                    <GuideInlineIcon>{dashboardIcons[icon]}</GuideInlineIcon>
                    <strong>{uiText(label, {}, locale)}.</strong>{" "}
                    <Markdown options={inlineMarkdownOptions}>{description}</Markdown>
                  </p>;
                });
                return <section className="kercad-documentation-topic" key={topic.id} aria-labelledby={topic.id}>
                  <h3 id={topic.id} data-guide-anchor className={headingIcon ? "kercad-documentation-icon-heading" : undefined}>
                    {headingIcon && <GuideInlineIcon>{headingIcon}</GuideInlineIcon>}{topic.title}
                  </h3>
                  {isManipulatorTopic && <div className="kercad-documentation-figure-grid">
                    {manipulatorTools.map(({ id, label, Icon }) => <GuideFigure key={id} illustration={manipulatorIllustrations[id]} onEnlarge={setExpandedImage}
                      title={<><Icon />{uiText(label, {}, locale)}</>} />)}
                  </div>}
                  {topic.id === "numeric-fields" && <div className="kercad-documentation-figure-grid numeric">
                    <GuideFigure illustration={numericFieldIllustrations.simple} onEnlarge={setExpandedImage} />
                    <GuideFigure illustration={numericFieldIllustrations.grouped} onEnlarge={setExpandedImage} />
                  </div>}
                  {illustration && !isManipulatorTopic && <GuideFigure illustration={illustration} onEnlarge={setExpandedImage} />}
                  {headingIcon && actionParagraphs}
                  {topic.content && <Markdown options={{ ...markdownOptions, slugify: (title, slugify) => `${topic.id}-${slugify(title)}` }}>{topic.content}</Markdown>}
                  {!headingIcon && actionParagraphs}
                  {isManipulatorTopic && manipulatorTools.map(({ id, label, Icon }) => <section key={id} aria-labelledby={`manipulator-${id}`}>
                    <h4 id={`manipulator-${id}`} className="kercad-documentation-icon-heading">
                      <GuideInlineIcon><Icon /></GuideInlineIcon>{uiText(label, {}, locale)}
                    </h4>
                    <Markdown options={markdownOptions}>{manipulatorDetails[id]}</Markdown>
                    {id === "scale" && illustration && <GuideFigure illustration={illustration} onEnlarge={setExpandedImage} />}
                  </section>)}
                  {isManipulatorTopic && <Markdown options={markdownOptions}>{manipulatorDetails.deformation}</Markdown>}
                  {topicTables && <GuideIconTables content={topicTables} />}
                  {toolbarGroupsByTopic[topic.id]?.map((group) => {
                    const detail = illustrationsByAnchor[group.id];
                    const groupTables = iconTablesByAnchor[group.id];
                    return <section className="kercad-documentation-toolbar-group" key={group.id} aria-labelledby={group.id}>
                      <h4 id={group.id}>{group.title}</h4>
                      <div className="kercad-documentation-toolbar-capture">
                        <GuideFigure illustration={{ ...group, alt: uiText("documentation.toolbarGroupImage", { group: group.title }, locale) }} onEnlarge={setExpandedImage} />
                      </div>
                      {group.content && <Markdown options={markdownOptions}>{group.content}</Markdown>}
                      {groupTables && <GuideIconTables content={groupTables} />}
                      {detail && <GuideFigure illustration={detail} onEnlarge={setExpandedImage} />}
                    </section>;
                  })}
                </section>;
              })}
            </section>;
          })}
        </article>
      </div>
    </div>
    {showBackToTop && <button type="button" className="kercad-documentation-control kercad-documentation-back-to-top"
      aria-label={backToTopLabel} title={backToTopLabel} onClick={() => {
        const root = content.current;
        if (!root) return;
        root.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
        if (window.location.hash) {
          window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
        }
        root.scrollTo({ top: 0 });
      }}>
      <ArrowUp size={21} aria-hidden="true" />
    </button>}
    <dialog ref={imageDialog} className="kercad-documentation-image-dialog" aria-label={expandedImage?.alt}
      data-actual-size={showActualSize || undefined} onClose={() => {
        setExpandedImage(null);
        setShowActualSize(false);
        setCanShowActualSize(false);
      }} onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}>
      {expandedImage && <>
        <div className="kercad-documentation-image-actions">
          <button type="button" aria-label={uiText("common.close", {}, locale)} onClick={() => imageDialog.current?.close()}>
            <X size={22} aria-hidden="true" />
          </button>
          {canShowActualSize && <button type="button"
            aria-label={uiText(showActualSize ? "documentation.fitImage" : "documentation.actualImageSize", {}, locale)}
            onClick={() => setShowActualSize((actual) => !actual)}>
            {showActualSize ? <Minimize size={20} aria-hidden="true" /> : <Maximize size={20} aria-hidden="true" />}
          </button>}
        </div>
        <div className="kercad-documentation-image-viewport" tabIndex={showActualSize ? 0 : undefined}>
          <Image src={expandedImage.image} alt={expandedImage.alt} width={expandedImage.width} height={expandedImage.height} unoptimized />
        </div>
      </>}
    </dialog>
  </main>;
}
