"use client";

import { motion } from "framer-motion";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { CommandSearch } from "./CommandSearch";
import { Sidebar } from "./Sidebar";
import { Toaster } from "./Toaster";

/** 3-pane command center frame: sidebar | workspace (each page supplies its own right panel). */
export function AppShell({ children }: { children: ReactNode }) {
  const [searchOpen, setSearchOpen] = useState(false);
  const pathname = usePathname();
  // The phone app and its install guide are full-screen surfaces: no desktop sidebar.
  const fullScreen = pathname.startsWith("/mobile") || pathname.startsWith("/install");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (fullScreen) {
    return <div className="min-h-[100dvh] bg-obsidian">{children}</div>;
  }

  return (
    <div className="flex h-screen overflow-hidden bg-obsidian">
      <Sidebar onOpenSearch={() => setSearchOpen(true)} />
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Each page eases in on navigation; keyed by path so the transition runs per route. */}
        <motion.div
          key={pathname}
          className="flex min-h-0 flex-1 flex-col"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        >
          {children}
        </motion.div>
      </main>
      <CommandSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
      <Toaster />
    </div>
  );
}
