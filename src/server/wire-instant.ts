// Exactly three, the one spelling of an instant on the wire (SRV-5):
// Temporal's default toString() drops a whole second's fraction.
const INSTANT_FRACTION_DIGITS = 3;

/** An instant as every answer writes it: in UTC, with three fraction digits. */
export function toWireInstant(instant: Temporal.Instant): string {
  return instant.toString({ fractionalSecondDigits: INSTANT_FRACTION_DIGITS });
}
