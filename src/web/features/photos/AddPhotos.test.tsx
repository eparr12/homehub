import { act, fireEvent, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PhotoReceived } from '../../../shared/photos.ts';
import type { SyncAnswer } from '../../data/sync-api.ts';
import { createTestAppData } from '../../data/test-app-data.ts';
import {
  createHeldUploads,
  PHOTO_RECEIVED,
  testFolder,
  testJpg,
  testPng,
} from '../../data/test-support.ts';
import { renderInApp } from '../grocery/test-support.tsx';
import { AddPhotos } from './AddPhotos.tsx';

const TITLE = 'Photos';
const ADD_PHOTOS = 'Add photos';
const TRY_AGAIN = 'Try again';
const STOPPED =
  "The upload has stopped, because it didn't go through. Try again once this device reaches HomeHub.";
const DROP_THEM = 'Drop the photos to add them.';

const NO_ANSWER = { kind: 'no-answer' } as const;
const FIFTY_MB = 52_428_800;

/** Lets the queue go on until it needs an answer, and the view draw it. */
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => {
      setImmediate(resolve);
    });
  });
}

/** Opens the view on a page whose uploads wait until the test answers them. */
function openView() {
  const { photoUploads, sent, answer } = createHeldUploads();
  const app = { ...createTestAppData(), photoUploads };
  const open = () =>
    renderInApp(
      <AddPhotos>
        <h1>{TITLE}</h1>
      </AddPhotos>,
      app,
    ).unmount;
  const leave = open();
  return {
    sent,
    answer: async (...answers: readonly SyncAnswer<PhotoReceived>[]) => {
      for (const next of answers) {
        answer(next);
        await settle();
      }
    },
    leave,
    openAgain: open,
  };
}

function findInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error('The view has no input for files');
  return input;
}

/**
 * The device's chooser, as a browser has it. A pick of the very files that the
 * input has is no change to it, and once the input is emptied, so is the list
 * that it handed out.
 */
function openChooser() {
  const input = findInput();
  const chosen: File[] = [];
  Object.defineProperties(input, {
    files: { get: () => chosen },
    value: {
      set: () => {
        chosen.length = 0;
      },
    },
  });
  return async (...files: readonly File[]) => {
    const isAChange = files.some((file, index) => file !== chosen[index]);
    if (!isAChange) return;
    chosen.splice(0, chosen.length, ...files);
    fireEvent.change(input);
    await settle();
  };
}

/** What someone drags, and where they go as they leave an element: to another, or out of the page. */
interface Drag {
  readonly types?: readonly string[];
  readonly files?: readonly File[];
  readonly to?: Element | null;
}

/**
 * Tells the page of a drag over it, and answers whether the page leaves it to
 * the browser, and what it has the pointer say. jsdom has no DragEvent, which is
 * a mouse's event with what's dragged.
 */
function drag(
  type: 'dragenter' | 'dragover' | 'dragleave' | 'drop',
  { types = ['Files'], files = [], to = null }: Drag = {},
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    relatedTarget: to,
  });
  const dataTransfer = { types, files, dropEffect: 'none' };
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer });
  const isLeft = fireEvent(document.body, event);
  return { isLeft, dropEffect: dataTransfer.dropEffect };
}

const LEFT_ALONE = { isLeft: true, dropEffect: 'none' };

/** What the view says, and how each file stands. */
function readView() {
  return {
    line: document.querySelector('[aria-live="polite"]')?.textContent,
    alert: screen.queryByRole('alert')?.textContent,
    files: screen
      .queryAllByRole('listitem')
      .map((file) => [...file.children].map(({ textContent }) => textContent)),
  };
}

const NOTHING = { line: '', alert: undefined, files: [] };

const isFrameThere = () => screen.queryByText(DROP_THEM) !== null;

describe('the button beside the title', () => {
  it("opens the device's own chooser, for JPGs and for many at once", () => {
    openView();
    const input = findInput();
    const openOwn = vi.spyOn(input, 'click');

    fireEvent.click(screen.getByRole('button', { name: ADD_PHOTOS }));

    expect({
      title: screen.queryByRole('heading')?.textContent,
      opened: openOwn.mock.calls.length,
      accept: input.accept,
      multiple: input.multiple,
      isHidden: input.hidden,
    }).toEqual({
      title: TITLE,
      opened: 1,
      accept: 'image/jpeg',
      multiple: true,
      isHidden: true,
    });
  });

  it('takes the same file each time that it is picked', async () => {
    const { sent, answer } = openView();
    const pick = openChooser();
    const photo = testJpg('a.jpg');

    await pick(photo);
    await answer(PHOTO_RECEIVED);
    await pick(photo);

    expect(sent).toEqual(['a.jpg', 'a.jpg']);
  });
});

describe('the files that someone has added', () => {
  it('are in a list named Uploads, each with how it stands, under a line that counts them until the last has ended', async () => {
    const { answer } = openView();
    const pick = openChooser();
    const views = [readView()];

    await pick(testJpg('a.jpg'), testJpg('b.jpg'));
    const list = screen.queryByRole('list', { name: 'Uploads' });
    views.push(readView());
    await answer(PHOTO_RECEIVED);
    views.push(readView());
    await answer(PHOTO_RECEIVED);
    views.push(readView());

    expect(list).not.toBeNull();
    expect(views).toEqual([
      NOTHING,
      {
        ...NOTHING,
        line: 'Uploading 1 of 2…',
        files: [
          ['a.jpg', 'Uploading…'],
          ['b.jpg', 'Waiting'],
        ],
      },
      {
        ...NOTHING,
        line: 'Uploading 2 of 2…',
        files: [
          ['a.jpg', 'Uploaded'],
          ['b.jpg', 'Uploading…'],
        ],
      },
      {
        ...NOTHING,
        line: '2 photos uploaded. They show here within about a minute.',
        files: [
          ['a.jpg', 'Uploaded'],
          ['b.jpg', 'Uploaded'],
        ],
      },
    ]);
  });

  it.each([
    {
      how: 'one that is uploaded beside one that is not',
      files: [testJpg('a.jpg'), testPng('a PNG.jpg')],
      answers: [PHOTO_RECEIVED],
      line: '1 photo uploaded. It shows here within about a minute.',
      says: ['Uploaded', 'Not a JPG'],
    },
    {
      how: 'none that is uploaded',
      files: [
        testJpg('too large.jpg', { size: FIFTY_MB + 1 }),
        testPng('a PNG.jpg'),
        testFolder('a folder'),
      ],
      answers: [],
      line: '',
      says: [
        'Larger than 50 MB',
        'Not a JPG',
        "Can't be read. If it's a folder, drop the photos in it.",
      ],
    },
  ])(
    'say what is wrong with each that is not sent, and how many are uploaded: $how',
    async ({ files, answers, line, says }) => {
      const { answer } = openView();
      const pick = openChooser();

      await pick(...files);
      await answer(...answers);

      expect(readView()).toEqual({
        ...NOTHING,
        line,
        files: files.map(({ name }, index) => [name, says[index]]),
      });
    },
  );

  it('have a row each, two of one name too, also once those before them have left the list', async () => {
    const { answer } = openView();
    const pick = openChooser();
    const photo = testJpg('a.jpg');
    await pick(testJpg('ends.jpg'), photo, photo);
    await answer(PHOTO_RECEIVED);

    await pick(testJpg('b.jpg'));

    expect(readView().files).toEqual([
      ['a.jpg', 'Uploading…'],
      ['a.jpg', 'Waiting'],
      ['b.jpg', 'Waiting'],
    ]);
  });

  it('leave the list as someone leaves the view, once they have ended, and the others go on', async () => {
    const { sent, answer, leave, openAgain } = openView();
    const pick = openChooser();
    await pick(testJpg('a.jpg'), testJpg('b.jpg'), testJpg('c.jpg'));
    await answer(PHOTO_RECEIVED);

    leave();
    await answer(PHOTO_RECEIVED);
    openAgain();

    expect({ sent, ...readView() }).toEqual({
      sent: ['a.jpg', 'b.jpg', 'c.jpg'],
      line: 'Uploading 2 of 2…',
      alert: undefined,
      files: [
        ['b.jpg', 'Uploaded'],
        ['c.jpg', 'Uploading…'],
      ],
    });
  });
});

describe('an upload that does not go through', () => {
  // The region is in the page from the start, because a screen reader reads out
  // what fills one that's already there.
  it('is an alert in place of the line, with Try again, which sends the file once more', async () => {
    const { sent, answer } = openView();
    const pick = openChooser();
    const region = document.querySelector('[aria-live="assertive"]');
    await pick(testJpg('a.jpg'), testJpg('b.jpg'));

    await answer(NO_ANSWER);
    const stopped = readView();
    const isInTheRegion = screen.queryByRole('alert') === region;
    fireEvent.click(screen.getByRole('button', { name: TRY_AGAIN }));
    await settle();

    expect({ stopped, isInTheRegion, sent, then: readView() }).toEqual({
      stopped: {
        line: '',
        alert: STOPPED,
        files: [
          ['a.jpg', 'Waiting'],
          ['b.jpg', 'Waiting'],
        ],
      },
      isInTheRegion: true,
      sent: ['a.jpg', 'a.jpg'],
      then: {
        line: 'Uploading 1 of 2…',
        alert: undefined,
        files: [
          ['a.jpg', 'Uploading…'],
          ['b.jpg', 'Waiting'],
        ],
      },
    });
    expect(screen.queryByRole('button', { name: TRY_AGAIN })).toBeNull();
  });
});

describe('a drop', () => {
  it('adds the files wherever on the page they are dropped, with a pointer that says Copy, and leaves the browser nothing to open', async () => {
    openView();

    const over = [drag('dragenter'), drag('dragover')];
    const { isLeft } = drag('drop', {
      files: [testJpg('a.jpg'), testJpg('b.jpg')],
    });
    await settle();

    expect({ over, isLeft, files: readView().files }).toEqual({
      over: [
        { isLeft: false, dropEffect: 'copy' },
        { isLeft: false, dropEffect: 'copy' },
      ],
      isLeft: false,
      files: [
        ['a.jpg', 'Uploading…'],
        ['b.jpg', 'Waiting'],
      ],
    });
  });

  it('has a frame that says what it does, for as long as files are over the page', () => {
    openView();
    const seen: Record<string, boolean> = { 'at first': isFrameThere() };

    drag('dragenter');
    seen['as they come'] = isFrameThere();
    drag('dragleave', { to: document.body });
    seen['on another element'] = isFrameThere();
    drag('dragleave');
    seen['out of the page'] = isFrameThere();
    // As in a Safari from before the spring of 2026, which never says where a
    // drag goes: the frame is back at the next of these, a moment later.
    drag('dragover');
    seen['over the page again'] = isFrameThere();
    drag('drop');
    seen.dropped = isFrameThere();

    expect(seen).toEqual({
      'at first': false,
      'as they come': true,
      'on another element': true,
      'out of the page': false,
      'over the page again': true,
      dropped: false,
    });
  });

  it.each([
    { what: 'a text', types: ['text/plain'] },
    { what: 'a link', types: ['text/uri-list', 'text/html'] },
  ])("is left to the browser when it's $what", async ({ types }) => {
    openView();

    const over = [drag('dragenter', { types }), drag('dragover', { types })];
    const isFrameThereMeanwhile = isFrameThere();
    const dropped = drag('drop', { types });
    await settle();

    expect({ over, isFrameThereMeanwhile, dropped, ...readView() }).toEqual({
      over: [LEFT_ALONE, LEFT_ALONE],
      isFrameThereMeanwhile: false,
      dropped: LEFT_ALONE,
      ...NOTHING,
    });
  });

  it('is left to the browser once the view has gone', async () => {
    const { sent, leave } = openView();
    leave();

    const drags = [
      drag('dragenter'),
      drag('dragover'),
      drag('drop', { files: [testJpg('a.jpg')] }),
    ];
    await settle();

    expect({ drags, sent }).toEqual({
      drags: [LEFT_ALONE, LEFT_ALONE, LEFT_ALONE],
      sent: [],
    });
  });
});
