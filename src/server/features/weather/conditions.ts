/** What a picture can show of the weather. */
export type Condition =
  | 'clear'
  | 'partly-cloudy'
  | 'cloudy'
  | 'fog'
  | 'wind'
  | 'rain'
  | 'snow'
  | 'ice'
  | 'storm'
  | 'unknown';

// Each condition's words, in the order in which they're looked for: a text can
// name several, as in Rain And Snow Showers then Partly Sunny, and what matters
// most to someone on the way out comes first. They're the words of the API's
// list of the weather, of the sky, and of its list of icons.
const CONDITION_WORDS: readonly (readonly [Condition, RegExp])[] = [
  ['storm', /thunder|tornado|water ?spout|hurricane|tropical storm|\bhail\b/i],
  // Not every freezing and every ice: Freezing Fog and Ice Fog are fog.
  ['ice', /sleet|wintry mix|freezing (?:rain|drizzle|spray)|ice crystals/i],
  ['snow', /snow|flurries|blizzard/i],
  ['rain', /rain|showers|drizzle|sprinkles/i],
  // Whatever else in the air is hard to see through, too.
  ['fog', /fog|mist|haze|smoke|dust|sand|\bash\b/i],
  ['partly-cloudy', /partly|mostly (?:sunny|clear)|few clouds/i],
  ['cloudy', /cloud|overcast/i],
  // Frost forms under a clear sky.
  ['clear', /sunny|clear|fair|frost/i],
  ['wind', /wind|breezy|blustery/i],
];

/**
 * Reads a condition from the Weather Service's short words, such as Chance
 * Light Snow, because it calls its icons deprecated.
 */
export function readCondition(text: string): Condition {
  const found = CONDITION_WORDS.find(([, words]) => words.test(text));
  return found?.[0] ?? 'unknown';
}
