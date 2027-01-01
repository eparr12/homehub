import { assert, describe, expect, it } from 'vitest';
import { parseConfig } from './config.ts';

const ALLOWED_USERS = 'alex@example.com=alex';

describe('parseConfig', () => {
  it('listens on 127.0.0.1:8081, keeps data in "data", reports version dev, is at home in America/New_York with no location, has no birthdays, and has the model claude-opus-5-6 but no key for recipes when only ALLOWED_USERS is set', () => {
    expect(parseConfig({ ALLOWED_USERS })).toEqual({
      ok: true,
      value: {
        host: '127.0.0.1',
        port: 8081,
        dataDir: 'data',
        allowedUsers: new Map([['alex@example.com', 'alex']]),
        devUser: undefined,
        homeTimeZone: 'America/New_York',
        homeLocation: undefined,
        birthdays: [],
        recipeApiKey: undefined,
        recipeModel: 'claude-opus-5-6',
        version: 'dev',
      },
    });
  });

  it('reads HOST, PORT, DATA_DIR and GIT_SHA from the environment', () => {
    expect(
      parseConfig({
        HOST: '0.0.0.0',
        PORT: '3000',
        DATA_DIR: '/data',
        GIT_SHA: '0123456789abcdef0123456789abcdef01234567',
        ALLOWED_USERS,
      }),
    ).toEqual({
      ok: true,
      value: {
        host: '0.0.0.0',
        port: 3000,
        dataDir: '/data',
        allowedUsers: new Map([['alex@example.com', 'alex']]),
        devUser: undefined,
        homeTimeZone: 'America/New_York',
        homeLocation: undefined,
        birthdays: [],
        recipeApiKey: undefined,
        recipeModel: 'claude-opus-5-6',
        version: '0123456789abcdef0123456789abcdef01234567',
      },
    });
  });

  it('rejects an empty DATA_DIR, naming the variable', () => {
    const result = parseConfig({ DATA_DIR: '', ALLOWED_USERS });

    assert(!result.ok);
    expect(result.error).toContain('DATA_DIR');
  });

  // An image built with an empty GIT_SHA would otherwise report no version.
  it('rejects an empty GIT_SHA, naming the variable', () => {
    const result = parseConfig({ GIT_SHA: '', ALLOWED_USERS });

    assert(!result.ok);
    expect(result.error).toContain('GIT_SHA');
  });

  it('rejects a PORT outside the TCP port range, naming the variable', () => {
    const result = parseConfig({ PORT: '80800', ALLOWED_USERS });

    assert(!result.ok);
    expect(result.error).toContain('PORT');
  });

  it('rejects a HOST that is not an IPv4 address, naming the variable', () => {
    const result = parseConfig({ HOST: 'localhost', ALLOWED_USERS });

    assert(!result.ok);
    expect(result.error).toContain('HOST');
  });
});

describe('parseConfig with ALLOWED_USERS', () => {
  it('maps each login, trimmed and in lowercase, to its trimmed short name', () => {
    const result = parseConfig({
      ALLOWED_USERS: ' Alex@Example.com = alex , sam@example.com=sam-2 ',
    });

    assert(result.ok);
    expect(result.value.allowedUsers).toEqual(
      new Map([
        ['alex@example.com', 'alex'],
        ['sam@example.com', 'sam-2'],
      ]),
    );
  });

  it('splits each pair at its last "=", because a login may contain one', () => {
    const result = parseConfig({ ALLOWED_USERS: 'a=b@example.com=ab' });

    assert(result.ok);
    expect(result.value.allowedUsers).toEqual(
      new Map([['a=b@example.com', 'ab']]),
    );
  });

  it('keeps logins such as constructor and __proto__ as ordinary entries', () => {
    const result = parseConfig({
      ALLOWED_USERS: 'constructor=one,__proto__=two',
    });

    assert(result.ok);
    expect([...result.value.allowedUsers]).toEqual([
      ['constructor', 'one'],
      ['__proto__', 'two'],
    ]);
  });

  it.each([
    { case: 'a missing', value: undefined },
    { case: 'an empty', value: '' },
    { case: 'a blank', value: '  ' },
  ])(
    'rejects $case ALLOWED_USERS with a message that says what to set',
    ({ value }) => {
      const result = parseConfig({ ALLOWED_USERS: value });

      assert(!result.ok);
      expect(result.error).toBe(
        '✖ Set ALLOWED_USERS to the allowed Tailscale logins, each with a short name, as comma-separated login=shortname pairs, such as alex@example.com=alex,sam@example.com=sam\n  → at ALLOWED_USERS',
      );
    },
  );

  // Entries are email addresses, and main.ts logs the error (SEC-7).
  it.each([
    { case: 'without "="', entry: 'sam@example.com' },
    { case: 'without a login', entry: '=sam' },
    { case: 'without a short name', entry: 'sam@example.com=' },
    { case: 'that is empty', entry: '' },
  ])(
    'rejects an entry $case, naming its position but not its text',
    ({ entry }) => {
      const result = parseConfig({
        ALLOWED_USERS: `alex@example.com=alex,${entry}`,
      });

      assert(!result.ok);
      expect(result.error).toBe(
        "✖ Entry 2 isn't a login=shortname pair\n  → at ALLOWED_USERS",
      );
    },
  );

  it('rejects a short name with characters other than lowercase letters, digits and hyphens', () => {
    const result = parseConfig({ ALLOWED_USERS: 'alex@example.com=Alex_1' });

    assert(!result.ok);
    expect(result.error).toBe(
      '✖ Entry 1 has a short name with characters other than lowercase letters, digits and hyphens\n  → at ALLOWED_USERS',
    );
  });

  it('rejects a login that is listed twice, in any case, naming both positions', () => {
    const result = parseConfig({
      ALLOWED_USERS:
        'alex@example.com=alex,sam@example.com=sam,ALEX@example.com=al',
    });

    assert(!result.ok);
    expect(result.error).toBe(
      '✖ Entry 3 repeats the login in entry 1\n  → at ALLOWED_USERS',
    );
  });
});

describe('parseConfig with HOME_TZ', () => {
  it.each([
    'America/Indiana/Indianapolis',
    'America/Argentina/Buenos_Aires',
    'America/Port-au-Prince',
    'Asia/Kolkata',
    'Europe/London',
    'Pacific/Auckland',
    'america/new_york',
  ])("reads %s as the home's time zone", (zone) => {
    const result = parseConfig({ HOME_TZ: zone, ALLOWED_USERS });

    assert(result.ok);
    expect(result.value.homeTimeZone).toBe(zone);
  });

  it('trims the space around a zone', () => {
    const result = parseConfig({ HOME_TZ: ' Europe/London ', ALLOWED_USERS });

    assert(result.ok);
    expect(result.value.homeTimeZone).toBe('Europe/London');
  });

  // Temporal takes the first seven without a word. The clocks of the first six
  // never change: by EST, New York's theme would turn at 1 AM all summer.
  it.each([
    { what: 'an abbreviation', zone: 'EST' },
    { what: 'UTC', zone: 'UTC' },
    { what: 'an offset', zone: '-05:00' },
    { what: 'an offset with no colon', zone: '-0500' },
    { what: 'an offset under Etc/', zone: 'Etc/GMT+5' },
    { what: 'a zone under etc/, in lowercase', zone: 'etc/utc' },
    {
      what: 'a date and time with a zone in brackets',
      zone: '2026-12-23T12:00-05:00[America/New_York]',
    },
    { what: 'an empty value', zone: '' },
    { what: 'only spaces', zone: '  ' },
    { what: 'a place that no zone is named for', zone: 'Mars/Olympus_Mons' },
    { what: 'a name with a space inside', zone: 'America/New York' },
  ])(
    'rejects $what, naming the variable and an example but not the value',
    ({ zone }) => {
      const result = parseConfig({ HOME_TZ: zone, ALLOWED_USERS });

      assert(!result.ok);
      expect(result.error).toBe(
        "✖ Set HOME_TZ to the home's time zone by region and place, such as America/New_York\n  → at HOME_TZ",
      );
    },
  );
});

// The Washington Monument stands in for the home, whose real place is in the
// host's .env alone (GIT-7).
describe('parseConfig with HOME_LOCATION', () => {
  it.each([
    { what: 'two decimals', value: '38.89,-77.04', at: [38.89, -77.04] },
    { what: 'spaces', value: '  38.89 , -77.04 ', at: [38.89, -77.04] },
    {
      what: 'six decimals, rounded to two',
      value: '38.889484,-77.035279',
      at: [38.89, -77.04],
    },
    { what: 'whole numbers', value: '39,-77', at: [39, -77] },
    { what: 'the last of each', value: '-90,180', at: [-90, 180] },
  ])('reads a location with $what', ({ value, at }) => {
    const result = parseConfig({ HOME_LOCATION: value, ALLOWED_USERS });

    assert(result.ok);
    const [latitude, longitude] = at;
    expect(result.value.homeLocation).toEqual({ latitude, longitude });
  });

  it.each([
    { what: "isn't set", value: undefined },
    { what: 'is empty', value: '' },
    { what: 'is only spaces', value: '  ' },
  ])('has no location when it $what', ({ value }) => {
    const result = parseConfig({ HOME_LOCATION: value, ALLOWED_USERS });

    assert(result.ok);
    expect(result.value.homeLocation).toBeUndefined();
  });

  // The whole error, which never says where the home is (SEC-7).
  it.each([
    { what: 'one number', value: '38.89' },
    { what: 'three numbers', value: '38.89,-77.04,12' },
    { what: 'an empty latitude', value: ',-77.04' },
    { what: 'an empty longitude', value: '38.89,' },
    { what: 'a latitude past 90', value: '90.01,-77.04' },
    { what: 'a latitude past -90', value: '-90.01,-77.04' },
    // Rounded first, it would be 90.
    { what: 'a latitude just past 90', value: '90.001,-77.04' },
    { what: 'a longitude past 180', value: '38.89,180.01' },
    { what: 'a longitude past -180', value: '38.89,-180.01' },
    { what: "a place's name", value: 'Washington Monument' },
    { what: 'compass letters', value: '38.89N,77.04W' },
    { what: 'an exponent', value: '3.889e1,-77.04' },
    { what: 'a semicolon for the comma', value: '38.89;-77.04' },
  ])(
    'rejects $what, naming the variable and an example but not the value',
    ({ value }) => {
      const result = parseConfig({ HOME_LOCATION: value, ALLOWED_USERS });

      assert(!result.ok);
      expect(result.error).toBe(
        "✖ Set HOME_LOCATION to the home's latitude and longitude, such as 38.89,-77.04\n  → at HOME_LOCATION",
      );
    },
  );
});

// Every name and birthday here is made up (GIT-7).
describe('parseConfig with BIRTHDAYS', () => {
  it('reads each name and day in the order written, trimmed', () => {
    const result = parseConfig({
      BIRTHDAYS: ' Sam = 11-30 ,Mary Ann=02-29, Alex=05-14 ',
      ALLOWED_USERS,
    });

    assert(result.ok);
    expect(result.value.birthdays).toEqual([
      { name: 'Sam', month: 11, day: 30 },
      { name: 'Mary Ann', month: 2, day: 29 },
      { name: 'Alex', month: 5, day: 14 },
    ]);
  });

  it.each([
    { what: "isn't set", value: undefined },
    { what: 'is empty', value: '' },
    { what: 'is only spaces', value: '  ' },
  ])('has no birthdays when it $what', ({ value }) => {
    const result = parseConfig({ BIRTHDAYS: value, ALLOWED_USERS });

    assert(result.ok);
    expect(result.value.birthdays).toEqual([]);
  });

  // The basket is one character and two UTF-16 units: a name's characters are
  // counted as the themes' schema counts a holiday's.
  it('takes a name of 29 characters', () => {
    const name = `\u{1F9FA}${'n'.repeat(28)}`;

    const result = parseConfig({ BIRTHDAYS: `${name}=11-30`, ALLOWED_USERS });

    assert(result.ok);
    expect(result.value.birthdays).toEqual([{ name, month: 11, day: 30 }]);
  });

  // The error says which entry, never whose birthday or when (SEC-7).
  it.each([
    { what: 'an empty entry after a last comma', entry: '' },
    { what: 'an entry with no "="', entry: 'Sam' },
    { what: 'a day with no name and no "="', entry: '11-30' },
    // Split at its last "=", each of these three would be one birthday.
    { what: 'a name with "=" in it', entry: 'A=B=01-02' },
    {
      what: 'two pairs with a semicolon between them',
      entry: 'Sam=11-30;Quinn=01-20',
    },
    {
      what: 'two pairs with a space between them',
      entry: 'Sam=11-30 Quinn=01-20',
    },
    { what: 'an entry with no name', entry: '=11-30' },
    { what: 'an entry with no day', entry: 'Sam=' },
    { what: 'a name of 30 characters', entry: `${'n'.repeat(30)}=11-30` },
    { what: 'a month of one digit', entry: 'Sam=5-14' },
    { what: 'a day of one digit', entry: 'Sam=11-3' },
    { what: 'a slash for the hyphen', entry: 'Sam=11/30' },
    { what: 'no hyphen', entry: 'Sam=1130' },
    { what: 'a year', entry: 'Sam=2012-11-30' },
    // Temporal would take this one, and drop all but the day. It starts and
    // ends as a day does, so it needs both of the pattern's anchors.
    { what: 'a time and an offset after the day', entry: 'Sam=11-30T10-05' },
    { what: 'month 13', entry: 'Sam=13-01' },
    { what: 'month 0', entry: 'Sam=00-10' },
    { what: 'day 0', entry: 'Sam=11-00' },
    { what: 'Feb 30', entry: 'Sam=02-30' },
  ])(
    'rejects $what, naming the entry by its position but not its text',
    ({ entry }) => {
      const result = parseConfig({
        BIRTHDAYS: `Alex=05-14,${entry}`,
        ALLOWED_USERS,
      });

      assert(!result.ok);
      expect(result.error).toBe(
        "✖ Entry 2 isn't a name of at most 29 characters and a month and day, such as Alex=05-14\n  → at BIRTHDAYS",
      );
    },
  );
});

// Made up, as every key in these tests is.
describe('parseConfig with RECIPE_API_KEY and RECIPE_MODEL', () => {
  it('reads both, trimmed', () => {
    const result = parseConfig({
      RECIPE_API_KEY: ' sk-made-up_Key~1!\n',
      RECIPE_MODEL: ' claude-haiku-5-5 ',
      ALLOWED_USERS,
    });

    assert(result.ok);
    const { recipeApiKey, recipeModel } = result.value;
    expect({ recipeApiKey, recipeModel }).toEqual({
      recipeApiKey: 'sk-made-up_Key~1!',
      recipeModel: 'claude-haiku-5-5',
    });
  });

  it.each([
    { what: "isn't set", value: undefined },
    { what: 'is empty', value: '' },
    { what: 'is only spaces', value: '  ' },
  ])('has no key when it $what', ({ value }) => {
    const result = parseConfig({ RECIPE_API_KEY: value, ALLOWED_USERS });

    assert(result.ok);
    expect(result.value.recipeApiKey).toBeUndefined();
  });

  // No key has any of these. fetch can't send them all in a header, and its
  // error can quote the header. Ours goes to the log too, so it quotes nothing.
  it.each([
    { what: 'a space', value: 'sk-made up' },
    { what: 'a line break', value: 'sk-made\nup' },
    { what: 'a tab', value: 'sk-made\tup' },
    { what: 'a letter outside ASCII', value: 'sk-mad\u00e9-up' },
    { what: 'a curly quote', value: '\u201csk-made-up' },
    { what: 'a space that has no width', value: 'sk-made-up\u200b' },
    { what: 'a control character', value: 'sk-made-up\u007f' },
  ])(
    'rejects a key with $what in it, saying what to set but not the key',
    ({ value }) => {
      const result = parseConfig({ RECIPE_API_KEY: value, ALLOWED_USERS });

      assert(!result.ok);
      expect(result.error).toBe(
        '✖ Set RECIPE_API_KEY to a key from platform.claude.com, as it was copied, without spaces\n  → at RECIPE_API_KEY',
      );
    },
  );

  it.each([
    { what: 'an empty', value: '' },
    { what: 'a blank', value: '  ' },
  ])('rejects $what RECIPE_MODEL, naming the variable', ({ value }) => {
    const result = parseConfig({ RECIPE_MODEL: value, ALLOWED_USERS });

    assert(!result.ok);
    expect(result.error).toContain('RECIPE_MODEL');
  });
});

describe('parseConfig with NODE_ENV and DEV_USER', () => {
  it('reads DEV_USER, trimmed and in lowercase, when NODE_ENV is development', () => {
    const result = parseConfig({
      NODE_ENV: 'development',
      ALLOWED_USERS,
      DEV_USER: ' Alex@Example.com ',
    });

    assert(result.ok);
    expect(result.value.devUser).toBe('alex@example.com');
  });

  it('rejects DEV_USER in a production config', () => {
    const result = parseConfig({
      NODE_ENV: 'production',
      ALLOWED_USERS,
      DEV_USER: 'alex@example.com',
    });

    assert(!result.ok);
    expect(result.error).toBe(
      '✖ DEV_USER works only when NODE_ENV is development\n  → at DEV_USER',
    );
  });

  it('rejects DEV_USER when NODE_ENV is unset, because it defaults to production', () => {
    const result = parseConfig({ ALLOWED_USERS, DEV_USER: 'alex@example.com' });

    assert(!result.ok);
    expect(result.error).toBe(
      '✖ DEV_USER works only when NODE_ENV is development\n  → at DEV_USER',
    );
  });

  it('rejects a DEV_USER that is not on ALLOWED_USERS, without naming it', () => {
    const result = parseConfig({
      NODE_ENV: 'development',
      ALLOWED_USERS,
      DEV_USER: 'sam@example.com',
    });

    assert(!result.ok);
    expect(result.error).toBe(
      '✖ DEV_USER must be one of the logins in ALLOWED_USERS\n  → at DEV_USER',
    );
  });

  it('rejects a NODE_ENV other than development or production, naming the variable', () => {
    const result = parseConfig({ NODE_ENV: 'test', ALLOWED_USERS });

    assert(!result.ok);
    expect(result.error).toContain('NODE_ENV');
  });
});
