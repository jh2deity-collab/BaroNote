import SessionScreen from "@/components/SessionScreen";

// Session pages load their data at runtime from the local API, so none are pre-rendered (static export).
export function generateStaticParams() {
  // One placeholder keeps the export happy; the page is never linked from the phone app.
  return [{ id: "placeholder" }];
}

export default function SessionPage() {
  return <SessionScreen />;
}
