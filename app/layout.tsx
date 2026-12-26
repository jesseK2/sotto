import "./globals.css";
import type { Metadata } from "next";
import { FREE_SESSION_MINUTES, FREE_TRIALS } from "@/lib/plans";
import { getCurrency } from "@/lib/currency";
import CurrencyProvider from "@/components/CurrencyProvider";

export const metadata: Metadata = {
  title: "Sotto — live answers on any call",
  description: `A live call assistant: transcribes the conversation and drafts your next answer. ${FREE_TRIALS} free calls of ${FREE_SESSION_MINUTES} minutes, then subscribe.`,
  openGraph: {
    title: "Sotto — live answers on any call",
    description: `Live answers on any call. ${FREE_TRIALS} free calls of ${FREE_SESSION_MINUTES} minutes.`,
    images: [{ url: "/sotto-logo.png", width: 1024, height: 1024, alt: "Sotto" }],
  },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const currency = await getCurrency();
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/* set the theme before first paint so there is no flash */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('sotto-theme');if(t!=='light'&&t!=='dark'){t=window.matchMedia('(prefers-color-scheme: light)').matches?'light':'dark';}document.documentElement.dataset.theme=t;}catch(e){}})();`,
          }}
        />
      </head>
      <body>
        <CurrencyProvider initial={currency}>{children}</CurrencyProvider>
      </body>
    </html>
  );
}
