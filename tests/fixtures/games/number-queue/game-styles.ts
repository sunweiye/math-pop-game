import { readFileSync } from 'node:fs';

/** Expand the game's flat stylesheet entries in source order for PostCSS and jsdom. */
function readEntry(name: string): string {
  const directory = 'src/games/number-queue/styles/';
  return readFileSync(directory + name, 'utf8').replace(
    /^@import ['"]\.\/([^'"]+)['"];/gm,
    (_, file: string) => readFileSync(directory + file, 'utf8'),
  );
}

export const gameStyles = readEntry('number-queue.css');
export const themeStyles = readEntry('themes.css');
