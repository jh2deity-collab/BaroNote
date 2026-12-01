"use client";

import { ClipboardPaste, Loader2, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";
import { parseTranscript, speakerNames } from "@/lib/transcript";
import { Card } from "./ui/card";

const EXAMPLE = `[00:00] 김민수: 지난번 견적서 단가가 조금 높은 것 같습니다.
나: 물량 1,000건 이상이면 5% 낮춰 드릴 수 있어요.
김민수: 그 조건으로 진행하기로 하죠. 최종 미팅을 다음 주 화요일 오후 2시에 잡죠.
나: 네, 다음 주 화요일 오후 2시에 본사 회의실에서 뵙겠습니다. 견적서 수정본은 오늘 중으로 메일로 보내 드리겠습니다.`;

/** Analyse a transcript that already exists (from Teams, Zoom, Meet captions, or a typed note). No keys needed. */
export function TranscriptPaste() {
  const router = useRouter();
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);

  const parsed = useMemo(() => parseTranscript(text), [text]);
  const names = useMemo(() => speakerNames(parsed), [parsed]);

  const submit = async () => {
    if (parsed.length === 0 || busy) return;
    setBusy(true);
    try {
      const session = await api.createSession(title.trim() || `붙여넣은 녹취 ${new Date().toLocaleDateString("ko-KR")}`, "paste", names);
      await api.pasteSegments(session.id, parsed);
      await api.analyze(session.id);
      toast.success("분석이 완료되었습니다.");
      router.push(`/sessions/${session.id}`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Card className="p-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <ClipboardPaste className="h-4 w-4 text-accent-cyan" />
            <h2 className="text-sm font-semibold tracking-tight">녹취문 붙여넣기</h2>
          </div>
          <p className="mt-1 text-xs text-ink-muted">
            화상회의 자막이나 메모를 그대로 붙여넣으세요. <span className="font-mono">이름: 내용</span> 형식이면 화자가 구분됩니다.
          </p>
        </div>
        <button
          onClick={() => setText(EXAMPLE)}
          className="shrink-0 rounded-full border border-line px-3 py-1 text-[11px] text-ink-muted transition hover:border-accent-cyan/40 hover:text-ink"
        >
          예시 넣기
        </button>
      </div>

      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={7}
        spellCheck={false}
        placeholder={"김민수: 단가를 조정할 수 있을까요?\n나: 네, 1,000건 이상이면 5% 할인 가능합니다."}
        className="mt-4 w-full resize-y rounded-xl border border-line bg-obsidian/70 p-4 font-mono text-[13px] leading-relaxed text-ink placeholder:text-ink-muted/50 focus:border-accent-cyan/60 focus:outline-none focus:ring-2 focus:ring-accent-cyan/20"
      />

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value.slice(0, 200))}
          placeholder="세션 제목 (비워 두면 자동)"
          className="h-10 min-w-[220px] flex-1 rounded-lg border border-line bg-obsidian/70 px-3 text-sm text-ink placeholder:text-ink-muted/50 focus:border-accent-cyan/60 focus:outline-none"
        />
        <div className="flex items-center gap-2 text-[11px] text-ink-muted">
          <span className="rounded-md border border-line px-2 py-1 font-mono">{parsed.length}개 발화</span>
          {names.length > 0 && <span className="rounded-md border border-line px-2 py-1">{names.join(", ")}</span>}
        </div>
        <button
          onClick={submit}
          disabled={parsed.length === 0 || busy}
          className="flex h-10 items-center gap-2 rounded-lg bg-gradient-to-r from-accent-cyan to-accent-indigo px-5 text-sm font-medium text-obsidian shadow-[0_6px_18px_-8px_rgba(56,189,248,0.7)] transition hover:brightness-110 disabled:opacity-40"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          분석하기
        </button>
      </div>
    </Card>
  );
}
