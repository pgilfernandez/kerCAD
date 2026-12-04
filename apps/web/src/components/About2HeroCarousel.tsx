"use client";

import Image from "next/image";
import { useEffect, useState } from "react";

export function About2HeroCarousel({ images, alt }: { images: string[]; alt: string }) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const current = index % Math.max(images.length, 1);

  useEffect(() => {
    if (images.length < 2) return;
    const next = new window.Image();
    next.src = images[(current + 1) % images.length];
  }, [current, images]);

  useEffect(() => {
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let timer: ReturnType<typeof setInterval> | undefined;
    const update = () => {
      clearInterval(timer);
      if (!paused && !motion.matches && !document.hidden && images.length > 1) {
        timer = setInterval(() => setIndex((value) => value + 1), 4000);
      }
    };
    update();
    motion.addEventListener("change", update);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      motion.removeEventListener("change", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, [images.length, paused]);

  if (!images.length) return null;
  return <div className="about2-hero-carousel" data-advanced={index > 0} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
    {index > 0 && <Image key={`previous-${index}`} className="about2-hero-slide previous" src={images[(current - 1 + images.length) % images.length]} alt="" aria-hidden="true" width={1600} height={900} unoptimized />}
    <Image key={images[current]} className="about2-hero-slide current" src={images[current]} alt={alt} width={1600} height={900} priority unoptimized />
  </div>;
}
