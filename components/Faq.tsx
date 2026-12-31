"use client";

import { useState } from "react";
import {
  FREE_SESSION_MINUTES,
  FREE_TRIALS,
  PLANS,
  priceLabel,
  usdLabel,
} from "@/lib/plans";
import { useCurrency } from "./CurrencyProvider";

const GROUPS: { id: string; label: string; items: { q: string; a: string }[] }[] = [
  {
    id: "features",
    label: "Using it",
    items: [
      {
        q: "How does Sotto hear the call?",
        a: "It listens to the audio your computer is already playing — share the call tab with its audio — plus your own microphone. Nothing joins the meeting: no bot, no invite, no participant called Sotto.",
      },
      {
        q: "Does it work on a phone?",
        a: "Yes. Open the session on your phone, allow the microphone and hold it near the call. The layout is built for a phone: transcript above, answer below, ask bar pinned to the bottom.",
      },
      {
        q: "How fast is the answer?",
        a: "With auto answer on, a draft starts the moment a question is detected and words appear in about a second. You can also press Answer last, or type a question yourself.",
      },
      {
        q: "Will the answers sound like me?",
        a: "Answers are built from the résumé, the job description and any notes you add to the session, so they use your roles, numbers and projects rather than generic advice.",
      },
      {
        q: "Which browsers work?",
        a: "Any modern Chrome, Edge, Safari or Firefox. Safari has no built-in speech engine, so Sotto transcribes through Deepgram instead — that path works everywhere.",
      },
    ],
  },
  {
    id: "privacy",
    label: "Privacy",
    items: [
      {
        q: "Is a bot in my meeting?",
        a: "No. Sotto never joins the call. It captures audio locally in your browser and sends the audio only to the speech-to-text service (Deepgram, or your browser's own speech engine). The written transcript is then sent to the AI answer service.",
      },
      {
        q: "Do you record the call?",
        a: "No. Sotto does not record or store audio. It stores the written transcript, your answers and the notes so you can go back over a session. You can delete any session, résumé or document in your dashboard, or delete your whole account there.",
      },
      {
        q: "Who can see my sessions?",
        a: "Only you. Every transcript and session is tied to your account on the server, and signed-out requests are refused. The full detail is in the privacy policy at /privacy.",
      },
      {
        q: "Can I use Sotto in any interview?",
        a: "Use it only where AI help is allowed. Many employers forbid live AI help in interviews and tests. Recording or transcribing another person can also need their consent by law. Check the rules that apply to you before you use Sotto.",
      },
    ],
  },
  {
    id: "billing",
    label: "Billing",
    items: [
      {
        q: "What does the free plan include?",
        a: `${FREE_TRIALS} calls of up to ${FREE_SESSION_MINUTES} minutes each — ${FREE_TRIALS * FREE_SESSION_MINUTES} minutes in total, no card. When they are used up, upgrading keeps your transcripts.`,
      },
      {
        q: "How long can one call run?",
        a: "A single call stops at 20 minutes on Starter, 30 on Professional and 40 on Premium. Paid plans have no monthly minute cap, so start a fresh session and keep going.",
      },
      {
        q: "Are mock interviews on every plan?",
        a: "No. Live calls work on every plan, but mock practice interviews come with Professional and Premium.",
      },
      {
        q: "How do I cancel?",
        a: "Open your dashboard and press Cancel renewal. Charges stop at once, and access continues until the end of the period you paid for. The account then returns to the free plan.",
      },
      {
        q: "Do credits expire?",
        a: "We sell subscriptions by the day, week or month, so there are no credits to expire. One price covers every call in that period.",
      },
    ],
  },
];

export default function Faq() {
  const currency = useCurrency();
  const [active, setActive] = useState(GROUPS[0].id);
  const group = GROUPS.find((g) => g.id === active) ?? GROUPS[0];
  const payItem =
    currency === "USD"
      ? {
          q: "How do I pay?",
          a: `Outside Nigeria prices are in US dollars: Starter ${usdLabel(PLANS.daily.priceUsd)} a day, Professional ${usdLabel(PLANS.weekly.priceUsd)} a week and Premium ${usdLabel(PLANS.monthly.priceUsd)} a month. Payment is by card through Polar, and the plan renews until you stop it on the dashboard.`,
        }
      : {
          q: "How do I pay?",
          a: `In Nigeria prices are in naira: Starter ${priceLabel(PLANS.daily.priceNgn)} a day, Professional ${priceLabel(PLANS.weekly.priceNgn)} a week and Premium ${priceLabel(PLANS.monthly.priceNgn)} a month. Payment goes through Paystack, and the plan renews until you stop it on the dashboard.`,
        };
  const items = [...group.items, ...(group.id === "billing" ? [payItem] : [])];

  return (
    <div className="faq">
      <div className="chips" role="tablist" aria-label="FAQ topics">
        {GROUPS.map((g) => (
          <button
            key={g.id}
            type="button"
            role="tab"
            aria-selected={g.id === active}
            className={g.id === active ? "chip on" : "chip"}
            onClick={() => setActive(g.id)}
          >
            {g.label}{" "}
            <span className="chip-count">
              {g.items.length + (g.id === "billing" ? 1 : 0)}
            </span>
          </button>
        ))}
      </div>

      {items.map((item) => (
        <details className="faq-item" key={item.q}>
          <summary>{item.q}</summary>
          <p>{item.a}</p>
        </details>
      ))}
    </div>
  );
}
