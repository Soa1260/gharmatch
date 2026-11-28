import { label, pick, residentsLine } from "@/lib/labels";

/**
 * Who a person would be living with, shown before the house rules and before any request can be sent.
 * Numbers and types only: residents are never named, pictured or aged here.
 */
export function SharedHome({
  stayType,
  spotsFree,
  currentResidents,
  residentGroup,
  residentOccupation,
  roomLock,
  bathroom,
  genderPolicy,
  ownerLivesOnSite,
}: {
  stayType: string;
  spotsFree: number | null;
  currentResidents: number | null;
  residentGroup: string | null;
  residentOccupation: string | null;
  roomLock: boolean | null;
  bathroom: string | null;
  genderPolicy: string;
  ownerLivesOnSite: boolean;
}) {
  const rows: Array<[string, string]> = [
    ["On offer", `${pick(label.stayType, stayType)}, ${spotsFree ?? 1} ${(spotsFree ?? 1) === 1 ? "spot" : "spots"} free`],
    ["Who lives here", residentsLine(currentResidents ?? 0, residentGroup, residentOccupation)],
    ["Open to", pick(label.gender, genderPolicy)],
    ["Room lock", roomLock ? "The room can be locked" : "The room cannot be locked"],
    ["Bathroom", bathroom ? pick(label.bathroom, bathroom) : "Not stated"],
    ["Owner on site", ownerLivesOnSite ? "The owner or family lives in the same building" : "The owner does not live on site"],
  ];
  return (
    <section aria-labelledby="shared-home" className="mt-12 rounded-2xl border border-line-strong p-6">
      <h2 id="shared-home" className="index">You would be sharing this home</h2>
      <dl className="mt-4 divide-y divide-line">
        {rows.map(([k, v]) => (
          <div key={k} className="grid gap-1 py-3 text-[15px] sm:grid-cols-[11rem_1fr] sm:gap-4">
            <dt className="text-faint">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-xs leading-relaxed text-faint">
        These are the poster&apos;s declarations. Your request goes only to the person who posted this. Gharmatch has not checked that the other people living here agree, so meet them before you decide.
      </p>
    </section>
  );
}
