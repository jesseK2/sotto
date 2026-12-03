/**
 * Answer generation. Uses whichever provider key is configured; with no key it
 * returns a clearly-labelled demo answer so the whole app still runs.
 */

export type AnswerProvider = "openai" | "anthropic" | "google" | "demo";

/**
 * Gemini is the default answer engine. Set GOOGLE_API_KEY and it wins; the
 * other keys are only used when no Google key is present.
 */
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
          max_tokens: 500,
          messages: [
            { role: "system", content: SYSTEM },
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
          max_tokens: 600,
          system: SYSTEM,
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
      const model = input.model?.trim() || process.env.GOOGLE_MODEL || "gemini-3-flash-preview";
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GOOGLE_API_KEY}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM }] },
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.4, maxOutputTokens: 700 },
          }),
        },
      );
      if (!res.ok) throw new Error(`google ${res.status}: ${await res.text()}`);
      const json: any = await res.json();
      const answer = json?.candidates?.[0]?.content?.parts
        ?.map((p: any) => p.text)
        .join("")
        ?.trim();
      if (!answer) throw new Error("google returned no text");
      return { answer, provider, model };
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

export function modelFor(provider: AnswerProvider): string {
  switch (provider) {
    case "google":
      return process.env.GOOGLE_MODEL || "gemini-3-flash-preview";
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

  try {
    if (provider === "google") {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse&key=${process.env.GOOGLE_API_KEY}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: SYSTEM }] },
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.3, maxOutputTokens: 700 },
          }),
        },
      );
      if (!res.ok) throw new Error(`google ${res.status}: ${await res.text()}`);
      for await (const event of ssePayloads(res)) {
        const text: string = (event?.candidates?.[0]?.content?.parts ?? [])
          .map((p: any) => p?.text ?? "")
          .join("");
        if (text) yield text;
      }
      return;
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
          max_tokens: 400,
          stream: true,
          messages: [
            { role: "system", content: SYSTEM },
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
          max_tokens: 500,
          system: SYSTEM,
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
