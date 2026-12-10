import type { Metadata } from "next";
import { getLocaleContent } from "@/lib/kercadI18n";
import DownloadsContent from "./DownloadsContent";

const text = getLocaleContent("en", "downloads");
export const metadata: Metadata = {
  title: `${text.title} · kerCAD`,
  description: text.description,
};

export default function DownloadsPage() {
  return <DownloadsContent />;
}
