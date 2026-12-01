"use client";

import { Clock, Search, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/PageHeader";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import type { SearchHit } from "@/lib/types";
import { formatWhen } from "@/lib/utils";

const EXAMPLES = ["지난달 가격 이야기한 통화", "면접 일정 조율", "디자인 시안 피드백", "계약서 초안"];
const RECENT_KEY = "baronote.search.recent";
const MAX_RECENT = 6

function loadRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    return raw ? (JSON.parse(raw) as string[]).slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

function escapeRegExp(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Highlights the words of the query inside a snippet (the query is split on spaces). */
function Highlighted({ text, query }: { text: string; query: string }) {
  const terms = query.trim().split(/\s+/).filter((t) => t.length >= 2);
  if (terms.length === 0) return <>{text}</>;
  const parts = text.split(new RegExp(`(${terms.map(escapeRegExp).join("|")})`, "gi"));
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <mark key={i} className="rounded bg-accent-cyan/20 px-0.5 text-accent-cyan">
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

export default function SearchPage() {
  const [query, setQuery] = useState("");
  const [submitted, setSubmitted] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<string[]>([]);

  useEffect(() => {
    setRecent(loadRecent());
    // Deep links such as /search?q=김민수 (from the sidebar contact list) start a search immediately.
    const preset = new URLSearchParams(window.location.search).get("q");
    if (preset) setQuery(preset);
  }, []);

  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setHits(null);
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    const timer = setTimeout(() => {
      api
        .search(q, 20)
        .then((list) => {
          setHits(list);
          setError(null);
          setSubmitted(q);
        })
        .catch((e) => {
          setHits([]);
          setError(e instanceof Error ? e.message : String(e));
        })
        .finally(() => setLoading(false));
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  // Remember a query once the user has actually looked at its results.
  useEffect(() => {
    if (!submitted || loading || !hits) return;
    setRecent((list) => {
      const next = [submitted, ...list.filter((q) => q !== submitted)].slice(0, MAX_RECENT);
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
      return next;
    });
  }, [submitted, loading, hits]);

  const removeRecent = (q: string) => {
    const next = recent.filter((r) => r !== q);
    setRecent(next);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  };

  const showSuggestions = !query.trim();
  const resultCount = useMemo(() => hits?.length ?? 0, [hits]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <PageHeader
        eyebrow="Intelligence"
        title="맥락 검색"
        subtitle="모든 녹취와 요약을 자연어로 검색합니다. ⌘K 로도 어디서든 열 수 있습니다."
      />

      <div className="flex-1 overflow-y-auto px-8 py-7">
        <div className="mx-auto max-w-2xl">
          <div className="group flex h-12 items-center gap-3 rounded-xl border border-line bg-surface px-4 shadow-[0_8px_30px_-12px_rgba(0,0,0,0.6)] transition focus-within:border-accent-cyan/60 focus-within:shadow-glow">
            <Search className="h-4 w-4 text-accent-cyan" />
            <input
              autoFocus
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="예: 지난달 가격 이야기한 통화 찾아줘"
              aria-label="맥락 검색어"
              className="flex-1 bg-transparent text-[15px] text-ink placeholder:text-ink-muted/60 focus:outline-none"
            />
            {query && (
              <button onClick={() => setQuery("")} className="text-ink-muted hover:text-ink" aria-label="검색어 지우기">
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {showSuggestions && (
            <div className="mt-7 space-y-6">
              {recent.length > 0 && (
                <div>
                  <p className="mb-3 flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-ink-muted">
                    <Clock className="h-3 w-3" /> 최근 검색
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {recent.map((q) => (
                      <span key={q} className="group/chip flex items-center overflow-hidden rounded-full border border-line bg-surface/60 text-xs text-ink-muted transition hover:border-accent-cyan/40 hover:text-ink">
                        <button onClick={() => setQuery(q)} className="py-1.5 pl-3.5 pr-2">
                          {q}
                        </button>
                        <button onClick={() => removeRecent(q)} className="pr-2.5 text-ink-muted/60 hover:text-ink" aria-label={`${q} 기록 삭제`}>
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              )}
              <div>
                <p className="mb-3 flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-ink-muted">
                  <Sparkles className="h-3 w-3" /> 추천 검색어
                </p>
                <div className="flex flex-wrap gap-2">
                  {EXAMPLES.map((ex) => (
                    <button
                      key={ex}
                      onClick={() => setQuery(ex)}
                      className="rounded-full border border-line bg-surface/60 px-3.5 py-1.5 text-xs text-ink-muted transition hover:border-accent-cyan/40 hover:text-ink"
                    >
                      {ex}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {!showSuggestions && !loading && hits && !error && (
            <p className="mt-6 text-[11px] text-ink-muted">
              <span className="font-mono text-ink">{resultCount}</span>개 결과
            </p>
          )}
          {error && <p className="mt-6 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">검색하지 못했습니다: {error}</p>}

          <ul className="mt-4 space-y-3">
            {loading && Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-[88px] w-full rounded-xl" />)}
            {!loading && hits?.length === 0 && !error && (
              <li className="py-10 text-center text-xs text-ink-muted">일치하는 세션이 없습니다. 다른 표현으로 검색해 보세요.</li>
            )}
            {!loading &&
              hits?.map((hit) => (
                <li key={hit.session_id}>
                  <Link href={`/sessions/${hit.session_id}`} className="block">
                    <Card className="p-4 transition duration-200 hover:-translate-y-px hover:border-accent-cyan/40 hover:shadow-glow">
                      <div className="flex items-center justify-between gap-3">
                        <p className="text-sm font-medium text-ink">{hit.title}</p>
                        <span className="shrink-0 text-[11px] text-ink-muted">{formatWhen(hit.created_at)}</span>
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-ink-muted">
                        “<Highlighted text={hit.snippet} query={submitted} />”
                      </p>
                    </Card>
                  </Link>
                </li>
              ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
