import type { Locator } from '@playwright/test';
import { openWithAnswer } from './countdown.ts';
import { expect, test } from './fixtures.ts';
import { findViolations, readOverflow } from './page-checks.ts';
import { answerWith, findTheme } from './themes.ts';
import {
  answerWeather,
  AT_THE_LONGEST_WEATHER,
  LONGEST_WEATHER,
} from './weather.ts';

// A card's border and its padding, which no text runs into. A number of its own
// and not read from the card, because a card that lost its padding would then
// have nothing to run into.
const ROOM_PX = 33;
// Everything the card can say, in order. The title is for screen readers alone.
const LONGEST_TEXTS = [
  'Weather',
  '10:44 PM',
  'Wednesday, Dec 23',
  '🌨️',
  '-12°',
  'Low -12° · Tomorrow -18°',
  'Severe Thunderstorm Warning until 10:45 PM Thu',
  '+3',
  'Rain and snow for the next day · 100%',
  'Sunrise 10:49 AM · golden until 11:37 AM',
  'Last updated 5:44 PM',
];

// The card's time and moments are the device's own, so the wall is at home.
test.use({ timezoneId: 'America/New_York' });

test('keeps every line of the Weather card whole and clear of its edge, with all of them there at their longest, on a page that never scrolls and has no axe violation', async ({
  page,
}) => {
  await answerWeather(page, LONGEST_WEATHER);
  const themes = answerWith(findTheme('christmas'));
  await openWithAnswer(page, '/wall', themes, AT_THE_LONGEST_WEATHER);
  const card = page.getByRole('region', { name: 'Weather' });
  await expect(card.getByText('Last updated')).toBeVisible();

  const texts = await measureTexts(card);

  expect({
    texts: texts.map(({ text }) => text),
    tooFar: texts.filter(
      ({ right, bottom }) => Math.min(right, bottom) < ROOM_PX,
    ),
    page: await readOverflow(page),
    violations: await findViolations(page),
  }).toEqual({
    texts: LONGEST_TEXTS,
    tooFar: [],
    page: { x: 0, y: 0 },
    violations: [],
  });
});

/**
 * Each text on the card, in the page's order, and how far before the card's
 * edge it ends, to the right and down, in CSS pixels. By the text's own box:
 * its element's ends at the padding even when an ellipsis cuts the text.
 */
async function measureTexts(card: Locator) {
  return card.evaluate((element) => {
    const edge = element.getBoundingClientRect();
    return [...element.querySelectorAll('*')]
      .filter((part) =>
        [...part.childNodes].some(
          ({ nodeType }) => nodeType === Node.TEXT_NODE,
        ),
      )
      .map((part) => {
        const text = document.createRange();
        text.selectNodeContents(part);
        const { right, bottom } = text.getBoundingClientRect();
        return {
          text: part.textContent,
          right: edge.right - right,
          bottom: edge.bottom - bottom,
        };
      });
  });
}
