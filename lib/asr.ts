/**
 * Which language the transcriber listens in.
 *
 * The language picker is shared with answers, but speech-to-text needs three
 * different things: a code Deepgram accepts, a model that supports that code
 * (nova-2 covers fewer languages than nova-3), and a BCP-47 locale for the
 * browser's own speech engine. One spoken language, mapped onto all three, so
 * a Spanish call is actually heard in Spanish instead of transcribed as noise.
 */

/** Display name → Deepgram code. Keys are the values from lib/models.ts. */
const DEEPGRAM_CODES: Record<string, string> = {
  english: "en",
  spanish: "es",
  french: "fr",
  german: "de",
  portuguese: "pt",
  hindi: "hi",
  chinese: "zh",
  arabic: "ar",
  japanese: "ja",
};

/** Locales the browser's built-in speech engine understands. */
const BROWSER_LOCALES: Record<string, string> = {
  english: "en-US",
  spanish: "es-ES",
  french: "fr-FR",
  german: "de-DE",
  portuguese: "pt-BR",
  hindi: "hi-IN",
  chinese: "zh-CN",
  arabic: "ar-SA",
  japanese: "ja-JP",
};

/**
 * Languages nova-2 transcribes. Anything outside this set needs nova-3, which
 * covers Arabic (and the rest of the 55-language multilingual model) as well.
 */
const NOVA2_LANGUAGES = new Set([
  "bg", "ca", "cs", "da", "de", "el", "en", "et", "fi", "fr", "hi", "hu",
  "id", "it", "ja", "ko", "lv", "lt", "ms", "nl", "no", "pl", "pt", "ro",
  "ru", "sk", "es", "sv", "th", "tr", "uk", "vi", "zh",
]);

const CODE_SHAPE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

function base(code: string): string {
  return code.split("-")[0].toLowerCase();
}

/**
 * A code Deepgram will accept. Unknown values fall back to `fallback` (usually
 * DEEPGRAM_LANGUAGE, then "en") rather than being sent and rejected, which
 * would leave the call with no transcript at all.
 */
export function asrLanguageFor(
  language: string | null | undefined,
  fallback = "en",
): string {
  const raw = (language || "").trim();
  const mapped = DEEPGRAM_CODES[raw.toLowerCase()];
  if (mapped) return mapped;
  if (CODE_SHAPE.test(raw)) return raw;
  const spare = (fallback || "").trim();
  return CODE_SHAPE.test(spare) ? spare : "en";
}

/**
 * The configured model. nova-2 is upgraded to nova-3, which is Deepgram's
 * most accurate streaming model and covers every language nova-2 does plus
 * more (Arabic, and the multilingual model).
 */
export function asrModelFor(
  language: string | null | undefined,
  configured = "nova-3",
): string {
  const model = (configured || "").trim() || "nova-3";
  if (/^nova-2/.test(model)) return "nova-3";
  return model;
}

/** BCP-47 locale for SpeechRecognition.lang. */
export function browserLocaleFor(language: string | null | undefined): string {
  const raw = (language || "").trim();
  return BROWSER_LOCALES[raw.toLowerCase()] || "en-US";
}
