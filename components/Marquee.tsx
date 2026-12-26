import { FREE_SESSION_MINUTES, FREE_TRIALS, PLANS, priceLabel } from "@/lib/plans";

/**
 * A slow-moving strip of true facts about Sotto, like the logo band on
 * cal.com. The list is drawn twice so the loop has no visible jump; the
 * second copy is hidden from screen readers. Hover pauses it.
 */
const ITEMS = [
  "No bot joins the call",
  "No extension to install",
  "Runs in one browser tab",
  "Answers built from your résumé",
  `${FREE_TRIALS} free calls · ${FREE_SESSION_MINUTES} min each`,
  "Mock interviews — spoken or typed",
  "Notes after every call",
  "Works on your phone",
  `Plans from ${priceLabel(PLANS.daily.priceNgn)} a day`,
];

export default function Marquee() {
  return (
    <div className="ticker" role="marquee" aria-label="Sotto at a glance">
      <div className="ticker-track">
        <ul className="ticker-list">
          {ITEMS.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <ul className="ticker-list" aria-hidden="true">
          {ITEMS.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
