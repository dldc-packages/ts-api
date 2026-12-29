export const TEMPORAL_TYPE_NAMES = [
  "Instant",
  "ZonedDateTime",
  "PlainDateTime",
  "PlainDate",
  "PlainTime",
  "PlainYearMonth",
  "PlainMonthDay",
  "Duration",
] as const;

export type TTemporalTypeName = (typeof TEMPORAL_TYPE_NAMES)[number];

export function isTemporalTypeName(value: unknown): value is TTemporalTypeName {
  return typeof value === "string" && (TEMPORAL_TYPE_NAMES as readonly string[]).includes(value);
}

export function getTemporalKind(value: unknown): TTemporalTypeName | undefined {
  const tag = Object.prototype.toString.call(value);
  if (!tag.startsWith("[object Temporal.") || !tag.endsWith("]")) {
    return undefined;
  }
  const kind = tag.slice("[object Temporal.".length, -1);
  return isTemporalTypeName(kind) ? kind : undefined;
}
