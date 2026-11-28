/**
 * The periodic reminder that India's IT Rules ask platforms to give users about what happens if the rules are
 * broken. The dashboard shows these points and the daily job can email them. Keep them in step with Terms section 8.
 */
export const ADVISORY_POINTS = [
  "If you break the Terms of Use, the Privacy Policy or the law, we may remove your content and suspend or end your account.",
  "You may also face penalties under the law that applies.",
  "Where the law requires it, we must report an offence to the authorities, including one under the Protection of Children from Sexual Offences Act, 2012.",
] as const;

/** A little under three months, so that a run which is a few days late still arrives in time. */
export const ADVISORY_EVERY_DAYS = 85;

/** How many reminders one daily run sends. Free email plans allow about 100 messages a day for everything. */
export const ADVISORY_BATCH = 40;
