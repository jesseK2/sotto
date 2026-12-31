import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { userForToken } from "@/lib/db";
import { SESSION_COOKIE } from "@/lib/auth";
import SiteNav from "@/components/SiteNav";
import SiteFooter from "@/components/SiteFooter";

export const metadata: Metadata = {
  title: "Privacy policy — Sotto",
  description:
    "How Sotto handles your account, audio, transcripts, documents and payments. Audio is not stored.",
};

/** Change this in Sites → Secrets with PRIVACY_EMAIL when a support inbox exists. */
const CONTACT_EMAIL = process.env.PRIVACY_EMAIL || "pozoude@gmail.com";

export default async function PrivacyPage() {
  const jar = await cookies();
  const user = await userForToken(jar.get(SESSION_COOKIE)?.value);

  return (
    <>
      <SiteNav signedIn={!!user} />
      <main className="wrap">
        <article className="legal">
          <span className="eyebrow">Legal</span>
          <h1>Privacy policy</h1>
          <p className="updated">Last updated: 31 December 2026</p>

          <p>
            Sotto is a live call assistant. It listens to a call in your
            browser, writes down what is said, and suggests answers. This
            policy explains what information Sotto handles, why, who receives
            it, and how you can delete it. It applies to this website and app.
          </p>

          <h2>The short version</h2>
          <ul>
            <li>
              <strong>No audio is stored.</strong> Your browser sends audio to a
              speech-to-text service so it can become text. Sotto does not keep
              the audio.
            </li>
            <li>
              <strong>We keep the words.</strong> Transcripts, suggested
              answers, notes, your résumé or document text, and your account
              email are stored in our database so you can review them later.
            </li>
            <li>
              <strong>We do not sell your data or use it for ads.</strong> We
              share it only with the services that make Sotto work, listed
              below.
            </li>
            <li>
              <strong>You can delete your data yourself.</strong> Delete one
              session, one document, or your whole account from the dashboard.
              No request is needed.
            </li>
          </ul>

          <h2>Who we are and how to contact us</h2>
          <p>
            Sotto is the controller of the personal data described here. For
            any privacy question or request, email{" "}
            <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. Write from
            the email address on your account when you can, so we can find the
            account.
          </p>

          <h2>What we collect and why</h2>

          <h3>1. Account data</h3>
          <p>
            To create and run your account we store your email address, a
            one-way hash of your password (never the password itself), the date
            you signed up, your plan, and how many free minutes or calls you
            have used. For paid plans we also store the period end date, a
            cancel flag, and references from the payment provider (a customer
            code and a subscription code or id). If a top-up pack was bought
            before, we store the extra minutes left.
          </p>

          <h3>2. Call sessions</h3>
          <p>
            When you start a session, we store the title, the mode and language
            you choose, the minutes used, timestamps, and the following content
            you provide or that is written during the call:
          </p>
          <ul>
            <li>
              your résumé, job description and any notes or standing
              instructions you paste into the session;
            </li>
            <li>
              the transcript: the words spoken, with the time and, when known,
              who spoke (you or the other person). The last 500 lines are kept;
            </li>
            <li>
              suggested answers that were generated and saved, with the question
              that prompted them and the AI model used;
            </li>
            <li>the post-call notes written for the session.</li>
          </ul>

          <h3>3. Your document library</h3>
          <p>
            When you upload a PDF, DOCX, text or Markdown file, our server reads
            it to pull out the text. <strong>The original file is not kept.</strong>{" "}
            We store only the file name, its kind (résumé or document), the
            date, and the extracted text, up to 20,000 characters. Uploaded
            files must not be larger than 10 MB.
          </p>

          <h3>4. Audio — not stored</h3>
          <p>
            Sotto captures audio in your browser from a tab you share and/or
            your microphone, only after you give permission. The audio goes to
            the speech-to-text service to be turned into text, and is not
            recorded or saved by Sotto. Two routes are used:
          </p>
          <ul>
            <li>
              the browser streams audio directly to Deepgram with a short-lived
              token that lasts 60 seconds; or
            </li>
            <li>
              the browser sends short audio chunks to our server, which passes
              each chunk to Deepgram and returns only the text (the audio is
              held in memory for that one request and not stored).
            </li>
          </ul>
          <p>
            If Deepgram is not configured and you use a browser with a built-in
            speech engine (such as Chrome or Edge), the audio is processed by
            that browser maker&apos;s speech service under its own terms. You can
            stop capture at any time with the stop button or by closing the
            session. Audio is not used to generate answers; only the text is.
          </p>

          <h3>5. AI answers and notes</h3>
          <p>
            To answer a question, Sotto sends text to the AI answer service
            this site uses. The text includes your question or the detected
            statement, a short slice of recent transcript (up to about 4,000
            characters), part or all of the session context you added (up to
            6,000 characters), your standing instructions, and the reply
            language. To write post-call notes, it sends the session title,
            mode, up to 3,000 characters of context and up to 8,000 characters of
            transcript. Mock practice interviews send up to 4,000 characters of
            context and up to 4,000 characters of the conversation.
          </p>

          <h3>6. Usage and technical data</h3>
          <p>
            We keep answer timing data: time to the first word, total time,
            which model and provider answered, whether the answer was automatic
            or manual, and the length of the question in characters (not the
            question text). Our hosting provider keeps standard server logs,
            such as IP address, browser and error details, for security and
            running the service. We also set one cookie, <code>cc_session</code>{" "}
            (valid for 30 days, HttpOnly, SameSite=Lax, Secure on HTTPS), to keep
            you signed in. Your light or dark theme choice is kept in your
            browser&apos;s local storage. Your country is read from the request
            header once per visit to show either Naira or US dollars; it is not
            saved to your account. We do not use advertising or analytics
            trackers.
          </p>

          <h3>7. Emails</h3>
          <p>
            We send a few service emails to your account address: a welcome
            email when you sign up, a security alert when your account is
            signed in to, and a security alert when your password is changed.
            These emails are sent through <strong>Resend</strong>, which receives
            your email address and the content of the message. A sign-in or
            password-change alert includes the time (UTC), a short browser and
            device name taken from the request, the IP address, and, when the
            network provides it, the approximate city and country. We do not
            send marketing or advertising email.
          </p>

          <h3>8. Payments</h3>
          <p>
            The free plan needs no card. Paid plans are billed by region:
          </p>
          <ul>
            <li>
              <strong>Nigeria (Naira):</strong> payments go through{" "}
              <strong>Paystack</strong>. Paystack collects your email and card
              details on its own checkout page. Sotto receives and stores only
              a customer code, the subscription code, an email token used to
              stop renewal, and the plan status. Full card numbers never reach
              Sotto.
            </li>
            <li>
              <strong>Outside Nigeria (US dollars):</strong> payments go through{" "}
              <strong>Polar</strong>, which acts as the merchant of record for
              those sales. Polar handles the card payment and its own tax
              duties. Sotto receives and stores a customer reference and a
              subscription id, and the plan status.
            </li>
          </ul>
          <p>
            Paystack and Polar handle payment data under their own privacy
            policies. They may keep transaction records for as long as tax and
            accounting law requires.
          </p>

          <h2>Who receives your data</h2>
          <p>Sotto shares data only with these service providers:</p>
          <ul>
            <li>
              <strong>Deepgram</strong> — speech-to-text. Receives audio, the
              chosen language and the model name. (United States)
            </li>
            <li>
              <strong>Google (Gemini)</strong> — the default AI answer and notes
              service. Receives the text described in section 5. (United
              States)
            </li>
            <li>
              <strong>OpenAI or Anthropic</strong> — only if the site owner has
              configured one of them instead of Google. They would receive the
              same answer and notes text.
            </li>
            <li>
              <strong>Paystack</strong> — Naira payments. (Nigeria)
            </li>
            <li>
              <strong>Polar</strong> — US-dollar payments, as merchant of
              record. (United States)
            </li>
            <li>
              <strong>Resend</strong> — delivers account and security emails.
              Receives your email address and the message content. (United
              States)
            </li>
            <li>
              <strong>Freebuff Sites / Cloudflare</strong> — runs the app and
              stores the database. Receives all data stored by Sotto.
            </li>
          </ul>
          <p>
            We may also disclose data if the law requires it, or to protect
            rights and safety. We do not sell or rent personal data. Some
            providers are outside Nigeria, so your data may be processed in
            other countries under their safeguards.
          </p>

          <h2>How long we keep data</h2>
          <p>
            Account data, sessions, transcripts, answers, notes, timings and
            documents are kept until you delete them. Deletion from the
            dashboard removes them from the live database at once. Hosting logs
            and backups, if any, expire after a short period under the hosting
            provider&apos;s policy. Payment records stay with Paystack or Polar
            as long as tax and accounting law requires.
          </p>

          <h2>How to delete your data</h2>
          <p>Everything is self-serve in your dashboard:</p>
          <ul>
            <li>
              <strong>One document or résumé:</strong> open Résumés or Docs and
              press <em>Delete</em>. The stored text is removed.
            </li>
            <li>
              <strong>One session:</strong> press <em>Delete</em> on the
              session. Its transcript, answers, notes and timings are removed.
            </li>
            <li>
              <strong>Your whole account:</strong> press{" "}
              <em>Delete account</em>. This removes your account, sign-in
              sessions, all calls, transcripts, answers, notes, timings and
              documents, and signs you out.
            </li>
          </ul>
          <p>
            Before you delete your account, press <em>Cancel renewal</em> on the
            dashboard if you have a paid plan. Deleting the account removes
            your data from Sotto but does not cancel a subscription held at
            the payment provider by itself, so charges could continue. If you
            cannot sign in, email{" "}
            <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> from your
            account address and we will delete the account for you.
          </p>

          <h2>Your rights</h2>
          <p>
            You can ask us for a copy of your data, ask us to correct it, ask
            us to delete it, or object to a use of it. Most of this is already
            in your dashboard. Under the Nigeria Data Protection Act, and other
            laws where they apply, you may also complain to the Nigeria Data
            Protection Commission or your local data protection authority.
            Contact us first at{" "}
            <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a> and we will
            answer as soon as we can.
          </p>

          <h2>Security</h2>
          <p>
            Passwords are stored as one-way PBKDF2-SHA256 hashes with a random
            salt. The sign-in cookie is HttpOnly, and traffic uses HTTPS. Every
            session, document and request is checked against the signed-in
            account, so one user cannot read another user&apos;s data. No
            system is perfectly secure; if you think you found a problem,
            email us.
          </p>

          <h2>Consent, employers and recording rules</h2>
          <p>
            Sotto is a tool for you, and you are responsible for how you use
            it. Use it only where AI help is allowed. Many employers forbid
            live AI help in interviews, tests and assessments, and breaking
            those rules can cost you the job or the offer. Laws in many places
            also require the consent of the other person before a call is
            recorded or transcribed. Sotto does not join the call as a
            participant and does not notify anyone, so get consent first when
            it is needed, and do not use Sotto to deceive or harm anyone.
          </p>

          <h2>Children</h2>
          <p>
            Sotto is not intended for anyone under 18. Do not create an account
            if you are under 18.
          </p>

          <h2>Changes to this policy</h2>
          <p>
            We may update this policy as the product changes. The date at the
            top will change, and important changes will be noted on this page.
            If a change needs your consent, we will ask for it.
          </p>

          <h2>Contact</h2>
          <p>
            Questions about this policy or your data:{" "}
            <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>. See also{" "}
            <Link href="/pricing">pricing</Link> and the{" "}
            <Link href="/#faq">FAQ</Link>.
          </p>
        </article>
      </main>
      <SiteFooter />
    </>
  );
}
