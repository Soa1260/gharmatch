/**
 * Facts the Terms and Privacy Policy state about who runs Gharmatch. They are not invented here: each comes
 * from an environment variable (NEXT_PUBLIC_ so the static legal pages can print them), and anything not
 * set yet shows as "[not set]", so set both variables on every deployment.
 *
 * No street address is published on purpose. Only the city and state appear, so a personal home address
 * never ends up on a public page.
 */

/** Bump when either document changes in a way that needs people to agree again. */
export const POLICY_VERSION = "2026-11-28.3";
export const POLICY_UPDATED = "28 November 2026";

export const TO_FILL = "[not set]";
export const LOCATION = "Ahmedabad / Gandhinagar, Gujarat, India";
export const REPO_URL = "https://github.com/Soa1260/gharmatch";

export interface Operator {
  /** A project maintainer who is also the Grievance Officer. */
  officer: string;
  email: string;
}

export function operator(): Operator {
  // Each variable must be written out in full so Next.js can inline it into the static pages.
  const officer = process.env.NEXT_PUBLIC_GRIEVANCE_OFFICER?.trim();
  const email = process.env.NEXT_PUBLIC_GRIEVANCE_EMAIL?.trim();

  return { officer: officer || TO_FILL, email: email || TO_FILL };
}
