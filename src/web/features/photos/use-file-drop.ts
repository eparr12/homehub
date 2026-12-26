import { useEffect, useEffectEvent, useState } from 'react';

// Among a drag's types when it brings files.
const FILES = 'Files';

/**
 * Takes the files that are dropped anywhere on the page, for as long as its
 * component is there, and answers whether files are over the page now. It
 * listens on window, because the browser opens a file that nothing takes. A
 * drag without files, such as a text's or a link's, is left to the browser.
 */
export function useFileDrop(onDrop: (files: readonly File[]) => void): boolean {
  const [areFilesOver, setAreFilesOver] = useState(false);
  const takeFiles = useEffectEvent(onDrop);
  useEffect(() => {
    const stopListening = new AbortController();
    const { signal } = stopListening;
    const handleOver = (event: DragEvent) => {
      if (!bringsFiles(event)) return;
      // Which is how a page says that it takes them.
      event.preventDefault();
      // The files stay where they are, but a drag from Windows' Explorer is a
      // move to Chromium unless the page says this.
      event.dataTransfer.dropEffect = 'copy';
      setAreFilesOver(true);
    };
    const handleLeave = ({ relatedTarget }: DragEvent) => {
      // It comes for each element on the way and names the next one, and out of
      // the page there's none. Safari named none anywhere until the spring of
      // 2026, and there the next dragover has the frame back at once.
      if (relatedTarget === null) setAreFilesOver(false);
    };
    const handleDrop = (event: DragEvent) => {
      if (!bringsFiles(event)) return;
      event.preventDefault();
      setAreFilesOver(false);
      takeFiles([...event.dataTransfer.files]);
    };
    window.addEventListener('dragenter', handleOver, { signal });
    window.addEventListener('dragover', handleOver, { signal });
    window.addEventListener('dragleave', handleLeave, { signal });
    window.addEventListener('drop', handleDrop, { signal });
    return () => {
      stopListening.abort();
    };
  }, []);
  return areFilesOver;
}

function bringsFiles(
  event: DragEvent,
): event is DragEvent & { readonly dataTransfer: DataTransfer } {
  return event.dataTransfer?.types.includes(FILES) === true;
}
