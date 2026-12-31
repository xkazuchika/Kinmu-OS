"use client";

import { Button } from "@/components/ui";

/** Opens the browser's print dialog, which also saves as PDF. */
export function PrintButton() {
  return <Button onClick={() => window.print()}>印刷</Button>;
}
