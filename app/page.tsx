import Link from "next/link";
import { cookies } from "next/headers";
import { userForToken } from "@/lib/db";
import { SESSION_COOKIE } from "@/lib/auth";
import { FREE_CALLS, PLANS } from "@/lib/plans";
import ThemeToggle from "@/components/ThemeToggle";

export default async function Home() {
  const jar = await cookies();
  const user = userForToken(jar.get(SESSION_COOKIE)?.value);

  return (
    <main className="wrap">
      <nav className="nav">
        <Link href="/" className="brand">
          <span className="dot" /> Sotto
        </Link>
        <div className="nav-links">
          <ThemeToggle />
          <Link href="/pricing">Pricing</Link>
          {user ? (
            <Link href="/dashboard" className="btn btn-primary">
              Dashboard
            </Link>
          ) : (
            <>
              <Link href="/login">Sign in</Link>
              <Link href="/signup" className="btn btn-primary">
                Start free
              </Link>
            </>
          )}
        </div>
      </nav>

      <section className="hero">
        <span className="pill pill-live">
          {PLANS.free.sessionMinutes} min per call · {FREE_CALLS} calls free
        </span>{" "}
        <span className="pill">
          {PLANS.pro.sessionMinutes} minutes per interview · from ${
            PLANS.pro.priceUsd
          }
        </span>
        <h1 style={{ marginTop: 18 }}>
          Live answers while the call is still happening.
        </h1>
        <p>
          Sotto listens to your meeting through the browser, transcribes
          the other person in real time and drafts the answer you should give
          next — grounded in your résumé, notes and the job description. It
          never joins the call as a bot.
        </p>
        <div className="row" style={{ marginTop: 8 }}>
          <Link href={user ? "/dashboard" : "/signup"} className="btn btn-primary">
            {user ? "Open dashboard" : `Start free — ${FREE_CALLS} calls`}
          </Link>
          <Link href="/pricing" className="btn">
            See plans
          </Link>
        </div>
      </section>

      <section className="grid cols-3" style={{ paddingBottom: 40 }}>
        <div className="card feature">
          <h3>1. Share the call tab</h3>
          <p>
            Pick the meeting tab and tick <em>share tab audio</em>. Your mic
            joins in too, so both sides of the conversation are heard.
          </p>
        </div>
        <div className="card feature">
          <h3>2. Read the transcript</h3>
          <p>
            Speech streams through Deepgram and lands on screen in well under a
            second, with the question detected as it is asked.
          </p>
        </div>
        <div className="card feature">
          <h3>3. Say the answer</h3>
          <p>
            A ready-to-speak answer appears, drawn from your own material. Code
            questions get code, design questions get a flow.
          </p>
        </div>
      </section>

      <section className="grid cols-2" style={{ paddingBottom: 70 }}>
        <div className="card">
          <h2>Minutes, not mystery credits</h2>
          <p className="small" style={{ marginBottom: 18 }}>
            Free accounts get 20 calls of up to {PLANS.free.sessionMinutes}{" "}
            minutes each. Paid plans refill monthly and the meter runs
            server-side, so the limit is real rather than a JavaScript timer.
          </p>
          <p className="small" style={{ margin: 0 }}>
            Pro: {PLANS.pro.minutes} min · ${PLANS.pro.priceUsd}/mo · up to{" "}
            {PLANS.pro.sessionMinutes} minutes per interview. Max:{" "}
            {PLANS.max.minutes} min · ${PLANS.max.priceUsd}/mo.
          </p>
        </div>
        <div className="card">
          <h2>Use it where AI is allowed</h2>
          <p className="small" style={{ margin: 0 }}>
            Interview practice, mock calls, sales and client meetings, language
            practice. Many employers forbid live AI help in real interviews —
            check the rules you agreed to, and don&apos;t record people without
            their consent.
          </p>
        </div>
      </section>

    </main>
  );
}
