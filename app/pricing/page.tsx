import Link from "next/link";
import { cookies } from "next/headers";
import { userForToken } from "@/lib/db";
import { SESSION_COOKIE } from "@/lib/auth";
import {
  FREE_SESSION_MINUTES,
  FREE_TRIALS,
  PAID_SESSION_MINUTES,
  PLANS,
  formatPrice,
  planPrice,
  priceLabel,
} from "@/lib/plans";
import { getCurrency } from "@/lib/currency";
import SiteNav from "@/components/SiteNav";
import SiteFooter from "@/components/SiteFooter";
import PricingSection from "@/components/PricingSection";
import CreditPackButtons from "@/components/CreditPackButtons";
import Faq from "@/components/Faq";
import ScrollFx from "@/components/ScrollFx";
import Marquee from "@/components/Marquee";

/** Only one currency is described, the one this visitor's country sees. */
export async function generateMetadata() {
  const currency = await getCurrency();
  const day = formatPrice(planPrice(PLANS.daily, currency), currency);
  const week = formatPrice(planPrice(PLANS.weekly, currency), currency);
  const month = formatPrice(planPrice(PLANS.monthly, currency), currency);
  return {
    title: "Pricing — Sotto",
    description: `Unlimited live interview answers from ${day} a day, ${week} a week or ${month} a month. Start free with ${FREE_TRIALS} calls.`,
  };
}

export default async function PricingPage() {
  const jar = await cookies();
  const user = await userForToken(jar.get(SESSION_COOKIE)?.value);
  const currency = await getCurrency();
  const free = PLANS.free;

  return (
    <>
      <SiteNav signedIn={!!user} />
      <ScrollFx />

      <main className="wrap">
        <section className="pricing-hero">
          <span className="pill pill-live">
            Unlimited calls · up to {PAID_SESSION_MINUTES} minutes each
          </span>
          <h1>Three plans, each one a step up</h1>
          <p>
            Starter gives you a day with calls of up to{" "}
            {PLANS.daily.sessionMinutes} minutes. Professional gives you a week,
             calls of up to {PLANS.weekly.sessionMinutes} minutes and mock
            interviews. Premium gives you a month, calls of up to{" "}
            {PLANS.monthly.sessionMinutes} minutes, mock interviews and priority
            support — and the lowest price per day. Start free: {FREE_TRIALS}{" "}
            calls of {FREE_SESSION_MINUTES} minutes, no card.
          </p>
        </section>

        <section className="section" style={{ borderTop: "none", paddingTop: 8 }}>
          <PricingSection loggedIn={!!user} />
        </section>

        <Marquee currency={currency} />

        <section className="section">
          <div className="section-title" data-reveal="">
            <span className="eyebrow">Compare</span>
            <h2>What you get for the money</h2>
            <p>
              {currency === "USD"
                ? `Parakeet AI figures are the US prices their page and independent reviews showed on 4 Dec 2026, in dollars. Sotto prices are in US dollars: ${formatPrice(planPrice(PLANS.daily, currency), currency)} a day, ${formatPrice(planPrice(PLANS.weekly, currency), currency)} a week and ${formatPrice(planPrice(PLANS.monthly, currency), currency)} a month.`
                : `Parakeet AI sells in US dollars and does not list naira prices; check their site for current prices. Sotto prices are in naira: ${priceLabel(PLANS.daily.priceNgn)} a day, ${priceLabel(PLANS.weekly.priceNgn)} a week and ${priceLabel(PLANS.monthly.priceNgn)} a month.`}
            </p>
          </div>
          <div className="compare">
            <div>What you get</div>
            <div>Sotto</div>
            <div>Parakeet AI</div>

            <div>Free try</div>
            <div className="ours">
              {FREE_TRIALS} calls × {FREE_SESSION_MINUTES} minutes (
              {FREE_TRIALS * FREE_SESSION_MINUTES} min)
            </div>
            <div>10 sessions × 10 minutes</div>

            <div>Day pass</div>
            <div className="ours">
              {formatPrice(planPrice(PLANS.daily, currency), currency)}/day
            </div>
            <div>No day pass</div>

            <div>Weekly</div>
            <div className="ours">
              {formatPrice(planPrice(PLANS.weekly, currency), currency)}/week
            </div>
            <div>{currency === "USD" ? "$78/week" : "Priced in US dollars"}</div>

            <div>Monthly</div>
            <div className="ours">
              {formatPrice(planPrice(PLANS.monthly, currency), currency)}/month
            </div>
            <div>
              {currency === "USD" ? "$149.90/month" : "Priced in US dollars"}
            </div>

            <div>Longest single call</div>
            <div className="ours">
              {PLANS.daily.sessionMinutes} / {PLANS.weekly.sessionMinutes} /{" "}
              {PLANS.monthly.sessionMinutes} min by plan
            </div>
            <div>~30 minutes per credit</div>

            <div>Mock practice interviews</div>
            <div className="ours">Professional and Premium</div>
            <div>Included</div>

            <div>Answers per call</div>
            <div className="ours">Unlimited</div>
            <div>Included</div>

            <div>Credits to manage</div>
            <div className="ours">None — one price per period</div>
            <div>
              {currency === "USD"
                ? "From $38 per credit hour"
                : "Sold in credit hours"}
            </div>

            <div>Where it runs</div>
            <div className="ours">Browser, phone, nothing to install</div>
            <div>Desktop app and browser</div>
          </div>
          <p className="small" style={{ marginTop: 12 }}>
            Check the competitor&apos;s site before you rely on those figures.
            Sotto prices are what this deployment charges today.
          </p>
        </section>

        <section className="section">
          <div className="section-title">
            <span className="eyebrow">Free plan</span>
            <h2>
              {FREE_TRIALS} calls, {FREE_SESSION_MINUTES} minutes each
            </h2>
          </div>
          <div className="grid cols-3">
            <div className="card">
              <span className="num">01</span>
              <h3>{free.minutes} minutes to try it</h3>
              <p className="small">
                Enough for one real conversation, start to finish — not a
                two-minute teaser.
              </p>
            </div>
            <div className="card">
              <span className="num">02</span>
              <h3>Every feature switched on</h3>
              <p className="small">
                Live transcript, auto answers, résumé grounding — the free plan
                is the paid product with a shorter leash.
              </p>
            </div>
            <div className="card">
              <span className="num">03</span>
              <h3>Nothing is deleted</h3>
              <p className="small">
                Upgrade later and the sessions you already recorded are still
                there.
              </p>
            </div>
          </div>
        </section>

        <section className="section" id="topup">
          <div className="section-title">
            <span className="eyebrow">Top up</span>
            <h2>Need a few more minutes?</h2>
            <p>
              Running low on the free plan? Buy a one-off minute pack — no
              subscription. Packs only add time; they don&apos;t change your plan.
            </p>
          </div>
          <CreditPackButtons />
        </section>

        <section className="section">
          <div className="section-title">
            <span className="eyebrow">Questions</span>
            <h2>Billing and privacy</h2>
          </div>
          <Faq />
        </section>

        <section className="section cta-band" data-reveal="">
          <h2>Start with {FREE_TRIALS} free calls</h2>
          <p className="small">No card. Cancel nothing, because you haven&apos;t paid.</p>
          <Link
            href={user ? "/dashboard" : "/signup"}
            className="btn btn-primary btn-lg"
          >
            {user ? "Open dashboard" : "Create free account"}
          </Link>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
