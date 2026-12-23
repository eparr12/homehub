-- The theme engine's rules, a row for each season and holiday. A new holiday
-- is a new row, and changes the engine only when its day needs a new type of
-- date.
--
-- As in 0002, a CHECK holds only what can never be right and has a name
-- (DATA-12), and no column has a DEFAULT. Of the three JSON columns, the table
-- checks only that they hold JSON. What's in them is for the schema that reads
-- a row to check (TS-5), and so is every limit that may grow, such as the
-- types of date and their numbers, the most lead and trail days, the kinds of
-- artwork, a quote's fields and lengths, and the key's pattern.
CREATE TABLE theme_rules (
  key TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL
    CONSTRAINT kind_season_or_holiday CHECK (kind IN ('season', 'holiday')),
  -- The engine's YearlyDate, as JSON in one column and not a column for each
  -- number, so that a new type of date, such as a month's last Monday, changes
  -- the schema that reads a row and never the table.
  yearly_date TEXT NOT NULL
    CONSTRAINT yearly_date_is_json CHECK (json_valid(yearly_date)),
  lead_days INTEGER
    CONSTRAINT lead_days_at_least_0 CHECK (lead_days >= 0),
  trail_days INTEGER
    CONSTRAINT trail_days_at_least_0 CHECK (trail_days >= 0),
  -- No CHECK, because it only puts the rules in order.
  priority INTEGER NOT NULL,
  -- A rule that's off keeps its row, and the engine never gets it.
  enabled INTEGER NOT NULL
    CONSTRAINT enabled_0_or_1 CHECK (enabled IN (0, 1)),
  -- An object with a type, emoji for now, so that an image can come later.
  artwork TEXT NOT NULL
    CONSTRAINT artwork_is_json CHECK (json_valid(artwork)),
  quotes TEXT NOT NULL
    CONSTRAINT quotes_is_json CHECK (json_valid(quotes)),
  -- A season lasts until the next one starts, so only a holiday has lead and
  -- trail days, and it always has both, if only 0.
  CONSTRAINT lead_days_exactly_when_holiday
    CHECK ((lead_days IS NOT NULL) = (kind = 'holiday')),
  CONSTRAINT trail_days_exactly_when_holiday
    CHECK ((trail_days IS NOT NULL) = (kind = 'holiday'))
) STRICT;

-- The seasons start on fixed days near the equinoxes and solstices.
-- json_object and json_array write the JSON, so that none of it is escaped by
-- hand. Each emoji is one code point that draws as an emoji by itself: no
-- variation selector, no joiner, and no flag, which Windows draws as two
-- letters. The quotes are lines from works long out of copyright, with lines
-- of verse run together.
INSERT INTO theme_rules (
  key, name, kind, yearly_date, lead_days, trail_days, priority, enabled,
  artwork, quotes
) VALUES
  (
    'spring', 'Spring', 'season',
    json_object('type', 'fixed', 'month', 3, 'day', 20),
    NULL, NULL, 10, 1,
    json_object('type', 'emoji', 'emoji', '🌷'),
    json_array(
      json_object(
        'text', 'Nothing is so beautiful as Spring.',
        'author', 'Gerard Manley Hopkins'
      ),
      json_object(
        'text', 'Spring, the sweet Spring, is the year''s pleasant king.',
        'author', 'Thomas Nashe'
      ),
      json_object(
        'text', 'In the Spring a young man''s fancy lightly turns to thoughts of love.',
        'author', 'Alfred, Lord Tennyson'
      )
    )
  ),
  (
    'summer', 'Summer', 'season',
    json_object('type', 'fixed', 'month', 6, 'day', 21),
    NULL, NULL, 10, 1,
    json_object('type', 'emoji', 'emoji', '🌞'),
    json_array(
      json_object(
        'text', 'Shall I compare thee to a summer''s day?',
        'author', 'William Shakespeare'
      ),
      json_object(
        'text', 'And what is so rare as a day in June? Then, if ever, come perfect days.',
        'author', 'James Russell Lowell'
      ),
      json_object(
        'text', 'In summer, quite the other way, I have to go to bed by day.',
        'author', 'Robert Louis Stevenson'
      )
    )
  ),
  (
    'fall', 'Fall', 'season',
    json_object('type', 'fixed', 'month', 9, 'day', 22),
    NULL, NULL, 10, 1,
    json_object('type', 'emoji', 'emoji', '🍂'),
    json_array(
      json_object(
        'text', 'Season of mists and mellow fruitfulness.',
        'author', 'John Keats'
      ),
      json_object(
        'text', 'Delicious autumn! My very soul is wedded to it, and if I were a bird I would fly about the earth seeking the successive autumns.',
        'author', 'George Eliot'
      ),
      json_object(
        'text', 'Fall, leaves, fall; die, flowers, away; lengthen night and shorten day.',
        'author', 'Emily Brontë'
      )
    )
  ),
  (
    'winter', 'Winter', 'season',
    json_object('type', 'fixed', 'month', 12, 'day', 21),
    NULL, NULL, 10, 1,
    json_object('type', 'emoji', 'emoji', '⛄'),
    json_array(
      json_object(
        'text', 'If Winter comes, can Spring be far behind?',
        'author', 'Percy Bysshe Shelley'
      ),
      json_object(
        'text', 'I wonder if the snow loves the trees and fields, that it kisses them so gently?',
        'author', 'Lewis Carroll'
      ),
      json_object(
        'text', 'Announced by all the trumpets of the sky, arrives the snow.',
        'author', 'Ralph Waldo Emerson'
      )
    )
  ),
  (
    'halloween', 'Halloween', 'holiday',
    json_object('type', 'fixed', 'month', 10, 'day', 31),
    30, 0, 100, 1,
    json_object('type', 'emoji', 'emoji', '🎃'),
    json_array(
      json_object(
        'text', 'By the pricking of my thumbs, something wicked this way comes.',
        'author', 'William Shakespeare'
      ),
      json_object(
        'text', 'Double, double toil and trouble; fire burn and cauldron bubble.',
        'author', 'William Shakespeare'
      ),
      json_object(
        'text', 'Once upon a midnight dreary, while I pondered, weak and weary.',
        'author', 'Edgar Allan Poe'
      )
    )
  ),
  -- A weekday is Temporal's dayOfWeek, so 4 is Thursday.
  (
    'thanksgiving', 'Thanksgiving', 'holiday',
    json_object('type', 'nthWeekday', 'month', 11, 'weekday', 4, 'n', 4),
    6, 0, 100, 1,
    json_object('type', 'emoji', 'emoji', '🦃'),
    json_array(
      json_object(
        'text', 'Over the river, and through the wood, to Grandfather''s house we go.',
        'author', 'Lydia Maria Child'
      ),
      json_object(
        'text', 'I am grateful for what I am and have. My thanksgiving is perpetual.',
        'author', 'Henry David Thoreau'
      ),
      json_object(
        'text', 'I can no other answer make but thanks, and thanks, and ever thanks.',
        'author', 'William Shakespeare'
      )
    )
  ),
  (
    'christmas', 'Christmas', 'holiday',
    json_object('type', 'fixed', 'month', 12, 'day', 25),
    24, 0, 100, 1,
    json_object('type', 'emoji', 'emoji', '🎄'),
    json_array(
      json_object(
        'text', 'I will honour Christmas in my heart, and try to keep it all the year.',
        'author', 'Charles Dickens'
      ),
      json_object(
        'text', 'God bless us every one!',
        'author', 'Charles Dickens'
      ),
      json_object(
        'text', 'Happy Christmas to all, and to all a good night!',
        'author', 'Clement Clarke Moore'
      ),
      json_object(
        'text', 'At Christmas play and make good cheer, for Christmas comes but once a year.',
        'author', 'Thomas Tusser'
      )
    )
  ),
  (
    'newyear', 'New Year''s', 'holiday',
    json_object('type', 'fixed', 'month', 1, 'day', 1),
    6, 0, 100, 1,
    json_object('type', 'emoji', 'emoji', '🎉'),
    json_array(
      json_object(
        'text', 'Ring out the old, ring in the new, ring, happy bells, across the snow.',
        'author', 'Alfred, Lord Tennyson'
      ),
      json_object(
        'text', 'Should auld acquaintance be forgot, and never brought to mind?',
        'author', 'Robert Burns'
      ),
      json_object(
        'text', 'No one ever regarded the First of January with indifference.',
        'author', 'Charles Lamb'
      )
    )
  ),
  (
    'july4', '4th of July', 'holiday',
    json_object('type', 'fixed', 'month', 7, 'day', 4),
    5, 1, 100, 1,
    json_object('type', 'emoji', 'emoji', '🎆'),
    json_array(
      json_object(
        'text', 'We hold these truths to be self-evident, that all men are created equal.',
        'author', 'The Declaration of Independence'
      ),
      json_object(
        'text', 'O beautiful for spacious skies, for amber waves of grain.',
        'author', 'Katharine Lee Bates'
      ),
      json_object(
        'text', 'Here once the embattled farmers stood, and fired the shot heard round the world.',
        'author', 'Ralph Waldo Emerson'
      )
    )
  ),
  -- Off: turning it on is an UPDATE in a later migration.
  (
    'easter', 'Easter', 'holiday',
    json_object('type', 'easter'),
    6, 0, 100, 0,
    json_object('type', 'emoji', 'emoji', '🐣'),
    json_array(
      json_object(
        'text', 'Loveliest of trees, the cherry now is hung with bloom along the bough, and stands about the woodland ride wearing white for Eastertide.',
        'author', 'A. E. Housman'
      ),
      json_object(
        'text', 'Spring bursts to-day, for Christ is risen and all the earth''s at play.',
        'author', 'Christina Rossetti'
      ),
      json_object(
        'text', 'Rise heart; thy Lord is risen. Sing his praise without delays.',
        'author', 'George Herbert'
      )
    )
  );
