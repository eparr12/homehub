import { z } from 'zod';

// An instant, in any spelling Date.parse reads.
const instantSchema = z
  .string()
  .refine((text) => !Number.isNaN(Date.parse(text)));

const hourSchema = z.looseObject({
  startsAt: instantSchema,
  /** In degrees Fahrenheit. */
  temperature: z.number(),
  /** In percent. */
  precipitationChance: z.number(),
  /** Such as partly-cloudy, and any text, because a newer server can name more. */
  condition: z.string(),
  /** The Weather Service's own words, such as Chance Light Snow. */
  text: z.string(),
  isDay: z.boolean(),
});

// A day or a night, whose temperature is its high or its low.
const periodSchema = hourSchema.extend({
  /** The Weather Service's own, such as Tonight, Saturday or Christmas Day. */
  name: z.string(),
  endsAt: instantSchema,
});

const warningSchema = z.looseObject({
  event: z.string(),
  /** Null while no end is known. */
  endsAt: instantSchema.nullable(),
  /** What to do, or null when the Weather Service doesn't say. */
  instruction: z.string().nullable(),
});

const radarPictureSchema = z.looseObject({
  at: instantSchema,
  path: z.string(),
});

const radarSchema = z.looseObject({
  /** Of the map that the pictures lie on. */
  mapPath: z.string(),
  /** The last hour's, the oldest first. */
  frames: z.array(radarPictureSchema),
  /**
   * The next hour's, the soonest first, and none while nobody can say how the
   * rain moves. A server from before they were there, as after a rollback,
   * doesn't send them. No default, because an answer that the wall kept from
   * such a server is never read by this schema again.
   */
  ahead: z.array(radarPictureSchema).optional(),
});

// Each is null on a day without it.
const dayLightSchema = z.looseObject({
  sunrise: instantSchema.nullable(),
  /** Until then the light is golden, and again from eveningGoldStarts on. */
  morningGoldEnds: instantSchema.nullable(),
  eveningGoldStarts: instantSchema.nullable(),
  sunset: instantSchema.nullable(),
});

/**
 * The server's answer to GET /api/weather, as the wall reads it and keeps it
 * (TS-5).
 *
 * Read loosely and kept whole, as theme-answer.ts reads the theme's: only what
 * this version reads has a rule, and every other field is kept as it came, at
 * every level, for the screens that will show it.
 */
export const weatherAnswerSchema = z.looseObject({
  /** False on a server without HOME_LOCATION, which has no weather. */
  isSetUp: z.boolean(),
  /** Null until the server has had one. */
  forecast: z
    .looseObject({
      updatedAt: instantSchema,
      /**
       * The soonest first. It can start with hours that have passed, and an
       * hour without data is left out.
       */
      hours: z.array(hourSchema),
      /** The days and the nights in turn, the soonest first. */
      periods: z.array(periodSchema),
    })
    .nullable(),
  /** Null until the server has asked for them. */
  warnings: z
    .looseObject({
      checkedAt: instantSchema,
      /** The most serious first. */
      active: z.array(warningSchema),
    })
    .nullable(),
  /**
   * Null until the server has a picture. A server from before the radar, as
   * after a rollback, doesn't send it, and has none.
   */
  radar: radarSchema.nullable().default(null),
  /** Today's and tomorrow's. */
  sun: z.array(dayLightSchema),
});

export type WeatherAnswer = z.infer<typeof weatherAnswerSchema>;
export type Forecast = NonNullable<WeatherAnswer['forecast']>;
export type ForecastHour = z.infer<typeof hourSchema>;
export type ForecastPeriod = z.infer<typeof periodSchema>;
export type Warning = z.infer<typeof warningSchema>;
export type RadarLoop = z.infer<typeof radarSchema>;
export type RadarPicture = z.infer<typeof radarPictureSchema>;
export type DayLight = z.infer<typeof dayLightSchema>;
