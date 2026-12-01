import { redirect } from "next/navigation";

// Where the root address goes depends on the build: the desktop app opens its workspace, the GitHub Pages
// site opens the install guide, and the Android app opens the phone screen directly.
export default function Home() {
  const target = process.env.NEXT_PUBLIC_APP_TARGET;
  redirect(target === "apk" ? "/mobile" : target === "pages" ? "/install" : "/live");
}
