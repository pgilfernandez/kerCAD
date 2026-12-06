"use client";

import Image from "next/image";
import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useAccessibleDialog } from "@/components/useAccessibleDialog";
import { uiText } from "@/lib/kercadI18n";
import { useAppLocale } from "@/lib/useAppLocale";

type Props = { src: string; alt: string; width: number; height: number };
const placeholder = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E";
const play = (video: HTMLVideoElement | null, enabled: boolean) => {
  if (!video) return;
  if (enabled) void video.play().catch(() => {});
  else video.pause();
};

export function About2FeatureImage({ src, alt, width, height }: Props) {
  const [locale] = useAppLocale();
  const media = useRef<HTMLImageElement | HTMLVideoElement>(null);
  const enlargedVideo = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [visible, setVisible] = useState(false);
  const [paused, setPaused] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [tabVisible, setTabVisible] = useState(true);
  const clickTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playbackTime = useRef(0);
  const video = /\.(mp4|webm|ogv)$/i.test(src);
  const close = () => {
    if (enlargedVideo.current) {
      playbackTime.current = enlargedVideo.current.currentTime;
      if (media.current instanceof HTMLVideoElement) media.current.currentTime = playbackTime.current;
    }
    setExpanded(false);
  };
  const dialog = useAccessibleDialog<HTMLDivElement>(expanded, close);
  const enlarge = () => {
    if (clickTimer.current) clearTimeout(clickTimer.current);
    media.current?.focus({ preventScroll: true });
    if (media.current instanceof HTMLVideoElement) playbackTime.current = media.current.currentTime;
    setExpanded(true);
  };
  const toggle = () => setPaused((value) => !value);

  useEffect(() => {
    const target = media.current;
    if (!target) return;
    if (!("IntersectionObserver" in window)) { setReady(true); setVisible(true); return; }
    const loading = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setReady(true); loading.disconnect();
    }, { root: target.closest(".about2-page"), rootMargin: "700px 0px" });
    const viewing = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { root: target.closest(".about2-page") });
    loading.observe(target); viewing.observe(target);
    return () => { loading.disconnect(); viewing.disconnect(); };
  }, []);
  useEffect(() => {
    const update = () => setTabVisible(!document.hidden);
    update(); document.addEventListener("visibilitychange", update);
    return () => { document.removeEventListener("visibilitychange", update); if (clickTimer.current) clearTimeout(clickTimer.current); };
  }, []);
  useEffect(() => {
    if (media.current instanceof HTMLVideoElement) play(media.current, ready && visible && tabVisible && !paused && !expanded);
    play(enlargedVideo.current, expanded && tabVisible && !paused);
  }, [ready, visible, tabVisible, paused, expanded]);
  useEffect(() => {
    if (!expanded) return;
    const page = media.current?.closest<HTMLElement>(".about2-page");
    if (!page) return;
    const overflow = page.style.overflow, inert = page.inert, scrollTop = page.scrollTop;
    page.style.overflow = "hidden"; page.inert = true;
    return () => { page.style.overflow = overflow; page.inert = inert; page.scrollTo({ top: scrollTop, behavior: "instant" }); };
  }, [expanded]);

  return <>
    {video ? <video ref={(element) => { media.current = element; }} className="about2-feature-media" src={ready ? src : undefined}
      width={width} height={height} style={{ aspectRatio: `${width} / ${height}` }} muted loop playsInline autoPlay={ready && visible && !paused && !expanded} preload="metadata"
      role="button" tabIndex={0} aria-label={uiText(paused ? "about2.media.play" : "about2.media.pause", { title: alt }, locale)}
      title={uiText("about2.media.instructions", {}, locale)}
      onClick={(event) => { if (event.detail > 1) return; if (clickTimer.current) clearTimeout(clickTimer.current); clickTimer.current = setTimeout(toggle, 250); }}
      onDoubleClick={enlarge} onKeyDown={(event) => {
        if (event.key === " " || event.key === "Enter") { event.preventDefault(); toggle(); }
        if (event.key.toLowerCase() === "f") { event.preventDefault(); enlarge(); }
      }} />
      : <Image ref={(element) => { media.current = element; }} className="about2-feature-media" src={ready ? src : placeholder} alt={alt} width={width} height={height}
        style={{ aspectRatio: `${width} / ${height}` }} loading="eager" decoding="async" unoptimized role="button" tabIndex={0}
        aria-label={uiText("about2.media.expand", { title: alt }, locale)} onClick={enlarge} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); enlarge(); } }} />}
    {expanded && createPortal(<div ref={dialog} className="about2-media-lightbox" role="dialog" aria-modal="true" aria-label={alt} tabIndex={-1}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <button className="about2-media-lightbox-close" type="button" aria-label={uiText("common.close", {}, locale)} onClick={close}><X size={28} aria-hidden="true" /></button>
      {video ? <video ref={enlargedVideo} src={src} width={width} height={height} muted loop playsInline preload="auto" role="button" tabIndex={0}
        aria-label={uiText(paused ? "about2.media.play" : "about2.media.pause", { title: alt }, locale)} onClick={toggle}
        onLoadedMetadata={(event) => { event.currentTarget.currentTime = playbackTime.current; play(event.currentTarget, !paused && tabVisible); }}
        onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); toggle(); } }} />
        : <Image src={src} alt={alt} width={width} height={height} unoptimized />}
    </div>, document.body)}
  </>;
}
