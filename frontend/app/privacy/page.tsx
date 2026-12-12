import type { Metadata } from "next";
import { LegalPage } from "@/components/legal/legal-page";
import { createPageMetadata } from "@/lib/seo";
import { SUPPORT_EMAIL } from "@/lib/contact";

export const metadata: Metadata = createPageMetadata({
    title: "Privacy Policy",
    description:
        "What SRA collects, why, who it is shared with, how long it is kept, and how to get it out or have it deleted.",
    path: "/privacy",
});

/**
 * Drafted against what the code actually does, not from a template. Every claim here is
 * traceable: the sub-processor list matches the outbound calls in the backend, the
 * retention periods match reconciliationService, and the rights section describes endpoints
 * that exist (GET /auth/me/export, DELETE /auth/me).
 *
 * If the implementation changes, this page is part of the change.
 */
export default function PrivacyPage() {
    return (
        <LegalPage
            eyebrow="Legal"
            title="Privacy Policy"
            summary="What we collect, why we have it, who else sees it, how long we keep it, and what you can require us to do about it."
            lastUpdated="12 December 2026"
        >
            <h2>Who we are</h2>
            <p>
                SRA (Smart Requirements Analyzer) turns stakeholder text into structured
                requirements specifications. SRA is operated by Aniket Saha, India, who is the
                data controller for the personal data described here. You can write to us at{" "}
                <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. Because we operate from
                India, India&apos;s Digital Personal Data Protection Act, 2023 applies as well as
                the laws named below.
            </p>

            <h2>What we collect</h2>

            <h3>Information you give us</h3>
            <ul>
                <li>
                    <strong>Account details</strong> — your email address, and your name and
                    profile picture if you sign in with Google or GitHub. Passwords are
                    stored only as a bcrypt hash; we never hold the password itself.
                </li>
                <li>
                    <strong>Your content</strong> — the stakeholder text you submit, the
                    specifications generated from it, your project and version history, and
                    your messages in the refinement chat.
                </li>
                <li>
                    <strong>Provider API keys</strong> — the LLM provider keys you add in
                    Settings, encrypted at rest with AES-256-GCM. We show you only a masked
                    form, and they are never returned to your browser or included in a data
                    export.
                </li>
                <li>
                    <strong>Billing details</strong> — for a paid plan, your name, email address
                    and billing country, which Dodo Payments collects at checkout and shares with
                    us together with the plan, its status and its dates. For an Organization we
                    also keep the billing contact, the plan, the seat count, the dedicated server
                    region and the payment status. We never receive card numbers.
                </li>
            </ul>

            <h3>Information collected automatically</h3>
            <ul>
                <li>
                    <strong>Session and security data</strong> — IP address and browser user
                    agent, shown to you on the Sessions screen so you can recognise a device
                    you do not know.
                </li>
                <li>
                    <strong>Audit records</strong> — sign-ins, sign-in failures, and
                    sensitive actions such as creating or deleting a project, with the IP and
                    user agent that performed them.
                </li>
                <li>
                    <strong>Usage analytics</strong> — aggregate page analytics via Vercel
                    Analytics, which is cookieless and does not build a cross-site profile of
                    you.
                </li>
            </ul>

            <h2>Why we have it, and on what legal basis</h2>
            <table>
                <thead>
                    <tr>
                        <th>Purpose</th>
                        <th>Data</th>
                        <th>Basis (GDPR Art. 6)</th>
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <td>Providing the service you signed up for</td>
                        <td>Account details, your content, provider keys</td>
                        <td>Contract (6(1)(b))</td>
                    </tr>
                    <tr>
                        <td>Keeping accounts secure; investigating abuse</td>
                        <td>IP, user agent, session and audit records</td>
                        <td>Legitimate interests (6(1)(f))</td>
                    </tr>
                    <tr>
                        <td>Taking payment, tax and invoices; giving you the right plan; reminders about your plan</td>
                        <td>Billing details, plan status and dates, email address</td>
                        <td>Contract (6(1)(b)); legal obligation (6(1)(c)) for tax records</td>
                    </tr>
                    <tr>
                        <td>Understanding aggregate usage</td>
                        <td>Cookieless page analytics</td>
                        <td>Legitimate interests (6(1)(f))</td>
                    </tr>
                </tbody>
            </table>

            <h2>Who else sees it</h2>
            <p>
                We do not sell personal data, and we do not share it for advertising. We use
                these processors to run the service:
            </p>
            <table>
                <thead>
                    <tr>
                        <th>Processor</th>
                        <th>What it receives</th>
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <td>Your chosen AI provider (Google, OpenAI, Anthropic, xAI or Groq)</td>
                        <td>
                            The text you submit for analysis, sent under <em>your own</em> API
                            key. When you finalise a document that could share statements (see shared
                            knowledge below), those requirement statements are also sent to check
                            whether they name a person. Their terms govern that processing —
                            including whether they retain or train on it. See the note below.
                        </td>
                    </tr>
                    <tr>
                        <td>Cloudflare (search indexing)</td>
                        <td>
                            Passages of your finalised documents, after we try to remove contact
                            details and ID numbers (see below), turned into search data so earlier work can be found.
                            While a draft is being written, your brief, draft sections and
                            search words are turned into search data too, so they can be matched
                            against that earlier work; personal details are not removed from
                            these. These calls are made with our keys, not yours, unless you
                            choose your own key for this in Settings (below). If you use your
                            own key and keep shared knowledge on, the words of a search for
                            shared passages still go to Cloudflare.
                        </td>
                    </tr>
                    <tr>
                        <td>Google or OpenAI, if you choose your own key for search indexing</td>
                        <td>
                            The same passages, briefs, draft sections and search words, sent
                            under <em>your own</em> key instead of ours, only after you pick that
                            in Settings. Nothing goes to them for
                            indexing otherwise. Their terms govern it; on Google&apos;s free tier,
                            Google may use what it receives to improve its products.
                        </td>
                    </tr>
                    <tr>
                        <td>Supabase (PostgreSQL)</td>
                        <td>All stored data</td>
                    </tr>
                    <tr>
                        <td>Vercel</td>
                        <td>Application hosting and cookieless analytics</td>
                    </tr>
                    <tr>
                        <td>Upstash (QStash, Redis)</td>
                        <td>Background job payloads and rate-limit counters</td>
                    </tr>
                    <tr>
                        <td>Google / GitHub</td>
                        <td>OAuth sign-in, if you choose it</td>
                    </tr>
                    <tr>
                        <td>Resend (email)</td>
                        <td>
                            Your email address and the text of the message, for plan reminders such
                            as the end of an Organization trial, and for notes from our team about
                            your setup.
                        </td>
                    </tr>
                    <tr>
                        <td>Dodo Payments</td>
                        <td>
                            Dodo Payments processes payment details; SRA never sees or stores card
                            numbers. As Merchant of Record it also holds your name, email address
                            and billing country for tax and invoices.
                        </td>
                    </tr>
                </tbody>
            </table>

            <h3>A note about what you submit for analysis</h3>
            <p>
                Text you analyse is sent to the model provider you selected. Before it
                leaves, we redact patterns that look like email addresses, phone numbers,
                payment card numbers and IP addresses. That redaction is a safety net working
                on patterns, <strong>not a guarantee</strong> — it cannot recognise a person&apos;s
                name, an address, a medical detail or an internal identifier. Treat anything
                you paste in as something that will reach your model provider, and do not
                submit personal data about other people unless you are entitled to.
            </p>

            <h2>Your content stays yours</h2>
            <p>
                Documents you finalise are indexed, including their requirements, tables,
                text and diagrams, so the system can reuse earlier work when drafting
                something new. <strong>Reuse that you can see only draws on
                documents you can already open:</strong> your private work, and projects shared
                with you through a team or an organization. Your requirements are never
                suggested, listed or shown to someone who could not open them, and they are
                not used to train any model.
            </p>
            <p>
                <strong>Check your documents for personal details.</strong> Names are left as
                written, so remove any name or other detail you do not want indexed. Before
                anything is indexed we try to remove email addresses, phone numbers, payment
                card numbers, IP addresses and national ID numbers in common formats. Unusual
                formats can be missed. Your document itself is not changed. This applies from
                the next time you finalise; entries indexed before 12 December 2026 are as they
                were.
            </p>
            <p>
                <strong>Shared knowledge.</strong> On the Personal and Pro plans, requirement
                statements you finalise outside any team or organization may also be used as
                anonymous background for other people&apos;s drafts. Since 12 December 2026 a
                statement is shared only after your AI provider has checked it and found no
                person named in it. That check can miss one.
                Tables, free text and diagrams are never shared. They are added to what the writing
                model reads, never displayed, never named, and carry no title or author, but
                they are sent to that other person&apos;s AI provider as part of their prompt.
                On Personal, sharing is always on; Pro can turn it off in Settings, which withdraws
                everything straight away. Documents in a team or organization are never
                shared, and people who belong to one do not share even from their own
                projects. Documents finalised before this feature launched are never shared.
                Do not submit anything you would not want
                reused as unnamed background.
            </p>

            <h2>How long we keep it</h2>
            <ul>
                <li>
                    <strong>Your account and content</strong> — until you delete them. Deleting
                    an analysis or project removes it.
                </li>
                <li>
                    <strong>Sessions</strong> — a session ends after 30 days without use, at most 90
                    days after you signed in, and immediately when you sign out or revoke the
                    device.
                </li>
                <li>
                    <strong>Audit records</strong> — 90 days for your own activity, then deleted
                    automatically. The record of what happens inside an organization (who joined,
                    invited email addresses, roles, settings, access) is kept 7 years, because
                    regulated companies are asked for that trail by their own auditors, and is then
                    deleted. If an organization is deleted, its records are kept 90 days from when
                    each was written and then deleted.
                </li>
                <li>
                    <strong>Saved rewrites</strong> — to avoid paying twice for the same
                    revision, we keep a private copy of a rewritten section for you. It is
                    deleted after 60 days without being used.
                </li>
                <li>
                    <strong>Deleted accounts</strong> — 30 days, then permanently erased. See
                    below.
                </li>
                <li>
                    <strong>Billing records</strong> — 7 years, then deleted automatically. This
                    is our log of each payment, renewal, refund and dispute notice we processed:
                    what happened and when, never card details or your content. Deleting your
                    account does not delete it. Dodo Payments keeps its own invoices and payment
                    records under its own policy.
                </li>
            </ul>

            <h2>Your rights</h2>
            <p>
                If you are in the UK, EU or EEA you have rights under the UK GDPR / GDPR; if
                you are in California you have comparable rights under the CCPA. You can
                exercise the main ones yourself, immediately, without asking us:
            </p>
            <ul>
                <li>
                    <strong>Access and portability</strong> — download everything we hold about
                    you as JSON from Settings, or via{" "}
                    <code>GET /auth/me/export</code>. Credentials are described but never
                    included, so the file cannot be used to take over your account.
                </li>
                <li>
                    <strong>Erasure</strong> — delete your account from Settings. Your sessions
                    end at once and the account stops working immediately. The data itself is
                    permanently erased after 30 days, during which you can restore the account
                    by signing in again. After that it is gone and cannot be recovered.
                </li>
                <li>
                    <strong>Rectification</strong> — edit your content and profile in the app at
                    any time.
                </li>
                <li>
                    <strong>Objection and restriction</strong> — you may object to this processing
                    or ask for it to be restricted.
                </li>
            </ul>
            <p>
                You also have the right to complain to a supervisory authority — in the UK,
                the Information Commissioner&apos;s Office.
            </p>

            <h2>Cookies</h2>
            <p>
                We use two cookies, both strictly necessary, and no advertising or tracking
                cookies at all:
            </p>
            <ul>
                <li>
                    <strong>refreshToken</strong> — keeps you signed in. HttpOnly, Secure, and
                    unreadable by JavaScript. Lasts up to 7 days.
                </li>
                <li>
                    <strong>oauth_state</strong> — protects the OAuth sign-in flow against
                    request forgery. Lasts 10 minutes.
                </li>
            </ul>
            <p>
                Because both are strictly necessary to deliver a service you asked for, and
                our analytics sets no cookies, we do not show a consent banner. If tracking or
                advertising cookies are ever added, consent must be obtained first and this
                section rewritten.
            </p>

            <h2>Security</h2>
            <p>
                Passwords are hashed with bcrypt and provider keys are encrypted with
                AES-256-GCM. Session tokens are stored only as hashes, so a copy of our
                database does not yield usable sessions. Traffic is served over HTTPS with
                HSTS. Access to your projects, analyses and reuse index is limited to you and
                the people you share them with, and is enforced in every database query.
            </p>
            <p>
                No system is perfectly secure. If you believe you have found a vulnerability,
                please report it to us privately rather than disclosing it publicly.
            </p>

            <h2>International transfers</h2>
            <p>
                Our processors operate globally, so your data may be processed outside your
                country, including in the United States.
            </p>

            <h2>Children</h2>
            <p>
                This service is not intended for children under 16, and we do not knowingly
                collect their personal data.
            </p>

            <h2>Changes</h2>
            <p>
                If we change this policy we will update the date at the top, and for material
                changes we will tell you in the app before they take effect.
            </p>
        </LegalPage>
    );
}
