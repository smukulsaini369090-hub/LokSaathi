"use client";

import React, { useEffect } from "react";
import { OfflineSchemeFallback } from "@/components/OfflineSchemeFallback";

export default function SchemeDetailError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.warn("LokSaathi scheme route recovered:", error?.digest || "offline_or_network_fallback");
  }, [error?.digest]);

  return <OfflineSchemeFallback onRetry={reset} />;
}
