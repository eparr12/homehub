// Date, not Temporal: toISOString() always writes three fraction digits, the
// one spelling the item schema takes, where Temporal's default toString()
// drops trailing zeros. Date.parse and toISOString() give back every spelling
// the schema takes unchanged, from year 0000 to 9999, and a Date built from a
// value reads no clock (TS-8).

/** An instant as the tables hold it (DATA-3). */
export function toEpochMilliseconds(instant: string): number {
  return Date.parse(instant);
}

/** An instant as the item schema takes it. */
export function toInstant(epochMilliseconds: number): string {
  return new Date(epochMilliseconds).toISOString();
}
