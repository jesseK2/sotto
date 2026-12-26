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
  perDay,
  planPrice,
} from "@/lib/plans";
import { getCurrency } from "@/lib/currency";
import SiteNav from "@/components/SiteNav";
import SiteFooter from "@/components/SiteFooter";
import PricingSection from "@/components/PricingSection";
import Faq from "@/components/Faq";
import ScrollFx from "@/components/ScrollFx";
import Marquee from "@/components/Marquee";
import DemoTabs from "@/components/DemoTabs";

export default async function Home() {
  const jar = await cookies();
  const user = await userForToken(jar.get(SESSION_COOKIE)?.value);
  const currency = await getCurrency();
  const freeMinutes = FREE_TRIALS * FREE_SESSION_MINUTES;
  const fromPrice = formatPrice(planPrice(PLANS.daily, currency), currency);

  return (
    <>
      <SiteNav signedIn={!!user} />
      <ScrollFx />

      <main className="wrap">
        {/* ------------------------------------------------------------- hero */}
        <section className="hero-center">
          <Link href="/pricing" className="announce">
            <span className="announce-dot" aria-hidden="true" />
            <span>
              <b>{FREE_TRIALS} free calls</b> · {FREE_SESSION_MINUTES} min each ·
              no card
            </span>
          </Link>
          <h1>
            Your <em>real-time</em> AI interview assistant
          </h1>
          <p className="hero-sub">
            Sotto listens to the call in your browser, transcribes the other
            person as they speak, and drafts the answer you say next — built
            from your résumé, your notes and the job description.
          </p>
          <div className="hero-actions">
            <Link
              href={user ? "/dashboard" : "/signup"}
              className="btn btn-primary btn-lg"
            >
              {user ? "Open dashboard" : `Start free — ${FREE_TRIALS} calls`}
            </Link>
            <Link href="/pricing" className="btn btn-lg">
              See pricing
            </Link>
          </div>
          <div className="trust-row hero-trust">
            <span className="pill pill-live">no bot joins the call</span>
            <span className="pill">no extension</span>
            <span className="pill">works in your browser</span>
          </div>
          <p className="small muted hero-fine">
            {freeMinutes} minutes free · calls up to{" "}
            {PAID_SESSION_MINUTES} minutes on paid plans · from {fromPrice}/day
          </p>
        </section>

        <section className="hero-stage" aria-label="Sotto in a live call">
          <div className="hero-glow" aria-hidden="true" />
          <div className="device">
            <div className="device-bar">
              <span>12:04</span>
              <span className="device-live">
                <i /> listening
              </span>
            </div>
            <div className="mock">
              <div className="mock-head">
                <strong>Product interview</strong>
                <span className="pill pill-live">auto answer</span>
              </div>
              <div className="mock-line">
                <time>12:03:41</time>
                Tell me about a time you disagreed with your manager.
              </div>
              <div className="mock-line">
                <time>12:03:52</time>
                Sure — we were rewriting how pricing worked…
              </div>
              <div className="mock-answer">
                <span className="pill pill-live">suggested answer</span>
                <p>
                  “Last quarter we rewrote the pricing page and my manager wanted
                  to ship without testing. I asked for two days of interviews
                  with five customers first. Two of them couldn&apos;t find the
                  annual toggle, so we fixed it before launch — signups went up
                  18% in the first month.”
                  <span className="caret" aria-hidden="true" />
                </p>
              </div>
            </div>
          </div>
        </section>

        <Marquee currency={currency} />

        {/* --------------------------------------------------------- features */}
        <section className="section" id="features">
          <div className="section-title section-title-center" data-reveal="">
            <span className="eyebrow">Why Sotto</span>
            <h2>Built for the moment the question lands</h2>
            <p>
              No bot to invite, nothing to install. Open a tab and Sotto
              handles the hearing, the drafting and the remembering.
            </p>
          </div>
          <div className="bento stagger">
            <div className="card card-lift feature" data-reveal="">
              <span className="feature-icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 12h2l2-6 3 12 3-9 2 5h6" />
                </svg>
              </span>
              <h3>It hears the call, not a bot</h3>
              <p>
                Share the call tab with its audio and your microphone joins in.
                Speech lands on screen in well under a second, and the other
                person never sees a participant called Sotto.
              </p>
            </div>
            <div className="card card-lift feature" data-reveal="">
              <span className="feature-icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />
                </svg>
              </span>
              <h3>The answer arrives while they talk</h3>
              <p>
                With auto answer on, a draft starts the moment a question is
                detected. Otherwise press Answer last, or type the question
                yourself.
              </p>
            </div>
            <div className="card card-lift feature" data-reveal="">
              <span className="feature-icon" aria-hidden="true">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="8" r="4" />
                  <path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5" />
                </svg>
              </span>
              <h3>Answers that sound like you</h3>
              <p>
                Upload your résumé and paste the job description once. Every answer
                then uses your roles, numbers and projects instead of generic
                advice.
              </p>
            </div>
          </div>
          <div className="use-pills" data-reveal="">
            <span className="pill">Software interviews</span>
            <span className="pill">Mock practice</span>
            <span className="pill">Sales calls</span>
            <span className="pill">Recruiter screens</span>
            <span className="pill">Design reviews</span>
            <span className="pill">Customer support</span>
          </div>
        </section>

        {/* ----------------------------------------------------- numbers */}
        <section className="section" aria-label="Sotto in numbers">
          <div className="stats-band stagger">
            <div className="stat" data-reveal="">
              <strong>{FREE_TRIALS}</strong>
              <span>free calls, {FREE_SESSION_MINUTES} minutes each</span>
            </div>
            <div className="stat" data-reveal="">
              <strong>0</strong>
              <span>apps to install — it runs in your browser</span>
            </div>
            <div className="stat" data-reveal="">
              <strong>1</strong>
              <span>tab, on a laptop or a phone</span>
            </div>
            <div className="stat" data-reveal="">
              <strong>
                {formatPrice(perDay(PLANS.monthly, currency), currency)}
              </strong>
              <span>a day on Premium — the lowest day rate</span>
            </div>
          </div>
        </section>

        {/* -------------------------------------------- mid-conversation list */}
        <section className="section">
          <div className="section-title" data-reveal="">
            <span className="eyebrow">During the call</span>
            <h2>Everything you need, mid-conversation</h2>
            <p>
              Transcript, answers and the bits in between, all in one screen that
              fits a phone.
            </p>
          </div>
          <DemoTabs />
          <div className="split" style={{ marginTop: 16 }}>
            <div className="card" data-reveal="">
              <h3>Technical and design calls</h3>
              <p className="small">
                Coding questions come back as code you can read out, and system
                design questions come back as a structure — read path, write
                path, cache, queue — rather than an essay.
              </p>
              <div className="mini-row">
                <span className="pill">code</span>
                <span className="pill">system design</span>
                <span className="pill">behavioural</span>
              </div>
            </div>
            <div className="card" data-reveal="">
              <h3>Nobody sees it on your screen</h3>
              <p className="small">
                Nothing joins the meeting and nothing is installed. Sotto runs in
                a browser tab you keep on a second screen or your phone, and the
                only person who sees the answer is you.
              </p>
              <div className="mini-row">
                <span className="pill">no extension</span>
                <span className="pill">no desktop app</span>
                <span className="pill">no bot</span>
              </div>
            </div>
          </div>
        </section>

        {/* --------------------------------------------------------- pricing */}
        <section className="section" id="pricing">
          <div className="section-title" data-reveal="">
            <span className="eyebrow">Pricing</span>
            <h2>Three plans. One price each.</h2>
            <p>
              One subscription covers every call. No credits, no per-answer
              charges, no minute maths at checkout.
            </p>
          </div>
          <PricingSection loggedIn={!!user} compact />
          <p className="small muted" style={{ marginTop: 12 }}>
            Starter is {formatPrice(planPrice(PLANS.daily, currency), currency)} a
            day with {PLANS.daily.sessionMinutes}-minute calls. Professional is{" "}
            {formatPrice(planPrice(PLANS.weekly, currency), currency)} a week with{" "}
            {PLANS.weekly.sessionMinutes}-minute calls and mock interviews.
            Premium is {formatPrice(planPrice(PLANS.monthly, currency), currency)} a
            month with {PLANS.monthly.sessionMinutes}-minute calls, mock
            interviews and priority support.
          </p>
        </section>

        {/* ------------------------------------------------------- how it works */}
        <section className="section" id="how">
          <div className="section-title" data-reveal="">
            <span className="eyebrow">How it works</span>
            <h2>Before, during, and after the call</h2>
            <p>
              Set it up once. After that a call is two taps and a read.
            </p>
          </div>
          <ol className="steps-list stagger">
            <li data-reveal="">
              <span className="num">01</span>
              <div>
                <h3>Create the session</h3>
                <p className="small">
                  Give it a title, paste the job description and drop in your
                  résumé. Thirty seconds, once per role.
                </p>
              </div>
            </li>
            <li data-reveal="">
              <span className="num">02</span>
              <div>
                <h3>Press Start listening</h3>
                <p className="small">
                  Share the call tab with its audio — or just allow the
                  microphone on your phone. Check the meter moves, then join the
                  call as normal.
                </p>
              </div>
            </li>
            <li data-reveal="">
              <span className="num">03</span>
              <div>
                <h3>Read, then say it in your own words</h3>
                <p className="small">
                  Answers stream in as the questions land. Afterwards the
                  transcript and every answer are saved for review.
                </p>
              </div>
            </li>
          </ol>
        </section>

        {/* -------------------------------------------------------- anywhere */}
        <section className="section">
          <div className="section-title" data-reveal="">
            <span className="eyebrow">Anywhere</span>
            <h2>Your advantage, on any screen</h2>
          </div>
          <div className="grid cols-2 stagger" data-reveal="">
            <div className="card">
              <h3>Works in your browser</h3>
              <p className="small">
                Desktop Chrome, Edge, Safari or Firefox. Share the meeting tab,
                keep Sotto beside it. Nothing to install.
              </p>
              <Link href={user ? "/dashboard" : "/signup"} className="btn">
                {user ? "Open dashboard" : "Start free"}
              </Link>
            </div>
            <div className="card">
              <h3>Works on your phone</h3>
              <p className="small">
                Same web app, laid out for a phone: transcript above, answer
                below, ask bar at the bottom. Hold it near the call and read.
              </p>
              <Link href={user ? "/dashboard" : "/signup"} className="btn">
                {user ? "Open dashboard" : "Start free"}
              </Link>
            </div>
          </div>
        </section>

        {/* ------------------------------------------------------------- faq */}
        <section className="section" id="faq">
          <div className="section-title" data-reveal="">
            <span className="eyebrow">FAQ</span>
            <h2>Frequently asked questions</h2>
          </div>
          <Faq />
        </section>

        {/* ------------------------------------------------------------- cta */}
        <section className="section">
          <div className="cta-panel" data-reveal="">
            <img className="brand-mark cta-mark" src="/sotto-mark.png" alt="" width={36} height={36} />
            <h2>Stop freezing up mid-question</h2>
            <p className="small">
              {FREE_TRIALS} free calls, {FREE_SESSION_MINUTES} minutes each. No card.
            </p>
            <Link
              href={user ? "/dashboard" : "/signup"}
              className="btn btn-primary btn-lg"
            >
              {user ? "Open dashboard" : "Try it free"}
            </Link>
          </div>
        </section>
      </main>

      <SiteFooter />
    </>
  );
}
