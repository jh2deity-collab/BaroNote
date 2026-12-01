"use client";

import { AnimatePresence, motion } from "framer-motion";
import { Search, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import type { SearchHit } from "@/lib/types";
import { formatDate } from "@/lib/utils";

/** Cmd/Ctrl+K natural-language search across all transcripts and summaries. */
export function CommandSearch({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) setTimeout(() => inputRef.current?.focus(), 0);
  }, [open]);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setHits([]);
      return;
    }
    setLoading(true);
    const timer = setTimeout(() => {
      api
        .search(q)
        .then(setHits)
        .catch(() => setHits([]))
        .finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!open) setQuery("");
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/60 pt-[15vh] backdrop-blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onClick={onClose}
        >
          <motion.div
            className="w-full max-w-xl overflow-hidden rounded-xl border border-line bg-surface shadow-2xl shadow-black/50"
            initial={{ y: -8, scale: 0.98 }}
            animate={{ y: 0, scale: 1 }}
            exit={{ y: -8, scale: 0.98 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3 border-b border-line px-4">
              <Search className="h-4 w-4 text-accent-cyan" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && onClose()}
                placeholder="예: 지난달 가격 이야기한 통화 찾아줘"
                className="h-14 flex-1 bg-transparent text-sm text-ink placeholder:text-ink-muted/60 focus:outline-none"
              />
              <button onClick={onClose} className="text-ink-muted hover:text-ink" aria-label="닫기">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="max-h-[50vh] overflow-y-auto p-2">
              {!query.trim() && <p className="px-3 py-6 text-center text-xs text-ink-muted">모든 녹취문과 요약을 자연어로 검색합니다.</p>}
              {query.trim() && !loading && hits.length === 0 && (
                <p className="px-3 py-6 text-center text-xs text-ink-muted">일치하는 세션이 없습니다.</p>
              )}
              {hits.map((hit) => (
                <Link
                  key={hit.session_id}
                  href={`/sessions/${hit.session_id}`}
                  onClick={onClose}
                  className="block rounded-lg px-3 py-2.5 hover:bg-white/[0.05]"
                >
                  <div className="flex items-center justify-between gap-3">
                    <p className="truncate text-sm text-ink">{hit.title}</p>
                    <span className="shrink-0 text-[11px] text-ink-muted">{formatDate(hit.created_at)}</span>
                  </div>
                  <p className="mt-0.5 line-clamp-1 text-xs text-ink-muted">{hit.snippet}</p>
                </Link>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
