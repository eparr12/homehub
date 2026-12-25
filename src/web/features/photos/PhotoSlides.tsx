import { motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { photoImagePath } from '../../../shared/photos.ts';
import type { ListedPhoto } from '../../data/photo-list.ts';
import { describePhoto } from './placard.ts';
import type { Slide } from './turns.ts';

/** Where the slides are drawn: on the wall's card, or on that card once it's open. */
export type PhotoPlace = 'card' | 'openCard';

/** What differs between the two places. */
interface PlaceStyles {
  /** What's around the photos of a slide. */
  readonly layer: string;
  readonly placard: string;
}

// A placard's words begin below its padding, where the gradient is at 65%,
// however many lines there are. Over a white photo, that has white words at 7
// to 1 (WEB-6).
const STYLES: Readonly<Record<PhotoPlace, PlaceStyles>> = {
  card: {
    layer: 'bg-surface-raised',
    placard: 'via-[calc(100%-4rem)] px-6 pt-16 pb-4 text-xl',
  },
  openCard: {
    layer: 'bg-surface',
    placard: 'via-[calc(100%-6rem)] px-10 pt-24 pb-8 text-3xl',
  },
};

// Opacity only (WEB-8), and half-way in at half the time: without an ease of its
// own, Motion's would be two thirds in by then.
const HIDDEN = { opacity: 0 };
const SHOWN = { opacity: 1 };
const FADE = { duration: 1.5, ease: 'easeInOut' } as const;

/** A slide in the page. Its key is its own, because the same photos come round again. */
interface Layer {
  readonly key: number;
  readonly slide: Slide;
}

interface Layers {
  /** The slide that covers the place. */
  readonly whole: Layer;
  /** The one that fades in over it, until it's whole itself. */
  readonly next: Layer | undefined;
}

interface PhotoSlidesProps {
  /** The slide whose turn it is. */
  readonly slide: Slide;
  readonly place: PhotoPlace;
}

/**
 * The slide whose turn it is, over the whole of its place. The first is there
 * at once, and each new one fades in over the last, which stays whole until
 * it's covered: were both to fade, what's behind them would show half-way.
 *
 * One that's still fading in makes way for a newer one, so the page never has
 * more than two. In a page that the browser has hidden, as while the wall's
 * display is off, the turns go on but no fade does, and slides put on top of
 * each other would pile up all night.
 */
export function PhotoSlides({ slide, place }: PhotoSlidesProps) {
  const [{ whole, next }, setLayers] = useState<Layers>({
    whole: { key: 0, slide },
    next: undefined,
  });
  const newest = next ?? whole;
  if (newest.slide !== slide) {
    setLayers({ whole, next: { key: newest.key + 1, slide } });
  }
  return (
    <div className="relative flex-1">
      <SlideLayer key={whole.key} slide={whole.slide} place={place} />
      {next !== undefined && (
        <SlideLayer
          key={next.key}
          slide={next.slide}
          place={place}
          onWhole={() => {
            setLayers({ whole: next, next: undefined });
          }}
        />
      )}
    </div>
  );
}

interface SlideLayerProps {
  readonly slide: Slide;
  readonly place: PhotoPlace;
  /** Has the slide fade in, and is called once it's whole. Without it, the slide is there at once. */
  readonly onWhole?: () => void;
}

/** A landscape alone, or two portraits with as much room before and after them as between them. */
function SlideLayer({ slide, place, onWhole }: SlideLayerProps) {
  const layerRef = useRef<HTMLDivElement>(null);
  const [isDecoded, setIsDecoded] = useState(false);
  const isNext = onWhole !== undefined;
  useEffect(() => {
    if (!isNext) return;
    const images = layerRef.current?.querySelectorAll('img') ?? [];
    // Settled, because an image that can't be decoded has had its chance. Voided
    // because it never rejects.
    void Promise.allSettled([...images].map((image) => image.decode())).then(
      () => {
        setIsDecoded(true);
      },
    );
  }, [isNext]);
  return (
    <motion.div
      ref={layerRef}
      initial={isNext ? HIDDEN : false}
      animate={isNext && !isDecoded ? HIDDEN : SHOWN}
      transition={FADE}
      // Motion also calls it once a slide that comes hidden is hidden.
      onAnimationComplete={(state) => {
        if (state === SHOWN) onWhole?.();
      }}
      className={`absolute inset-0 flex justify-evenly ${STYLES[place].layer}`}
    >
      {slide.map((photo) => (
        <PhotoFigure key={photo.id} photo={photo} place={place} />
      ))}
    </motion.div>
  );
}

interface PhotoFigureProps {
  readonly photo: ListedPhoto;
  readonly place: PhotoPlace;
}

/**
 * The photo at the height of its place, and whole: one that's too wide for it
 * is as wide as it can be, because Tailwind's base styles keep an image no
 * wider than what it's in. Its placard lies along the lower edge of the place,
 * with each line cut to fit. With a photo that's too wide, that's partly or
 * wholly below the picture, on purpose: the words keep their place from one
 * landscape to the next.
 */
function PhotoFigure({ photo, place }: PhotoFigureProps) {
  const lines = describePhoto(photo);
  return (
    <figure className="relative">
      <img
        src={photoImagePath(photo.id, 'wall')}
        // What we know of the photo is in its placard.
        alt=""
        className="h-full object-contain"
      />
      {lines !== undefined && (
        <figcaption
          className={`absolute inset-x-0 bottom-0 bg-linear-to-t from-placard/85 via-placard/65 to-transparent text-placard-text ${STYLES[place].placard}`}
        >
          {lines.map((line, index) => (
            // By its place, because two lines can be alike.
            <p key={index} className="truncate">
              {line}
            </p>
          ))}
        </figcaption>
      )}
    </figure>
  );
}
