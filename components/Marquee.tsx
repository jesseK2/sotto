import {
  FREE_SESSION_MINUTES,
  FREE_TRIALS,
  PLANS,
  formatPrice,
  planPrice,
  type Currency,
} from "@/lib/plans";

/**
 * A slow-moving strip of true facts about Sotto, like the logo band on
 * cal.com. The list is drawn twice so the loop has no visible jump; the
 * second copy is hidden from screen readers. Hover pauses it.
 */
function itemsFor(currency: Currency): string[] {
  return [
    "No bot joins the call",
    "No extension to install",
    "Runs in one browser tab",
    "Answers built from your résumé",
    `${FREE_TRIALS} free calls · ${FREE_SESSION_MINUTES} min each`,
    "Mock interviews — spoken or typed",
    "Notes after every call",
    "Works on your phone",
    `Plans from ${formatPrice(planPrice(PLANS.daily, currency), currency)} a day`,
  ];
}

export default function Marquee({ currency = "NGN" }: { currency?: Currency }) {
  const items = itemsFor(currency);
  return (
    <div className="ticker" role="marquee" aria-label="Sotto at a glance">
      <div className="ticker-track">
        <ul className="ticker-list">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <ul className="ticker-list" aria-hidden="true">
          {items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
