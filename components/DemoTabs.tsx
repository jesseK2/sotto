"use client";

import { useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { MOCK_TURNS } from "@/lib/mock";

type TabId = "transcript" | "answer" | "mock" | "notes";

const TABS: { id: TabId; label: string }[] = [
  { id: "transcript", label: "Live transcript" },
  { id: "answer", label: "Auto answer" },
  { id: "mock", label: "Mock interview" },
  { id: "notes", label: "After the call" },
];

/**
 * Interactive tour of a call, cal.com style: pick a moment and the mock
 * screen changes with it. Every line here describes something the app does.
 */
export default function DemoTabs() {
  const [active, setActive] = useState<TabId>("transcript");
  const buttons = useRef<Partial<Record<TabId, HTMLButtonElement | null>>>({});

  function step(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const at = TABS.findIndex((t) => t.id === active);
    const dir = e.key === "ArrowRight" ? 1 : TABS.length - 1;
    const next = TABS[(at + dir) % TABS.length];
    setActive(next.id);
    buttons.current[next.id]?.focus();
  }

  return (
    <div className="demo">
      <div
        className="demo-tabs"
        role="tablist"
        aria-label="Moments in a Sotto call"
        onKeyDown={step}
      >
        {TABS.map((t) => (
          <button
            key={t.id}
            ref={(el) => {
              buttons.current[t.id] = el;
            }}
            id={`demo-tab-${t.id}`}
            type="button"
            role="tab"
            aria-selected={active === t.id}
            aria-controls="demo-panel"
            tabIndex={active === t.id ? 0 : -1}
            className={active === t.id ? "chip on" : "chip"}
            onClick={() => setActive(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div
        className="demo-panel card"
        id="demo-panel"
        role="tabpanel"
        aria-labelledby={`demo-tab-${active}`}
      >
        {active === "transcript" ? (
          <div className="demo-grid">
            <div className="demo-copy">
              <h3>Heard as it is said</h3>
              <p className="small">
                Share the call tab with its audio and your microphone joins in.
                Deepgram streams the speech word by word, or transcribes each
                phrase the moment you pause. Text sits about a second behind
                the speaker.
              </p>
              <div className="mini-row">
                <span className="pill pill-live">Deepgram stream</span>
                <span className="pill">rolling fallback</span>
                <span className="pill">any browser</span>
              </div>
            </div>
            <div className="mock">
              <div className="mock-head">
                <strong>Product interview</strong>
                <span className="pill pill-live">listening</span>
              </div>
              <div className="mock-line">
                <time>12:03:41</time>
                Tell me about a time you disagreed with your manager.
              </div>
              <div className="mock-line">
                <time>12:03:52</time>
                Sure — we were rewriting how pricing worked
                <span className="caret" aria-hidden="true" />
              </div>
            </div>
          </div>
        ) : null}

        {active === "answer" ? (
          <div className="demo-grid">
            <div className="demo-copy">
              <h3>The answer arrives while they talk</h3>
              <p className="small">
                With auto answer on, a draft starts the moment a question is
                detected. Gemini streams the answer word by word, so you can
                start speaking before it finishes. Or press Answer last, or
                type the question yourself.
              </p>
              <div className="mini-row">
                <span className="pill">auto answer</span>
                <span className="pill">ask anything</span>
                <span className="pill">one tap to copy</span>
              </div>
            </div>
            <div className="mock">
              <div className="mock-head">
                <strong>Suggested answer</strong>
                <span className="pill pill-live">streaming</span>
              </div>
              <div className="mock-answer" style={{ marginTop: 12 }}>
                <p>
                  “Last quarter we rewrote the pricing page and my manager
                  wanted to ship without testing. I asked for two days of
                  interviews with five customers first. Two of them
                  couldn&apos;t find the annual toggle, so we fixed it before
                  launch — signups went up 18% in the first month.”
                  <span className="caret" aria-hidden="true" />
                </p>
              </div>
            </div>
          </div>
        ) : null}

        {active === "mock" ? (
          <div className="demo-grid">
            <div className="demo-copy">
              <h3>Practice before the real thing</h3>
              <p className="small">
                On Professional and Premium, an AI interviewer asks the
                questions. Choose spoken questions you answer out loud, or
                read each one and type your answer in the box. Up to{" "}
                {MOCK_TURNS} turns, then notes on what to tighten before the
                real interview.
              </p>
              <div className="mini-row">
                <span className="pill">spoken or typed</span>
                <span className="pill">up to {MOCK_TURNS} turns</span>
                <span className="pill">Professional and Premium</span>
              </div>
            </div>
            <div className="mock">
              <div className="mock-head">
                <strong>Mock interview</strong>
                <span className="pill pill-live">practice</span>
              </div>
              <div className="mock-line">
                <time>Interviewer · spoken</time>
                Walk me through the pricing project on your résumé.
              </div>
              <div className="mock-answer">
                <span className="pill">your answer · typed</span>
                <p>
                  We had three plans and nobody could tell them apart, so I
                  ran five user interviews and
                  <span className="caret" aria-hidden="true" />
                </p>
              </div>
            </div>
          </div>
        ) : null}

        {active === "notes" ? (
          <div className="demo-grid">
            <div className="demo-copy">
              <h3>After the call</h3>
              <p className="small">
                Every session keeps its transcript and answers in your
                history. Notes are written after the call too, so you can
                review what worked and what to tighten before the next round.
                Open any session later, or delete it from your dashboard.
              </p>
              <div className="mini-row">
                <span className="pill">transcript saved</span>
                <span className="pill">notes saved</span>
                <span className="pill">delete anytime</span>
              </div>
            </div>
            <div className="mock">
              <div className="mock-head">
                <strong>Session notes</strong>
                <span className="pill">example</span>
              </div>
              <div className="demo-notes">
                <div className="demo-note">
                  <strong>What worked</strong>
                  <p>You named the outcome first, then told the story.</p>
                </div>
                <div className="demo-note">
                  <strong>Tighten this</strong>
                  <p>
                    The second answer stayed vague on numbers. Bring one clear
                    figure next time.
                  </p>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
