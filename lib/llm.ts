/**
 * Answer generation. Uses whichever provider key is configured; with no key it
 * returns a clearly-labelled demo answer so the whole app still runs.
 */

export type AnswerProvider = "openai" | "anthropic" | "google" | "demo";

/**
 * Gemini is the default answer engine. Set GOOGLE_API_KEY and it wins; the
 * other keys are only used when no Google key is present.
 */
/**
 * Gemini models are retired and rate-limited often enough that one hard-coded
 * name is a liability. The first entry is the requested/default model; the
 * rest are tried in order when the API answers 404 (gone), 429 (quota) or 503
 * (busy). Keep these cheap and fast: answers are on a live call's critical
 * path.
 */
const GOOGLE_FALLBACKS = ["gemini-3.5-flash-lite", "gemini-flash-lite-latest"];

function googleModels(primary?: string): string[] {
  const wanted = [
    (primary || "").trim(),
    (process.env.GOOGLE_MODEL || "").trim(),
    ...GOOGLE_FALLBACKS,
  ].filter(Boolean);
  return [...new Set(wanted)];
}

function retryable(status: number): boolean {
  return status === 404 || status === 429 || status === 500 || status === 503;
}

export function answerProvider(): AnswerProvider {
  if (process.env.GOOGLE_API_KEY) return "google";
  if (process.env.OPENAI_API_KEY) return "openai";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  return "demo";
}

export type AnswerInput = {
  question: string;
  transcript: string;
  context: string;
  instructions: string;
  mode: string;
  model?: string;
  language?: string;
  /** Cap output tokens; lower for auto-answers to reduce latency. */
  maxTokens?: number;
  /** Live speed matters more than depth: skip model thinking steps. */
  fast?: boolean;
  /** Replaces the live-assistant system prompt (mock interview, notes). */
  system?: string;
};

const SYSTEM = `You are a live call assistant. The user is on a live call and just heard the text below.
Reply with the answer the user should say next, in the first person, ready to read out loud.

Rules:
- Lead with the answer in the first sentence. No preamble, no "Great question".
- Keep it under 130 words unless the question asks for code or a step-by-step design.
- Ground it in the user's context (resume, job description, notes) when given.
- For coding questions give a short correct solution plus one sentence on why it works.
- For system design questions give a numbered flow of components and their responsibilities.
- If the question is unclear, state the most likely interpretation and answer that.`;

function promptFor(input: AnswerInput): string {
  const parts = [
    input.context
      ? `USER CONTEXT (resume / job description / notes):\n${input.context.slice(0, 6000)}`
      : "",
    input.instructions ? `STANDING INSTRUCTIONS:\n${input.instructions}` : "",
    input.language ? `REPLY LANGUAGE: ${input.language}` : "",
    input.transcript
      ? `RECENT CONVERSATION:\n${input.transcript.slice(-4000)}`
      : "",
    `THE QUESTION OR STATEMENT TO ANSWER:\n${input.question}`,
  ];
  return parts.filter(Boolean).join("\n\n");
}

export async function generateAnswer(
  input: AnswerInput,
): Promise<{ answer: string; provider: AnswerProvider; model: string }> {
  const provider = answerProvider();
  const prompt = promptFor(input);
  const system = input.system || SYSTEM;

  try {
    if (provider === "openai") {
      const model = input.model?.trim() || process.env.OPENAI_MODEL || "gpt-4.1-mini";
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.4,
          max_tokens: input.maxTokens ?? 500,
          messages: [
            { role: "system", content: system },
            { role: "user", content: prompt },
          ],
        }),
      });
      if (!res.ok) throw new Error(`openai ${res.status}: ${await res.text()}`);
      const json: any = await res.json();
      const answer = json?.choices?.[0]?.message?.content?.trim();
      if (!answer) throw new Error("openai returned no text");
      return { answer, provider, model };
    }

    if (provider === "anthropic") {
      const model = input.model?.trim() || process.env.ANTHROPIC_MODEL || "claude-sonnet-4-5";
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": process.env.ANTHROPIC_API_KEY as string,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: input.maxTokens ?? 600,
          system: system,
          messages: [{ role: "user", content: prompt }],
        }),
      });
      if (!res.ok)
        throw new Error(`anthropic ${res.status}: ${await res.text()}`);
      const json: any = await res.json();
      const answer = json?.content?.[0]?.text?.trim();
      if (!answer) throw new Error("anthropic returned no text");
      return { answer, provider, model };
    }

    if (provider === "google") {
      let lastError = "google: no model answered";
      for (const model of googleModels(input.model)) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
        const headers = {
          "content-type": "application/json",
          "x-goog-api-key": process.env.GOOGLE_API_KEY as string,
        };
        const body = (thinkingOff: boolean) =>
          JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.4,
              maxOutputTokens: input.maxTokens ?? 700,
              // Fast answers (auto) keep thinking short: a live call needs
              // the first word now, not after a long reasoning pass.
              ...(thinkingOff && input.fast
                ? { thinkingConfig: { thinkingLevel: "minimal" } }
                : {}),
            },
          });
        let res = await fetch(url, { method: "POST", headers, body: body(true) });
        if (!res.ok && res.status === 400 && input.fast) {
          // This model may not accept a zero thinking budget; try without.
          res = await fetch(url, { method: "POST", headers, body: body(false) });
        }
        if (!res.ok) {
          lastError = `google ${model} ${res.status}: ${(await res.text()).slice(0, 200)}`;
          if (retryable(res.status)) continue;
          throw new Error(lastError);
        }
        const json: any = await res.json();
        const answer = json?.candidates?.[0]?.content?.parts
          ?.map((p: any) => p.text)
          .join("")
          ?.trim();
        if (!answer) {
          lastError = `google ${model} returned no text`;
          continue;
        }
        return { answer, provider, model };
      }
      throw new Error(lastError);
    }
  } catch (err) {
    console.error("[llm]", err);
    return {
      answer: `${
        "I could not reach the answer model just now. Here is the question I heard:\n\n" +
        input.question +
        "\n\nCheck the server logs — the provider key is probably missing or invalid."
      }`,
      provider,
      model: "error",
    };
  }

  return { answer: demoAnswer(input), provider: "demo", model: "demo" };
}

function demoAnswer(input: AnswerInput): string {
  const q = input.question.trim().replace(/\s+/g, " ");
  const topic = q.length > 140 ? `${q.slice(0, 140)}…` : q;
  return [
    "Demo answer — no AI key configured yet, so this is a template, not a real reply.",
    "",
    `On "${topic}" I'd answer in three beats:`,
    "1. Direct answer in one sentence, so there is no pause.",
    "2. One concrete example from my own work, with a number in it.",
    "3. The trade-off I considered, then hand the floor back with a question.",
    "",
    input.context
      ? `I'd ground those beats in the ${
          input.context.trim().split(/\s+/).length
        } words of context saved with this session (${input.context
          .trim()
          .slice(0, 120)}…).`
      : "Add your resume or the job description when starting a session and the real model will ground the answer in it.",
  ].join("\n");
}

/* ------------------------------------------------ mock interview turns */

/**
 * Practice mode: the model is the interviewer, so the rules are the mirror
 * image of live answers — one question, never an answer.
 */
const MOCK_SYSTEM = `You are an experienced interviewer running a realistic job interview.

Rules:
- Say one thing per turn: at most a short reaction plus exactly one question, under 40 words.
- Never answer for the candidate, never score them, never explain what you are doing.
- No preamble, no numbering, no markdown, no lists.
- Probe the last answer when it has an interesting detail; otherwise move to a new area
  (background, a technical or role-specific challenge, collaboration, a failure, their questions).
- Stay in the interviewer's voice until the end of the interview.`;

const DEMO_QUESTIONS = [
  "Thanks for making the time. To start: walk me through what you do today, and what you are looking for next.",
  "Tell me about the project you are proudest of. What was your part in it?",
  "What is the hardest technical problem you have solved recently, and how did you approach it?",
  "Tell me about a time you disagreed with a teammate. How did it end?",
  "Describe a time something you shipped broke in production. What did you do first?",
  "How do you decide what to work on when everything feels urgent?",
  "What would you want to change about the way your last team worked?",
  "That's everything from me. What questions do you have for us?",
];

export type MockTurnInput = {
  context: string;
  transcript: string;
  language?: string;
  turn: number;
  maxTurns: number;
};

function mockPrompt(input: MockTurnInput): string {
  const parts = [
    input.context
      ? `CANDIDATE CONTEXT (resume / job description / notes):\n${input.context.slice(0, 4000)}`
      : "",
    input.language ? `ASK IN: ${input.language}` : "",
    `THIS IS TURN ${input.turn + 1} OF ABOUT ${input.maxTurns}.`,
    input.transcript
      ? `CONVERSATION SO FAR:\n${input.transcript.slice(-4000)}`
      : "THE CANDIDATE HAS NOT SAID ANYTHING YET.",
    input.turn === 0
      ? "Write your opening: one short friendly line, then your first question."
      : "Write only your next line: a brief reaction, then one question.",
  ];
  return parts.filter(Boolean).join("\n\n");
}

export async function interviewerTurn(input: MockTurnInput): Promise<{
  text: string;
  provider: AnswerProvider;
  model: string;
}> {
  const demo = DEMO_QUESTIONS[Math.min(input.turn, DEMO_QUESTIONS.length - 1)];
  const result = await generateAnswer({
    question: mockPrompt(input),
    transcript: "",
    context: input.context,
    instructions: "",
    mode: "mock",
    language: input.language,
    maxTokens: 220,
    system: MOCK_SYSTEM,
  });
  if (result.model === "error") throw new Error("interviewer unavailable");
  if (result.provider === "demo") {
    return { text: demo, provider: result.provider, model: result.model };
  }
  return { text: result.answer.trim(), provider: result.provider, model: result.model };
}

/* --------------------------------------------------------- call notes */

const NOTES_SYSTEM = `You write the notes a busy professional wants the moment a call ends.

Use these markdown headings, in this order, and nothing else:
## Key points
## What went well
## Gaps and risks
## Next steps

Rules:
- 2 to 4 short bullets under each heading.
- Only what the transcript supports: quote or name the concrete detail.
- No summary paragraph, no preamble, no closing sentence.
- On a mock practice call, "gaps and risks" means what the candidate should tighten up, and be specific and kind.
- If the call was not an interview, read "gaps and risks" as open questions and blockers.`;

export type NotesInput = {
  title: string;
  context: string;
  transcript: string;
  mode: string;
};

function notesPrompt(input: NotesInput): string {
  return [
    `CALL: ${input.title}`,
    input.mode === "mock" ? "KIND: mock practice interview" : `KIND: ${input.mode} call`,
    input.context ? `USER CONTEXT:\n${input.context.slice(0, 3000)}` : "",
    `TRANSCRIPT:\n${input.transcript.slice(-8000)}`,
    "Write the notes now.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

export async function callNotes(input: NotesInput): Promise<{
  text: string;
  provider: AnswerProvider;
  model: string;
}> {
  const result = await generateAnswer({
    question: notesPrompt(input),
    transcript: "",
    context: "",
    instructions: "",
    mode: input.mode,
    maxTokens: 900,
    system: NOTES_SYSTEM,
  });
  if (result.model === "error") throw new Error("notes unavailable");
  if (result.provider === "demo") {
    return { text: demoNotes(input), provider: result.provider, model: result.model };
  }
  return { text: result.answer.trim(), provider: result.provider, model: result.model };
}

/** No key configured: still show the shape of the notes, clearly labelled. */
function demoNotes(input: NotesInput): string {
  const lines = input.transcript
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const asked = lines.filter((l) => /\?/.test(l)).slice(-3);
  return [
    "## Key points",
    "- Demo notes: no AI key is configured, so this is a template.",
    `- ${lines.length} lines were saved with this call.`,
    ...asked.map((q) => `- Asked: ${q.slice(0, 120)}`),
    "",
    "## What went well",
    "- Every question and answer is already saved on this page.",
    "",
    "## Gaps and risks",
    "- Set GOOGLE_API_KEY (or an OpenAI / Anthropic key) to get real notes.",
    "",
    "## Next steps",
    "- Re-read the suggested answers below and copy the ones you want to keep.",
  ].join("\n");
}

export function modelFor(provider: AnswerProvider): string {
  switch (provider) {
    case "google":
      return process.env.GOOGLE_MODEL || "gemini-3.5-flash-lite";
    case "openai":
      return process.env.OPENAI_MODEL || "gpt-4.1-mini";
    case "anthropic":
      return process.env.ANTHROPIC_MODEL || "claude-sonnet-4-5";
    default:
      return "demo";
  }
}

/** Yields the `data:` payloads of a server-sent-events response. */
async function* ssePayloads(res: Response): AsyncGenerator<any> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      const payload = trimmed.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        yield JSON.parse(payload);
      } catch {
        /* partial frame, ignore */
      }
    }
  }
}

/**
 * Same answers as generateAnswer, but as text deltas so the UI can start
 * showing words after the first few hundred milliseconds instead of waiting
 * for the whole reply.
 */
export async function* streamAnswer(
  input: AnswerInput,
): AsyncGenerator<string> {
  const provider = answerProvider();
  const model = input.model?.trim() || modelFor(provider);
  const prompt = promptFor(input);
  const system = input.system || SYSTEM;

  try {
    if (provider === "google") {
      let lastError = "google: no model answered";
      for (const candidate of googleModels(input.model)) {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${candidate}:streamGenerateContent?alt=sse`;
        const headers = {
          "content-type": "application/json",
          "x-goog-api-key": process.env.GOOGLE_API_KEY as string,
        };
        const body = (thinkingOff: boolean) =>
          JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.3,
              maxOutputTokens: input.maxTokens ?? 700,
              ...(thinkingOff && input.fast
                ? { thinkingConfig: { thinkingLevel: "minimal" } }
                : {}),
            },
          });
        let res = await fetch(url, { method: "POST", headers, body: body(true) });
        if (!res.ok && res.status === 400 && input.fast) {
          res = await fetch(url, { method: "POST", headers, body: body(false) });
        }
        if (!res.ok) {
          lastError = `google ${candidate} ${res.status}: ${(await res.text()).slice(0, 200)}`;
          if (retryable(res.status)) continue;
          throw new Error(lastError);
        }
        for await (const event of ssePayloads(res)) {
          const text: string = (event?.candidates?.[0]?.content?.parts ?? [])
            .map((p: any) => p?.text ?? "")
            .join("");
          if (text) yield text;
        }
        return;
      }
      throw new Error(lastError);
    }

    if (provider === "openai") {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.3,
          max_tokens: input.maxTokens ?? 400,
          stream: true,
          messages: [
            { role: "system", content: system },
            { role: "user", content: prompt },
          ],
        }),
      });
      if (!res.ok) throw new Error(`openai ${res.status}: ${await res.text()}`);
      for await (const event of ssePayloads(res)) {
        const text: string = event?.choices?.[0]?.delta?.content ?? "";
        if (text) yield text;
      }
      return;
    }

    if (provider === "anthropic") {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": process.env.ANTHROPIC_API_KEY as string,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model,
          max_tokens: input.maxTokens ?? 500,
          system: system,
          stream: true,
          messages: [{ role: "user", content: prompt }],
        }),
      });
      if (!res.ok)
        throw new Error(`anthropic ${res.status}: ${await res.text()}`);
      for await (const event of ssePayloads(res)) {
        const text: string = event?.delta?.text ?? "";
        if (event?.type === "content_block_delta" && text) yield text;
      }
      return;
    }
  } catch (err) {
    console.error("[llm stream]", err);
    yield "\n\nThe answer model did not respond — check the provider key.";
    return;
  }

  yield demoAnswer(input);
}
