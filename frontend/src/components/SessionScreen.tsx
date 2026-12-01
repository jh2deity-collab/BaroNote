"use client";

import { ArrowLeft, Trash2 } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { ActionHub } from "@/components/ActionHub";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { SessionDetail } from "@/components/SessionDetail";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { toast } from "@/lib/toast";
import type { Contact, SessionDetail as Detail } from "@/lib/types";

export default function SessionScreen() {
  const { id } = useParams<{ id: string }>();
  const [session, setSession] = useState<Detail | null>(null);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const router = useRouter();

  const deleteSession = async () => {
    setDeleting(true);
    try {
      await api.deleteSession(id);
      toast.success("녹음을 삭제했습니다.");
      router.push("/inbox");
    } catch (e) {
      toast.error(`삭제하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const refresh = useCallback(async () => {
    setSession(await api.getSession(id));
  }, [id]);

  useEffect(() => {
    refresh().catch((e) => setLoadError(e instanceof Error ? e.message : String(e)));
    api.listContacts().then(setContacts).catch(() => setContacts([]));
  }, [refresh]);

  // A phone recording is still being transcribed/analysed: refresh until it settles.
  useEffect(() => {
    if (session?.status !== "processing") return;
    const id = window.setInterval(() => {
      refresh().catch(() => undefined);
    }, 3000);
    return () => window.clearInterval(id);
  }, [session?.status, refresh]);

  if (loadError) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
        <p className="text-sm text-ink">세션을 찾을 수 없습니다.</p>
        <p className="text-xs text-ink-muted">{loadError}</p>
        <Link href="/inbox" className="text-xs text-accent-cyan hover:underline">
          받은 녹음으로 돌아가기
        </Link>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="flex h-full min-h-0">
        <div className="mx-auto w-full max-w-3xl space-y-6 px-8 py-10">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-9 w-2/3" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-56 w-full" />
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0">
      <section className="min-w-0 flex-1 overflow-y-auto">
        <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-obsidian/70 px-8 py-3 backdrop-blur-md">
          <Link href="/inbox" className="flex items-center gap-1.5 text-xs text-ink-muted transition hover:text-ink">
            <ArrowLeft className="h-3.5 w-3.5" /> 받은 녹음
          </Link>
          <button
            onClick={() => setConfirmDelete(true)}
            className="ml-auto flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-ink-muted transition hover:bg-red-500/10 hover:text-red-300"
          >
            <Trash2 className="h-3.5 w-3.5" /> 삭제
          </button>
          <ConfirmDialog
            open={confirmDelete}
            title="이 녹음을 삭제할까요?"
            description={`"${session.title}"의 녹취, 요약, 제안된 액션과 일정이 함께 삭제됩니다. 되돌릴 수 없습니다.`}
            confirmLabel="삭제"
            danger
            busy={deleting}
            onConfirm={deleteSession}
            onClose={() => !deleting && setConfirmDelete(false)}
          />
        </div>
        <SessionDetail session={session} contacts={contacts} onChange={setSession} />
      </section>
      <aside className="hidden w-[380px] shrink-0 border-l border-line bg-surface/30 backdrop-blur-sm lg:block">
        <ActionHub
          session={session}
          onRefresh={refresh}
          onError={(message) => toast.error(message)}
        />
      </aside>
    </div>
  );
}
