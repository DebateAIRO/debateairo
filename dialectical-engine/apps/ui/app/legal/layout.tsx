import type { ReactNode } from "react";
import { SectionAtFirst } from "@/components/legal/SectionAtFirst";

/** Opened at one of its parts, the page shows that part from the first paint (components/legal/SectionAtFirst.tsx). */
export default function LegalNoticeLayout({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <>
      <SectionAtFirst />
      {children}
    </>
  );
}
