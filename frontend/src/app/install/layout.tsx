import type { Metadata } from "next";

// Public address of the install page. KakaoTalk and other link previews need absolute URLs.
const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "https://jh2deity-collab.github.io/BaroNote";

const TITLE = "BaroNote 휴대폰 앱 설치";
const DESCRIPTION = "통화와 회의를 휴대폰에서 바로 녹음하세요. 안드로이드는 APK로 바로 설치하고, 아이폰은 홈 화면에 추가합니다.";

// Server-rendered metadata: the static HTML carries these tags, so link previews (KakaoTalk, Slack, etc.) show a card.
export const metadata: Metadata = {
  metadataBase: new URL(SITE),
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    type: "website",
    locale: "ko_KR",
    siteName: "BaroNote",
    title: TITLE,
    description: DESCRIPTION,
    url: `${SITE}/install/`,
    images: [{ url: `${SITE}/og-image.png`, width: 1200, height: 630, alt: "BaroNote — 휴대폰 녹음 앱 설치" }],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESCRIPTION,
    images: [`${SITE}/og-image.png`],
  },
};

export default function InstallLayout({ children }: { children: React.ReactNode }) {
  return children;
}
