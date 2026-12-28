/**
 * storyImages.js
 *
 * Resolves story illustration URLs using import.meta.glob so that:
 *   - Missing files never break the build (the map simply has no entry).
 *   - Adding a new .webp under src/assets/stories/<character>/ requires
 *     no code change — Vite picks it up on the next build automatically.
 *
 * Expected file layout:
 *   src/assets/stories/<character>/opening.webp
 *   src/assets/stories/<character>/learning.webp
 *   src/assets/stories/<character>/resolution.webp
 *
 * Usage:
 *   import { getStoryImages } from '../lib/storyImages';
 *   const { opening, learning, resolution } = getStoryImages('raju');
 *   // Each value is a URL string or null if the file doesn't exist.
 *
 * The glob uses { eager: true } so all matching modules are resolved
 * synchronously at import time — no async/await needed in components.
 */

// Glob all webp files under the stories asset directory.
// The pattern must be a string literal so Vite can statically analyse it.
const allStoryImages = import.meta.glob(
  '../assets/stories/**/*.webp',
  { eager: true },
);

/**
 * Returns an object with keys opening / learning / resolution, each
 * containing a URL string or null.
 *
 * @param {string} character — lowercase folder name, e.g. 'raju'
 * @returns {{ opening: string|null, learning: string|null, resolution: string|null }}
 */
export function getStoryImages(character) {
  const result = { opening: null, learning: null, resolution: null };
  if (!character) return result;

  for (const key of ['opening', 'learning', 'resolution']) {
    // The glob key is relative to this file, e.g.:
    //   '../assets/stories/raju/opening.webp'
    const path = `../assets/stories/${character}/${key}.webp`;
    const mod  = allStoryImages[path];
    if (mod) {
      // Vite eager-imported modules expose the URL as the `default` export.
      result[key] = typeof mod === 'string' ? mod : mod.default ?? null;
    }
  }

  return result;
}
