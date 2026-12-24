-- Turns on Easter, which 0003 seeded off, and adds nine holidays, each a row.
--
-- Each new one shows its theme for a few days at most, and Valentine's Day for
-- a week, so that the season around it still shows most of the time. As in
-- 0003, each emoji is one code point that draws as an emoji by itself, and
-- lines of verse are run together.
--
-- The family's birthdays are a setting of the server's and never rows here,
-- because the repo is public and keeps every migration for good (GIT-7).
UPDATE theme_rules SET enabled = 1 WHERE key = 'easter';

INSERT INTO theme_rules (
  key, name, kind, yearly_date, lead_days, trail_days, priority, enabled,
  artwork, quotes
) VALUES
  (
    'valentines', 'Valentine''s Day', 'holiday',
    json_object('type', 'fixed', 'month', 2, 'day', 14),
    6, 0, 100, 1,
    json_object('type', 'emoji', 'emoji', '💝'),
    json_array(
      json_object(
        'text', 'How do I love thee? Let me count the ways.',
        'author', 'Elizabeth Barrett Browning'
      ),
      json_object(
        'text', 'O my Luve''s like a red, red rose, that''s newly sprung in June.',
        'author', 'Robert Burns'
      ),
      json_object(
        'text', 'If I loved you less, I might be able to talk about it more.',
        'author', 'Jane Austen'
      )
    )
  ),
  -- A weekday is Temporal's dayOfWeek, so 1 is Monday and 7 is Sunday.
  (
    'presidentsday', 'Presidents'' Day', 'holiday',
    json_object('type', 'nthWeekday', 'month', 2, 'weekday', 1, 'n', 3),
    0, 0, 100, 1,
    json_object('type', 'emoji', 'emoji', '🎩'),
    json_array(
      json_object(
        'text', 'Observe good faith and justice toward all nations; cultivate peace and harmony with all.',
        'author', 'George Washington'
      ),
      json_object(
        'text', 'With malice toward none, with charity for all.',
        'author', 'Abraham Lincoln'
      ),
      json_object(
        'text', 'Every difference of opinion is not a difference of principle.',
        'author', 'Thomas Jefferson'
      )
    )
  ),
  (
    'stpatricks', 'St. Patrick''s Day', 'holiday',
    json_object('type', 'fixed', 'month', 3, 'day', 17),
    2, 0, 100, 1,
    json_object('type', 'emoji', 'emoji', '🍀'),
    json_array(
      json_object(
        'text', 'Up the airy mountain, down the rushy glen, we daren''t go a-hunting for fear of little men.',
        'author', 'William Allingham'
      ),
      json_object(
        'text', 'There is not in the wide world a valley so sweet as that vale in whose bosom the bright waters meet.',
        'author', 'Thomas Moore'
      ),
      json_object(
        'text', 'I will arise and go now, and go to Innisfree.',
        'author', 'William Butler Yeats'
      )
    )
  ),
  (
    'mothersday', 'Mother''s Day', 'holiday',
    json_object('type', 'nthWeekday', 'month', 5, 'weekday', 7, 'n', 2),
    2, 0, 100, 1,
    json_object('type', 'emoji', 'emoji', '💐'),
    json_array(
      json_object(
        'text', 'Mother is the name for God in the lips and hearts of little children.',
        'author', 'William Makepeace Thackeray'
      ),
      json_object(
        'text', 'A mother is a mother still, the holiest thing alive.',
        'author', 'Samuel Taylor Coleridge'
      ),
      json_object(
        'text', 'Who ran to help me when I fell, and would some pretty story tell, or kiss the place to make it well? My mother.',
        'author', 'Ann Taylor'
      )
    )
  ),
  -- May's last Monday is its fourth in some years and its fifth in others, so
  -- no n names it. After a rollback, an image from before this file can't read
  -- lastWeekday, so it answers the themes' route with a 500, and each device
  -- keeps its last theme.
  (
    'memorialday', 'Memorial Day', 'holiday',
    json_object('type', 'lastWeekday', 'month', 5, 'weekday', 1),
    2, 0, 100, 1,
    json_object('type', 'emoji', 'emoji', '🌺'),
    json_array(
      json_object(
        'text', 'The world will little note, nor long remember what we say here, but it can never forget what they did here.',
        'author', 'Abraham Lincoln'
      ),
      json_object(
        'text', 'On Fame''s eternal camping-ground their silent tents are spread.',
        'author', 'Theodore O''Hara'
      ),
      json_object(
        'text', 'In Flanders fields the poppies blow between the crosses, row on row.',
        'author', 'John McCrae'
      )
    )
  ),
  (
    'fathersday', 'Father''s Day', 'holiday',
    json_object('type', 'nthWeekday', 'month', 6, 'weekday', 7, 'n', 3),
    2, 0, 100, 1,
    json_object('type', 'emoji', 'emoji', '👔'),
    json_array(
      json_object(
        'text', 'Blessed indeed is the man who hears many gentle voices call him father!',
        'author', 'Lydia Maria Child'
      ),
      json_object(
        'text', 'It is a wise father that knows his own child.',
        'author', 'William Shakespeare'
      ),
      json_object(
        'text', 'I have you fast in my fortress, and will not let you depart, but put you down into the dungeon in the round-tower of my heart.',
        'author', 'Henry Wadsworth Longfellow'
      )
    )
  ),
  (
    'laborday', 'Labor Day', 'holiday',
    json_object('type', 'nthWeekday', 'month', 9, 'weekday', 1, 'n', 1),
    2, 0, 100, 1,
    json_object('type', 'emoji', 'emoji', '🔨'),
    json_array(
      json_object(
        'text', 'Something attempted, something done, has earned a night''s repose.',
        'author', 'Henry Wadsworth Longfellow'
      ),
      json_object(
        'text', 'I hear America singing, the varied carols I hear.',
        'author', 'Walt Whitman'
      ),
      json_object(
        'text', 'I like work: it fascinates me. I can sit and look at it for hours.',
        'author', 'Jerome K. Jerome'
      )
    )
  ),
  -- Priority 0 is below the seasons' 10, so this one is counted down to and
  -- never shows a theme: all of October is Halloween's.
  (
    'columbusday', 'Columbus Day', 'holiday',
    json_object('type', 'nthWeekday', 'month', 10, 'weekday', 1, 'n', 2),
    0, 0, 0, 1,
    json_object('type', 'emoji', 'emoji', '⛵'),
    json_array(
      json_object(
        'text', 'He gained a world; he gave that world its grandest lesson: "On! sail on!"',
        'author', 'Joaquin Miller'
      ),
      json_object(
        'text', 'The fair breeze blew, the white foam flew, the furrow followed free; we were the first that ever burst into that silent sea.',
        'author', 'Samuel Taylor Coleridge'
      ),
      json_object(
        'text', 'To strive, to seek, to find, and not to yield.',
        'author', 'Alfred, Lord Tennyson'
      )
    )
  ),
  (
    'veteransday', 'Veterans Day', 'holiday',
    json_object('type', 'fixed', 'month', 11, 'day', 11),
    0, 0, 100, 1,
    json_object('type', 'emoji', 'emoji', '🦅'),
    json_array(
      json_object(
        'text', 'When Johnny comes marching home again, hurrah! hurrah! We''ll give him a hearty welcome then, hurrah! hurrah!',
        'author', 'Patrick S. Gilmore'
      ),
      json_object(
        'text', 'To care for him who shall have borne the battle.',
        'author', 'Abraham Lincoln'
      ),
      json_object(
        'text', 'They also serve who only stand and wait.',
        'author', 'John Milton'
      )
    )
  );
