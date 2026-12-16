import type { Metadata } from "next";
import Link from "next/link";
import { Page } from "@/components/site/Prose";
import { LOCATION, operator, POLICY_UPDATED, REPO_URL, TO_FILL } from "@/lib/legal";

export const metadata: Metadata = { title: "Privacy policy" };

export default function Privacy() {
  const op = operator();
  const mail = op.email === TO_FILL ? op.email : <a href={`mailto:${op.email}`}>{op.email}</a>;
  return (
    <Page index="Legal" title="Privacy policy">
      <p><strong>Last updated:</strong> {POLICY_UPDATED}</p>
      <p>
        Gharmatch is an open-source project. You can read how our code handles your data in our <a href={REPO_URL} target="_blank" rel="noopener noreferrer">public repository</a>, for example <code>src/server/contacts.ts</code> and <code>src/lib/safety.ts</code>. This policy explains what personal data the live Gharmatch service collects, why, and your rights under India’s <strong>Digital Personal Data Protection Act, 2023</strong> (“DPDP Act”). The project maintainer named in section 8 is the Data Fiduciary, and you are the Data Principal.
      </p>

      <h2>1. What we collect, and why</h2>
      <p>We collect only what is needed to run house-rule and flatmate matching and keep people safe.</p>
      <ul>
        <li><strong>Sign-in details:</strong> your email address, name and profile picture as Google gives them, and a Google account identifier, to sign you in. Sign-in is with Google only. We do not keep Google’s access tokens.</li>
        <li><strong>Phone number:</strong> required to rent out a home or a shared room, optional for tenants. It is stored privately, left out of ordinary database queries, and shown to another user <strong>only after</strong> an interest between you is accepted.</li>
        <li><strong>Your agreement:</strong> the date and version of the Terms and Privacy Policy you accepted, so we can record your consent and ask again if they change.</li>
        <li><strong>Listings, searches and messages:</strong> your house rules and preferences, flatmate preferences, chore and lifestyle expectations, details about current occupants (for example their gender and the number of people), the types of home you want, photos shrunk to WebP, a private full address, an approximate map pin, interest messages and visit plans.</li>
        <li><strong>Verification dates, no ID files:</strong> when we check an ID, an ownership document or a building, we record <strong>only the type of check and its date</strong>. We never keep copies of your Aadhaar, PAN, passport, property papers or lease papers.</li>
        <li><strong>Screening questions and answers:</strong> a landlord can set up to three short questions on a home. The answers a tenant types when sending interest are saved with that interest and shown to the landlord who asked.</li>
        <li><strong>Account facts:</strong> the date your account was created, whether our team has checked your ID, and the outcome of safety reports about your account or searches (whether a reviewer upheld or dismissed them). A landlord who receives your request sees a short summary of these, as described in section 2.</li>
        <li><strong>After you delete your account:</strong> if a safety report about you, your homes or your searches is still open or was upheld at that moment, we keep a one-way scrambled fingerprint of your email address, not the address itself, for up to 12 months. It cannot be turned back into your email. It lets us notice if the same address signs up again. If there is no such report, nothing of this kind is kept.</li>
        <li><strong>People you block:</strong> a record of who you blocked, so they cannot write to you or see your details. It is removed with your account record, about 30 days after you delete your account.</li>
        <li><strong>Your declaration as a landlord:</strong> when you post a home, your choice of who is posting (the property owner, or a current tenant seeking a flatmate) and the date you confirmed you may let the home and will take no fee from tenants. For a room, also the date you confirmed that the owner allows it and the people living there know about the listing.</li>
        <li><strong>Trusted contact (optional):</strong> a name and number you enter so that “share plan” can address your own safety message when you visit or show a home. We never contact or message them.</li>
        <li><strong>Agreed house rules:</strong> when an interest is accepted, a saved copy of the home’s house rules and disclosures, including flatmate disclosures, at that moment, so both sides can check what was agreed.</li>
        <li><strong>Safety report copies:</strong> when someone files a report, a saved copy of the reported listing, search or account, account ids, and recent messages between the two accounts, so evidence cannot be erased by editing or deleting.</li>
        <li><strong>Anonymous counters:</strong> simple counts such as “interest sent”, with no name, email or phone attached, to see whether the project is useful.</li>
      </ul>

      <h2>2. Who can see your data</h2>
      <ul>
        <li><strong>Public visitors</strong> see listings with house rules, photos and a map showing only an area of about 1 km. They never see your phone, email or exact address.</li>
        <li><strong>Accepted matches only:</strong> your exact address, email and phone open to <strong>one specific person</strong> only after an interest between you is accepted.</li>
        <li><strong>Landlords who receive your request</strong> see a short “about this account” card before they decide: whether your account is new (made this week) or the month you joined, whether our team has checked your ID, and how many safety reports about your account or searches a reviewer has upheld. They also see your answers to their screening questions. The card shows facts about the account only, never your name, phone or email, and it is shown for searches by women and mixed groups too.</li>
        <li><strong>Extra care for women’s searches:</strong> for searches by women or mixed groups, whether for whole homes or rooms in a flatshare, landlords and other hosts see only the requirements. No name or free-text introduction is shown until the tenant replies. No trust card is shown to a host unless the tenant sends them a request.</li>
        <li><strong>Project maintainers (admins)</strong> can see flagged posts and safety reports, only to moderate abuse and support dispute snapshots. They can also look up the name, email and phone behind an account, but only for a safety report or a lawful request from the police, a court or a regulator. Each lookup needs a written reason and is saved with who looked and when.</li>
      </ul>

      <h2>3. What we do not do</h2>
      <ul>
        <li><strong>No selling data.</strong> We never sell, rent or share user data with brokers, marketers or lead-generation companies.</li>
        <li><strong>No personal data in logs.</strong> Phone numbers and emails are kept out of our server logs.</li>
        <li><strong>No marketing.</strong> We only send essential service emails, such as reports and appeals you file, critical account and safety notices, and the account emails listed in section 4, and never promotional spam. A reminder about the Terms and Privacy Policy is kept on your dashboard.</li>
        <li><strong>Today there are no ads and no fees.</strong> If the project ever adds optional paid features to cover server costs, we will give notice and update these documents first, and we will still never sell your personal contact details to third parties.</li>
      </ul>

      <h2>4. Emails we send</h2>
      <p>We email only the address on your Google sign-in, and only about your own use of Gharmatch. These are service emails, not newsletters or offers, so there is nothing to subscribe to. They are part of how the service works, and they stop when you delete your account.</p>
      <ul>
        <li><strong>Requests and invitations:</strong> when someone sends interest in your home, or a landlord invites you to look at one. To keep your inbox quiet, at most one such email every three hours; the rest wait on your dashboard.</li>
        <li><strong>Accepted:</strong> when a request or invitation you sent is accepted. We do not email when one is declined.</li>
        <li><strong>Cancelled visits:</strong> when a visit that had been confirmed is cancelled, so nobody travels for it. It goes to the other person, not to whoever cancelled.</li>
        <li><strong>Safety reports you file:</strong> a receipt when you file one, and the decision once a person has reviewed it.</li>
        <li><strong>Appeals you file:</strong> the decision on your appeal.</li>
        <li><strong>A hold on your listing:</strong> if a listing of yours is taken off the site while it is looked into, we tell you, and you can appeal from your dashboard.</li>
        <li><strong>To the project maintainers:</strong> when a safety report or an appeal is filed, so a person can look at it quickly.</li>
      </ul>
      <p><strong>Limits.</strong> We send a limited number of emails each day, so some emails may be skipped, and an email can be delayed, filtered as spam or lost. Your dashboard always shows the latest, so please do not rely on email alone.</p>

      <h2>5. Infrastructure and service providers</h2>
      <p>These providers store and process data on our behalf, under security duties:</p>
      <ul>
        <li><strong>Vercel</strong>: hosting, with functions set to Mumbai (bom1).</li>
        <li><strong>Neon</strong>: the PostgreSQL database.</li>
        <li><strong>Cloudflare R2</strong>: photo storage.</li>
        <li><strong>Google</strong>: sign-in and map links or embeds.</li>
        <li><strong>Resend</strong>: sending the service emails described in section 4. It receives your email address and the message.</li>
      </ul>
      <p>Some providers may process or back up data on servers outside India, including in the United States or the European Union, unless the Central Government restricts a destination under Section 16 of the DPDP Act, 2023. Because the project uses free and low-cost tiers, a provider’s limits or outage can make the service slow or unavailable.</p>

      <h2>6. Safety, mediation and law enforcement</h2>
      <p>We may keep and share saved report copies, account ids, messages and timestamps, and, for an account that still exists, its name, email and phone:</p>
      <ol>
        <li>with the police or a court when we receive a valid legal request under Indian law, including Section 94 of the Bharatiya Nagarik Suraksha Sanhita, 2023 or the Information Technology Act, 2000, or when needed in good faith to prevent serious physical harm, unlawful surveillance, extortion or fraud; and</li>
        <li>with both people in a match during <strong>Step 2, neutral rule-snapshot facilitation</strong>, under our <Link href="/terms">Terms of Use</Link>, so neither can falsely say the house rules or flatmate expectations were different when they matched.</li>
      </ol>

      <h2>7. Retention, deletion and your rights</h2>
      <ul>
        <li><strong>Listings expire after 30 days</strong> unless you press “Still available” on your dashboard.</li>
        <li><strong>Edit and delete:</strong> you can edit or delete your listings and searches at any time.</li>
        <li><strong>Account deletion and withdrawing consent:</strong> delete your account from the <Link href="/account">account page</Link>. Your name, email, phone, picture and trusted contact are removed at once, and the empty record is removed for good after 30 days, or after up to 12 months if it holds the email fingerprint described in section 1. If you are part of an active or past abuse report, its saved copy is kept to prevent repeat abuse and meet legal duties, as the DPDP Act allows. Processing done before you withdraw consent stays lawful.</li>
      </ul>
      <p>Under the DPDP Act, 2023 you have the right to:</p>
      <ol>
        <li>ask for a summary of the personal data we process about you and what we do with it;</li>
        <li>have inaccurate data corrected, completed or erased;</li>
        <li>withdraw your consent;</li>
        <li>nominate another person to exercise your rights if you die or cannot act for yourself; and</li>
        <li>complain to our Grievance Officer first, and then approach the <strong>Data Protection Board of India</strong> if you are not satisfied or hear nothing within the time allowed.</li>
      </ol>

      <p><strong>Security and your duties.</strong> We protect your data with encryption in transit (HTTPS) and strict server-side access controls (see <code>src/server/contacts.ts</code>). Under Section 15 of the DPDP Act, 2023, you must not impersonate anyone, give false information during verification, or file false or frivolous reports or grievances.</p>

      <h2>8. Grievance contact</h2>
      <p>For data requests, bugs or safety grievances, write to:</p>
      <ul>
        <li><strong>Name:</strong> {op.officer}, Project Maintainer and Grievance Officer</li>
        <li><strong>Email:</strong> {mail}</li>
        <li><strong>Location:</strong> {LOCATION}</li>
        <li><strong>Timeline:</strong> We acknowledge reports within <strong>24 hours</strong>. General complaints are resolved within <strong>7 days</strong>. Complaints about unlawful content are handled within <strong>36 hours</strong>. A court order or a reasoned government notice to take down unlawful content is acted on within <strong>3 hours</strong>. Reports involving impersonation or non-consensual private imagery are removed or disabled within <strong>2 hours</strong> of receipt.</li>
      </ul>
    </Page>
  );
}
