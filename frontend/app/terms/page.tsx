import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/legal/legal-page";
import { createPageMetadata } from "@/lib/seo";
import { SUPPORT_EMAIL } from "@/lib/contact";

export const metadata: Metadata = createPageMetadata({
    title: "Terms of Service",
    description:
        "The terms you accept by using SRA — what the service does, what it does not promise, and who is responsible for what.",
    path: "/terms",
});

export default function TermsPage() {
    return (
        <LegalPage
            eyebrow="Legal"
            title="Terms of Service"
            summary="What you can expect from SRA, what we expect from you, and the limits on both."
            lastUpdated="11 December 2026"
        >
            <h2>1. What this service is</h2>
            <p>
                SRA drafts software requirements specifications — IEEE 830, ISO/IEC/IEEE
                29148, Volere or an Agile PRD — from text you provide, using a pipeline of
                large-language-model agents, and traces those requirements back to source
                code through the SRA CLI.
            </p>

            <h2>2. Your account</h2>
            <ul>
                <li>You must be at least 16 and give accurate registration details.</li>
                <li>
                    You are responsible for what happens under your account, including
                    anything done with an API key you create. Keys carry real authority — treat
                    them as passwords, grant the narrowest scope that works, and revoke any
                    you no longer need.
                </li>
                <li>Tell us promptly if you believe your account has been compromised.</li>
                <li>One person or organisation per account; do not share credentials.</li>
            </ul>

            <h2>3. Bring your own model key</h2>
            <p>
                Generation runs on <em>your</em> API key for the provider you choose. That
                means:
            </p>
            <ul>
                <li>
                    You are billed directly by that provider for the tokens SRA consumes on
                    your behalf. We do not mark up, meter or resell model usage, and we cannot
                    refund it.
                </li>
                <li>
                    Your use of the model is also governed by that provider&apos;s terms and
                    acceptable-use policy, which you are responsible for complying with.
                </li>
                <li>
                    You must be entitled to use the key you supply. Do not add an employer&apos;s
                    or client&apos;s key without their authorisation.
                </li>
                <li>
                    We store your key encrypted and use it only to make calls you initiate.
                    You can delete it at any time.
                </li>
            </ul>

            <h2>4. Plans and billing</h2>
            <p>
                Personal is free, with the daily limits shown on the pricing page. Pro, Team
                and Organization are paid plans. Prices are on the pricing page and are charged
                in US dollars unless checkout shows otherwise. Tax is added at checkout where it
                applies.
            </p>
            <p>
                Payments are processed by Dodo Payments, the Merchant of Record and reseller,
                which handles payment, tax, invoices and refunds. We never see your card number.
            </p>
            <ul>
                <li>
                    <strong>Renewal and cancelling.</strong> Subscriptions renew each month or each
                    year, as you chose, until cancelled. You cancel from Settings &gt; Manage
                    billing; an Organization owner does it from the organization billing page.
                    After you cancel, the plan stays until the end of the period you already
                    paid for.
                </li>
                <li>
                    <strong>Failed payments.</strong> If a renewal payment fails, Dodo Payments retries
                    it and we may mark the plan past due. If payment keeps failing, the
                    subscription can end, and the paid plan ends with it. Nothing you created is
                    deleted for a failed payment.
                </li>
                <li>
                    <strong>Price changes</strong> apply from your next renewal, and we will give
                    notice before they take effect.
                </li>
                <li>
                    <strong>Refunds.</strong> You can ask for a refund within 14 days of your first
                    payment for a plan. After 14 days we do not refund, except where the law
                    requires it or we charged you in error. A full refund ends the paid plan it
                    covered; a partial refund does not.
                </li>
                <li>
                    <strong>Disputes.</strong> If a payment is disputed with your bank, the paid plan
                    it covered ends until the dispute is settled in our favour.
                </li>
            </ul>

            <h2>5. Seats and people</h2>
            <p>
                A paid Team or Organization plan includes a number of seats: Team includes 5
                people who write and edit, plus 20 viewers who cannot edit; Organization includes
                10 people, plus 30 viewers (read-only Auditors) who do not use a seat. Extra people are billed per person, per month or per year on annual
                billing, as shown at checkout. Team can add up to 50 extra seats and Organization up to 10,000 people when ordering online; write to us for more.
            </p>
            <p>
                The seat limit applies to every organization, including a trial. An invite is
                refused once the people already in the organization plus its open invites reach
                the limit; Auditors are counted against the viewer limit instead. The Organization owner is the billing contact, and an organization with
                an active paid plan cannot change owner until billing has moved to the new owner.
                Write to <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a> to arrange that.
            </p>

            <h2>6. Organization trial, dedicated servers and setup</h2>
            <p>
                A new Organization is free for 7 days, with no card. When the trial ends, new
                analyses pause until an owner activates a plan. Nothing is deleted. We email the
                owner on day 5 and day 7 of the trial. Each person can have one organization on
                a free trial at a time. The free trial comes with the first organization you
                create; after that, you can create another while you hold a paid one, or by
                writing to us.
            </p>
            <p>
                An Organization can run its own indexing server at no extra charge, or add a
                dedicated indexing server that we run for it, billed monthly or yearly by region.
                A dedicated server has a one-time setup fee. The setup fee is refundable until our
                team starts work on the server, and not after. Our team sets the server up and
                gives an estimate, not a guarantee, of when it will be ready. Until then, search
                uses keywords only.
            </p>

            <h2>7. Your content</h2>
            <p>
                You keep all rights to the text you submit and the specifications produced
                from it. You grant us only the narrow licence needed to run the service:
                storing your content, sending it to your chosen model provider, and indexing
                it so earlier work can be reused by people who can already open it.
            </p>
            <p>
                <strong>We do not train models on your content, and we never show it, or
                name its author, to people who could not already open it.</strong> Requirements
                you finalise are indexed so earlier work can be reused by the people who have
                access to them, such as you and the members of a project, team or organization
                it is shared with.
            </p>
            <p>
                <strong>Shared knowledge (Personal and Pro).</strong> Requirements you finalise
                outside any team or organization may also be used as anonymous background
                when other people&apos;s drafts are written, and yours can draw on theirs.
                A passage is only ever part of the context given to the writing model: it is
                never listed, searched, shown or attributed to anyone, and it carries no
                document title. It is sent to the AI provider of the person whose draft uses
                it. On the free plan this is always on; on Pro you can turn it off in Settings, and
                turning it off withdraws what you shared at once. Documents finalised before
                this feature launched are never shared. Deleting your account removes what
                you shared.
            </p>
            <p>
                <strong>Team and Organization documents are never shared.</strong> Their
                content stays inside the team or organization it was written in, and is not
                added to the shared knowledge. Team and Organization drafts may use shared
                knowledge, and an organization can turn that off for its members. Someone who
                belongs to a team or organization does not share, even from their own projects.
            </p>
            <p>
                You are responsible for having the right to submit what you submit. Do not
                submit material you are not permitted to disclose, or personal data about
                other people that you have no basis to share.
            </p>

            <h2>8. Acceptable use</h2>
            <p>Do not use SRA to:</p>
            <ul>
                <li>Break the law, or infringe anyone&apos;s rights.</li>
                <li>
                    Access another user&apos;s account or data, or probe or interfere with the
                    service&apos;s security. Good-faith vulnerability research reported privately
                    to us is welcome and is not a breach of this clause.
                </li>
                <li>
                    Circumvent rate limits or quotas, or automate the service in ways designed
                    to degrade it for others.
                </li>
                <li>Resell access to the platform without a written agreement with us.</li>
            </ul>

            <h2>9. What the output is, and is not</h2>
            <p>
                Specifications are produced by language models. They can be wrong, incomplete
                or internally inconsistent, and they can be confidently wrong. The quality
                scores, compliance checks and review passes in the pipeline are useful signals
                — they are not assurance.
            </p>
            <p>
                <strong>
                    Every generated document must be reviewed by a competent human before it is
                    relied on.
                </strong>{" "}
                Do not treat SRA output as legal, regulatory, safety or professional advice,
                and do not use it unreviewed for any safety-critical or regulated system.
            </p>

            <h2>10. Availability</h2>
            <p>
                We offer no uptime guarantee. The service depends on third parties — model
                providers, hosting, queueing — and may be unavailable, and model providers may
                rate-limit or reject your requests independently of us. We may change or
                discontinue features. Export your data if you need a durable copy; the export
                tool exists for exactly that.
            </p>

            <h2>11. Ending your use</h2>
            <p>
                You can delete your account at any time from Settings. Deletion takes effect
                immediately and the data is erased after 30 days, during which you can restore
                it by signing in. We may suspend or terminate an account that materially
                breaches these terms, and will give notice where it is reasonable to do so.
            </p>

            <h2>12. Disclaimer and liability</h2>
            <p>
                The service is provided &quot;as is&quot;, without warranties of any kind to
                the fullest extent the law allows. We are not liable for indirect or
                consequential loss, for lost profits or data, or for decisions made on the
                basis of generated output.
            </p>
            <p>
                Nothing here excludes liability that cannot lawfully be excluded — including
                for death or personal injury caused by negligence, or for fraud. If you are a
                consumer, your statutory rights are unaffected.
            </p>

            <h2>13. Changes</h2>
            <p>
                We may update these terms. Material changes will be announced in the app
                before taking effect, and the date above will change. Continuing to use the
                service after that means you accept the revised terms.
            </p>

            <h2>14. Who we are and governing law</h2>
            <p>
                SRA is operated by Aniket Saha, India. You can write to us at{" "}
                <a href={`mailto:${SUPPORT_EMAIL}`}>{SUPPORT_EMAIL}</a>. These terms are governed by
                the laws of India. Where the law where you live gives you consumer rights
                that cannot be waived, those rights are not affected.
            </p>

            <h2>15. Related policies</h2>
            <p>
                See also our <Link href="/privacy">Privacy Policy</Link>, which forms part of these
                terms.
            </p>
        </LegalPage>
    );
}
