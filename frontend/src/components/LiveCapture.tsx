"use client";

import { useEffect, useState } from "react";
import { fetchHealth } from "@/lib/api";
import type { Health } from "@/lib/types";
import { BrowserLiveRecorder } from "./BrowserLiveRecorder";
import { LiveRecorder } from "./LiveRecorder";
import { Skeleton } from "./ui/skeleton";

/**
 * Chooses the live capture engine from the server's health report:
 *  - Deepgram key configured  -> streaming transcription with speaker diarization (LiveRecorder)
 *  - otherwise                -> browser speech recognition, no key needed (BrowserLiveRecorder)
 */
export function LiveCapture() {
  const [health, setHealth] = useState<Health | null | undefined>(undefined);

  useEffect(() => {
    fetchHealth().then(setHealth);
  }, []);

  if (health === undefined) {
    return (
      <div className="w-full p-8">
        <Skeleton className="h-[420px] w-full rounded-2xl" />
      </div>
    );
  }
  if (health?.deepgram_configured) return <LiveRecorder />;
  return <BrowserLiveRecorder offline={health === null} />;
}
