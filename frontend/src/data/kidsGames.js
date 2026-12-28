/**
 * kidsGames.js
 *
 * Fully local, static game data for the Health Games module.
 * No API calls, no Gemini, no Firestore.
 *
 * Two game types:
 *
 * 1. "sort"  — one item shown at a time, player taps positive/negative bucket.
 *    Config fields: correctnessField, promptText, sortLabels, scoreMessages, xpPerCorrect, items[]
 *
 * 2. "ordered-tap" — all steps shown at once (shuffled), player taps in correct order.
 *    Correct tap → step moves to "done" list. Wrong-order tap → red flash, no penalty.
 *    Config fields: steps[], xpReward (flat, awarded on full completion)
 *    Each step: { id, label, emoji, correctOrder }
 *      correctOrder {number} — 0-based index of where this step belongs in the sequence
 */

// ── Game 1: Rainbow Food Challenge (type: sort, sortMode: category) ───────────
//
// Stage A: 10 random foods shown one at a time, four category buttons.
// Stage B: child builds a balanced plate (one pick per group).
// 10 XP total, awarded once per local day on finishing both stages.
//
// sortMode: 'category' — correctnessField holds the correct category string;
//   sortOptions is an array of { value, label, emoji, bg, border, textColor }.
//
// Stage B is triggered automatically after Stage A ends (all 10 items answered).
// The HealthGame renderer handles both sub-stages internally when
// activeGameConfig.gameType === 'sort' && activeGameConfig.sortMode === 'category'.
export const rainbowFoodGame = {
  id: 'rainbow-food',
  gameType: 'sort',
  sortMode: 'category',
  title: 'Rainbow Food Challenge',
  emoji: '🌈',
  description: 'Build a balanced plate by sorting foods into the right groups!',
  ageRange: '6–10',
  xpReward: 10,          // flat 10 XP on completing both stages
  correctnessField: 'group',
  promptText: 'Which food group does this belong to?',
  sortOptions: [
    {
      value: 'fruit-veg',
      label: 'Fruit & Vegetables',
      emoji: '🥦',
      bg: 'bg-green-50',
      border: 'border-green-300',
      textColor: 'text-green-800',
      ringColor: 'focus:ring-green-400',
    },
    {
      value: 'grains',
      label: 'Grains & Energy',
      emoji: '🌾',
      bg: 'bg-yellow-50',
      border: 'border-yellow-300',
      textColor: 'text-yellow-800',
      ringColor: 'focus:ring-yellow-400',
    },
    {
      value: 'protein',
      label: 'Protein Foods',
      emoji: '💪',
      bg: 'bg-orange-50',
      border: 'border-orange-300',
      textColor: 'text-orange-800',
      ringColor: 'focus:ring-orange-400',
    },
    {
      value: 'treats',
      label: 'Treats & Sweets',
      emoji: '🍬',
      bg: 'bg-red-50',
      border: 'border-red-300',
      textColor: 'text-red-800',
      ringColor: 'focus:ring-red-400',
    },
  ],
  // All 18 foods — 10 are sampled at random each session
  allItems: [
    { emoji: '🍎', name: 'Apple',         group: 'fruit-veg', funFact: 'Apples give you vitamins and fibre to keep your tummy happy!' },
    { emoji: '🍌', name: 'Banana',        group: 'fruit-veg', funFact: 'Bananas are packed with potassium — great for your muscles!' },
    { emoji: '🥕', name: 'Carrot',        group: 'fruit-veg', funFact: 'Carrots help your eyes see better in dim light!' },
    { emoji: '🥬', name: 'Spinach',       group: 'fruit-veg', funFact: 'Spinach is full of iron — it helps carry oxygen in your blood!' },
    { emoji: '🍚', name: 'Rice',          group: 'grains',    funFact: 'Rice gives your body steady energy to play and learn all day!' },
    { emoji: '🫓', name: 'Roti',          group: 'grains',    funFact: 'Roti made from whole wheat gives you fibre and B vitamins!' },
    { emoji: '🫔', name: 'Idli',          group: 'grains',    funFact: 'Idli is steamed, not fried — a light and healthy grain food!' },
    { emoji: '🥞', name: 'Dosa',          group: 'grains',    funFact: 'Dosa is fermented — fermentation adds good bacteria for your gut!' },
    { emoji: '🥣', name: 'Oats',          group: 'grains',    funFact: 'Oats have fibre that keeps you full and feeds your gut bacteria!' },
    { emoji: '🥔', name: 'Potato',        group: 'grains',    funFact: 'Potatoes are an energy food — they provide vitamins C and B6 too!' },
    { emoji: '🫘', name: 'Dal',           group: 'protein',   funFact: 'Dal (lentils) is full of plant protein and iron — a superfood!' },
    { emoji: '🥛', name: 'Curd (Dahi)',   group: 'protein',   funFact: 'Curd has calcium for strong bones and good bacteria for your gut!' },
    { emoji: '🥚', name: 'Egg',           group: 'protein',   funFact: 'Eggs contain all nine essential amino acids — a complete protein!' },
    { emoji: '🫛', name: 'Beans',         group: 'protein',   funFact: 'Beans are high in plant protein and fibre — good for your heart!' },
    { emoji: '🐟', name: 'Fish',          group: 'protein',   funFact: 'Fish has omega-3 fats that help your brain grow and think!' },
    { emoji: '🍬', name: 'Sweets',        group: 'treats',    funFact: 'Sweets are treats — enjoy them sometimes, not every day!' },
    { emoji: '🥤', name: 'Sugary Drink',  group: 'treats',    funFact: 'Sugary drinks have lots of hidden sugar — water is much better!' },
    { emoji: '🍭', name: 'Candy',         group: 'treats',    funFact: 'Candy is high in sugar and low in nutrients — a sometimes food!' },
  ],
  // Plate picker (Stage B) — one pick per slot
  platePicker: {
    slots: [
      { slot: 'veggie',  label: 'Vegetable',    group: 'fruit-veg', emoji: '🥦' },
      { slot: 'grain',   label: 'Grain food',   group: 'grains',    emoji: '🌾' },
      { slot: 'protein', label: 'Protein food', group: 'protein',   emoji: '💪' },
      { slot: 'fruit',   label: 'Fruit',        group: 'fruit-veg', emoji: '🍎' },
    ],
    // Variety messages shown on completion, keyed by slot
    whyVariety: 'Each food group gives your body something different — colour your plate like a rainbow every day!',
  },
};

// ── Game 2: Germ Buster (type: sort) ─────────────────────────────────────────
export const germBusterGame = {
  id: 'germ-buster',
  gameType: 'sort',
  title: 'Germ Buster',
  emoji: '🦠',
  description: 'Is this action safe or germy? Spot the germs and stay healthy!',
  ageRange: '6–12',
  xpPerCorrect: 2,
  correctnessField: 'isSafe',
  promptText: 'Is this action safe or germy?',
  sortLabels: {
    positive: { emoji: '✅', label: 'Safe!' },
    negative: { emoji: '🦠', label: 'Germy — wash hands!' },
  },
  scoreMessages: {
    3: { stars: '🌟🌟🌟', text: 'Amazing! You are a true Germ Buster!' },
    2: { stars: '⭐⭐',   text: 'Great work! You spotted most germs!' },
    1: { stars: '⭐',     text: 'Good try! Read the facts and have another go!' },
    0: { stars: '💪',     text: 'Germs are sneaky — keep practising!' },
  },
  items: [
    { emoji: '🙌', name: 'Washed hands with soap',                           isSafe: true,  funFact: 'Washing with soap for 20 seconds removes almost all germs. You are a hygiene hero! 🧼' },
    { emoji: '🤧', name: 'Sneezed into hands then touched food',             isSafe: false, funFact: 'Sneezing into your hands leaves thousands of germs behind! Always sneeze into your elbow. 🫷' },
    { emoji: '🚪', name: 'Touched a doorknob then rubbed eyes',             isSafe: false, funFact: 'Doorknobs can carry germs from hundreds of hands. Avoid touching your face and wash hands often! 👁️' },
    { emoji: '🍽️', name: 'Washed hands before eating',                      isSafe: true,  funFact: 'Clean hands before meals stop germs from getting into your tummy — great habit! 🙌' },
    { emoji: '🐾', name: 'Played with a pet then touched mouth',            isSafe: false, funFact: 'Pets carry germs on their fur and paws. Wash your hands after playing with animals! 🐶' },
    { emoji: '🌿', name: 'Played in mud without washing after',             isSafe: false, funFact: 'Soil can contain bacteria. Wash your hands thoroughly after playing outside! 🌱' },
    { emoji: '🧻', name: 'Used a tissue when blowing nose',                  isSafe: true,  funFact: 'Tissues catch germs and stop them spreading. Throw the tissue away and wash hands after! 🤝' },
    { emoji: '🥗', name: 'Ate with clean, washed hands',                    isSafe: true,  funFact: 'Eating with clean hands is one of the simplest ways to stay healthy. Well done! ✅' },
    { emoji: '🤝', name: 'Shook hands with someone coughing, then ate',     isSafe: false, funFact: 'Germs from coughs pass easily through handshakes. Always wash hands before eating! 🧼' },
    { emoji: '🪥', name: 'Brushed teeth before bed',                         isSafe: true,  funFact: 'Brushing at night removes food and bacteria that could cause cavities overnight. Keep it up! 🦷' },
    { emoji: '🚰', name: 'Rinsed hands with just water, no soap',           isSafe: false, funFact: "Water alone doesn't remove all germs — you need soap to break them down! Always use soap. 🧴" },
    { emoji: '🍎', name: 'Washed fruit before eating it',                    isSafe: true,  funFact: 'Rinsing fruit removes dirt and surface bacteria. A quick rinse = a safer snack! 💧' },
  ],
};

// ── Game 3: Handwash Hero (type: ordered-tap) ─────────────────────────────────
// All steps are shown at once (shuffled). Player taps them in the correct order.
// Correct tap → step moves to "done" column with a checkmark.
// Wrong-order tap → gentle red flash for 600ms, no penalty, player retries.
// XP: flat 10 XP on full completion (avoids partial-XP edge cases).
//
// correctOrder: 0-based index of where the step belongs in the sequence.
// The engine tracks hwNextExpected (0..steps.length-1) and only accepts a tap
// if step.correctOrder === hwNextExpected.
export const handwashHeroGame = {
  id: 'handwash',
  gameType: 'ordered-tap',
  title: 'Handwash Hero',
  emoji: '🧼',
  description: 'Tap the handwashing steps in the right order. Can you do it perfectly?',
  ageRange: '4–10',
  xpReward: 10,   // flat XP awarded on successful completion
  steps: [
    { id: 'wet',     emoji: '🚰', label: 'Wet your hands',             correctOrder: 0 },
    { id: 'soap',    emoji: '🧴', label: 'Apply soap',                 correctOrder: 1 },
    { id: 'scrub',   emoji: '👏', label: 'Scrub for 20 seconds',       correctOrder: 2 },
    { id: 'between', emoji: '🤲', label: 'Clean between fingers',      correctOrder: 3 },
    { id: 'rinse',   emoji: '💧', label: 'Rinse under clean water',    correctOrder: 4 },
    { id: 'dry',     emoji: '🧺', label: 'Dry with a clean towel',     correctOrder: 5 },
  ],
};

// ── Game 4: Breathe with Bubbles (type: breathe) ─────────────────────────────
// No right/wrong answers — a calming guided breathing exercise.
// The bubble grows on inhale (4s), holds (1s), shrinks on exhale (4s).
// Repeats for `totalCycles` cycles. XP awarded flat on completion.
export const breatheWithBubblesGame = {
  id: 'breathe',
  gameType: 'breathe',
  title: 'Breathe with Bubbles',
  emoji: '🫧',
  description: 'Follow the bubble — breathe in and out to feel calm and focused.',
  ageRange: '4–8',
  totalCycles: 3,   // number of full inhale+exhale cycles
  xpReward: 5,      // flat XP on completion (lower — no skill/correctness involved)
  inhaleDuration: 4000,   // ms
  holdDuration:   1000,   // ms between inhale and exhale
  exhaleDuration: 4000,   // ms
  gapDuration:     600,   // ms pause between cycles
};

// ── Game catalogue ────────────────────────────────────────────────────────────
const kidsGames = [
  {
    id: rainbowFoodGame.id,
    title: rainbowFoodGame.title,
    emoji: rainbowFoodGame.emoji,
    description: rainbowFoodGame.description,
    ageRange: rainbowFoodGame.ageRange,
    color: 'bg-green-100 border-green-300',
    implemented: true,
  },
  {
    id: germBusterGame.id,
    title: germBusterGame.title,
    emoji: germBusterGame.emoji,
    description: germBusterGame.description,
    ageRange: germBusterGame.ageRange,
    color: 'bg-red-100 border-red-300',
    implemented: true,
  },
  {
    id: handwashHeroGame.id,
    title: handwashHeroGame.title,
    emoji: handwashHeroGame.emoji,
    description: handwashHeroGame.description,
    ageRange: handwashHeroGame.ageRange,
    color: 'bg-blue-100 border-blue-300',
    implemented: true,
  },
  {
    id: breatheWithBubblesGame.id,
    title: breatheWithBubblesGame.title,
    emoji: breatheWithBubblesGame.emoji,
    description: breatheWithBubblesGame.description,
    ageRange: breatheWithBubblesGame.ageRange,
    color: 'bg-purple-100 border-purple-300',
    implemented: true,
  },
];

export default kidsGames;
