/**
 * kidsActivities.js
 *
 * Static activity definitions for the Daily Activities checklist.
 * Fully local — no API calls, no Gemini, no Firestore.
 *
 * Each activity:
 *   id          {string}  — stable key used in localStorage and coin dedup
 *   label       {string}  — short display title shown in the checklist
 *   emoji       {string}  — decorative emoji
 *   description {string}  — one-line encouragement below the label
 *   coins       {number}  — pending coins awarded first time checked each day (always 5)
 *
 * "Brush teeth" appears as two separate check-in items (morning + night) so
 * the child checks off each session individually. They share the same habit
 * category but have distinct ids so each awards coins separately.
 */

const kidsActivities = [
  {
    id: 'drink-water',
    label: 'Drink water regularly',
    emoji: '💧',
    description: 'Keep sipping water through the day — your brain loves it!',
    coins: 5,
  },
  {
    id: 'brush-teeth-morning',
    label: 'Brush teeth — morning',
    emoji: '🪥',
    description: 'Brush for 2 minutes to start the day with a clean smile!',
    coins: 5,
  },
  {
    id: 'brush-teeth-night',
    label: 'Brush teeth — night',
    emoji: '🌙',
    description: 'Brush before bed so no sugar is left on your teeth overnight!',
    coins: 5,
  },
  {
    id: 'eat-fruit',
    label: 'Eat a fruit or vegetable — try different ones',
    emoji: '🍎',
    description: 'Every colour gives you different vitamins. Mix it up!',
    coins: 5,
  },
];

export default kidsActivities;
