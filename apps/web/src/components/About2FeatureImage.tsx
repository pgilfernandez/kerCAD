"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

type Props = { src: string; alt: string; width: number; height: number };
const placeholder = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E";

export function About2FeatureImage({ src, alt, width, height }: Props) {
  const image = useRef<HTMLImageElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const target = image.current;
    if (!target) return;
    if (!("IntersectionObserver" in window)) {
      setReady(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setReady(true);
      observer.disconnect();
    }, { root: target.closest(".about2-page"), rootMargin: "700px 0px" });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  return <Image ref={image} src={ready ? src : placeholder} alt={alt} width={width} height={height}
    style={{ aspectRatio: `${width} / ${height}` }} loading="eager" decoding="async" unoptimized />;
}
