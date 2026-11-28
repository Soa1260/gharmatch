import { ListingCard, type ListingCardData } from "./ListingCard";

/** `key` should change with the filters so the cards re-enter in sequence. */
export function ListingGrid({ items, sample }: { items: ListingCardData[]; sample: boolean }) {
  return (
    <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {items.map((l, i) => (
        <ListingCard key={l.slug} listing={l} sample={sample} order={i} />
      ))}
    </ul>
  );
}
