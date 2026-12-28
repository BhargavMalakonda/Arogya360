/**
 * kidsStories.js
 *
 * Fully local, static story data for the Health Stories module.
 * No API calls, no Gemini, no Firestore.
 *
 * All stories use type: 'interactive'.
 *   Fields: id, title, emoji, description, ageRange, moral, color,
 *           character (folder name for images), xpReward, scenes[]
 *
 *   Scene schema:
 *     stageKey    'welcome' | 'scene1' | 'scene2' | 'scene3' | 'completion'
 *     imageKey    'opening' | 'learning' | 'resolution' | null
 *     text        {string}   — narrative paragraphs shown before the interaction
 *     interaction — optional; one of:
 *       { type: 'single-choice', question, options[], correctIndex, correctFeedback, incorrectFeedback }
 *       { type: 'select-all',    question, options[], correctIndices[], correctFeedback, incorrectFeedback }
 *       { type: 'arrange-steps', steps[], correctOrder[], acceptableOrders[]?, correctFeedback, incorrectFeedback }
 *       { type: 'sort-into-groups', groups[], items[], correctFeedback, incorrectFeedback }
 *       { type: 'plate-builder',  slots[], completionQuestion?, plateCompleteFeedback }
 *       null — no interaction, just a Next button
 *
 *   XP: 20 per story, awarded once-ever per child (not per-day).
 *       HealthStory uses markStoryComplete / isStoryComplete from kidsProgress.
 *
 * Content rule: everyday healthy habits only.
 * No medical / diagnostic content, no symptom descriptions.
 */

const kidsStories = [
  // ══════════════════════════════════════════════════════════════════════════
  // INTERACTIVE STORY 1: Raju's Clean Hands Quest  (type: 'interactive')
  // Character folder: src/assets/stories/raju/
  // ══════════════════════════════════════════════════════════════════════════
  {
    id: 'raju-clean-hands',
    type: 'interactive',
    character: 'raju',
    title: "Raju's Clean Hands Quest!",
    emoji: '🧼',
    description: 'Help Raju learn when and how to wash his hands.',
    ageRange: '6–10',
    moral: '🧼 Clean hands help keep us healthy.',
    color: 'bg-cyan-100 border-cyan-300',
    xpReward: 20,
    scenes: [
      // ── Welcome ───────────────────────────────────────────────────────────
      {
        stageKey: 'welcome',
        imageKey: 'opening',
        text: `Meet Raju!\n\nRaju loves playing outside with his friends. Today, they played football, dug in the mud and had lots of fun!\n\nBut look at Raju's hands! They're covered in dirt.\n\nSuddenly, Raju's tummy goes...\n\n"Grrrrrr!"\n\nIt's snack time!\n\nBut wait... should Raju eat just yet?`,
        interaction: null,
      },
      // ── Scene 1 ───────────────────────────────────────────────────────────
      {
        stageKey: 'scene1',
        imageKey: 'opening',
        text: `What should Raju do before eating?`,
        interaction: {
          type: 'single-choice',
          question: 'What should Raju do before eating?',
          options: [
            'Eat his snack immediately.',
            'Wash his hands with soap and water.',
            'Wipe his hands on his shirt.',
          ],
          correctIndex: 1,
          correctFeedback: 'Awesome! You got it right! 🎉\n\nExcellent choice! Washing with soap and water helps remove dirt and germs from our hands.',
          incorrectFeedback: 'Nice try! Let\'s learn together. 😊\n\nBefore eating, Raju should wash his hands with soap and water. Let\'s help him!',
        },
      },
      // ── Scene 2 ───────────────────────────────────────────────────────────
      {
        stageKey: 'scene2',
        imageKey: 'learning',
        text: `Raju runs to the washbasin.\n\n"I know what to do! Soap and water to the rescue!"\n\nBut Raju wants to make sure he washes his hands properly.\n\nCan you help him put the steps in the right order?`,
        interaction: {
          type: 'arrange-steps',
          steps: [
            'Wet your hands with clean running water.',
            'Apply soap to your hands.',
            'Rub your palms, backs of hands and between your fingers for at least 20 seconds.',
            'Rinse your hands with clean running water.',
            'Dry your hands with a clean towel.',
          ],
          // correctOrder is 0-based indices — identity here (steps are already in order)
          correctOrder: [0, 1, 2, 3, 4],
          correctFeedback: 'Fantastic work! 🎉\n\nYou\'ve helped Raju learn the right way to wash his hands!',
          incorrectFeedback: 'Nice try! Let\'s learn together. 😊\n\nRemember to use soap and scrub all parts of your hands before rinsing. Give it another try!',
        },
      },
      // ── Scene 3 ───────────────────────────────────────────────────────────
      {
        stageKey: 'scene3',
        imageKey: 'resolution',
        text: `Hooray!\n\nRaju has washed his hands properly.\n\nNow he's ready to enjoy his delicious snack.\n\nBut Raju has one more question for you!`,
        interaction: {
          type: 'select-all',
          question: 'When should we wash our hands? Select all correct answers.',
          options: [
            'Before eating.',
            'After using the toilet.',
            'After playing outside.',
            'Only before sleeping.',
          ],
          correctIndices: [0, 1, 2],
          correctFeedback: 'Awesome! You got it right! 🎉\n\nBrilliant! These are important times to wash our hands.',
          incorrectFeedback: 'Nice try! Let\'s learn together. 😊\n\nRemember to wash before eating, after using the toilet and after playing outside.',
        },
      },
      // ── Completion ────────────────────────────────────────────────────────
      {
        stageKey: 'completion',
        imageKey: 'resolution',
        text: `Yay! You helped Raju become a Clean Hands Hero!\n\nRemember, clean hands help keep us healthy.`,
        interaction: null,
      },
    ],
  },

  // ══════════════════════════════════════════════════════════════════════════
  // INTERACTIVE STORY 2: Priya and the Rainbow Plate (type: 'interactive')
  // Character folder: src/assets/stories/priya/
  // ══════════════════════════════════════════════════════════════════════════
  {
    id: 'priya-rainbow-plate',
    type: 'interactive',
    character: 'priya',
    title: 'Priya and the Rainbow Plate',
    emoji: '🌈',
    description: 'Help Priya discover the magic of different foods and build a balanced meal.',
    ageRange: '6–10',
    moral: '🌈 Eating a variety of foods helps our bodies grow and stay healthy.',
    color: 'bg-lime-100 border-lime-300',
    xpReward: 20,
    scenes: [
      // ── Welcome ───────────────────────────────────────────────────────────
      {
        stageKey: 'welcome',
        imageKey: 'opening',
        text: `Meet Priya!\n\nPriya is getting ready for lunch.\n\nToday, her mother has prepared rice, dal, vegetables, curd and some delicious fruit.\n\nPriya looks at her plate and says...\n\n"Wow! So many different foods! But why do we need all of them?"\n\nLet's help Priya discover the magic of different foods!`,
        interaction: null,
      },
      // ── Scene 1 ───────────────────────────────────────────────────────────
      {
        stageKey: 'scene1',
        imageKey: 'opening',
        text: `Priya picks up a bright yellow banana.\n\n"I know this one!" she says. "But what group does it belong to?"`,
        interaction: {
          type: 'single-choice',
          question: 'Which of these is a fruit?',
          options: [
            'Banana.',
            'Rice.',
            'Dal.',
          ],
          correctIndex: 0,
          correctFeedback: 'Awesome! You got it right! 🎉\n\nA banana is a fruit. Fruits provide us with vitamins, minerals and fibre.',
          incorrectFeedback: 'Nice try! Let\'s learn together. 😊\n\nA banana is a fruit. Can you spot another fruit next time?',
        },
      },
      // ── Scene 2 ───────────────────────────────────────────────────────────
      {
        stageKey: 'scene2',
        imageKey: 'learning',
        text: `Priya discovers that different foods help our bodies in different ways.\n\nSome give us energy, some help our bodies grow, and some provide important vitamins and minerals.\n\nLet's play a food-sorting game!\n\nTap a food, then tap the group it belongs to.`,
        interaction: {
          type: 'sort-into-groups',
          instruction: 'Tap a food, then tap its group.',
          groups: [
            { key: 'fruits-veg',  label: 'Fruits & Vegetables', emoji: '🥦', color: '#16A34A', bg: '#F0FDF4', border: '#86EFAC' },
            { key: 'grains',      label: 'Grains & Energy',     emoji: '🌾', color: '#CA8A04', bg: '#FEFCE8', border: '#FDE047' },
            { key: 'protein',     label: 'Protein-Rich Foods',  emoji: '💪', color: '#EA580C', bg: '#FFF7ED', border: '#FED7AA' },
            { key: 'treats',      label: 'Treats & Sugary',     emoji: '🍬', color: '#DC2626', bg: '#FFF1F2', border: '#FECDD3' },
          ],
          items: [
            { key: 'banana',  label: 'Banana',  emoji: '🍌', correctGroup: 'fruits-veg' },
            { key: 'carrot',  label: 'Carrot',  emoji: '🥕', correctGroup: 'fruits-veg' },
            { key: 'rice',    label: 'Rice',    emoji: '🍚', correctGroup: 'grains'    },
            { key: 'roti',    label: 'Roti',    emoji: '🫓', correctGroup: 'grains'    },
            { key: 'dal',     label: 'Dal',     emoji: '🫘', correctGroup: 'protein'   },
            { key: 'eggs',    label: 'Eggs',    emoji: '🥚', correctGroup: 'protein'   },
            { key: 'candy',   label: 'Candy',   emoji: '🍬', correctGroup: 'treats'    },
            { key: 'cake',    label: 'Cake',    emoji: '🎂', correctGroup: 'treats'    },
          ],
          correctFeedback: 'Wonderful! You\'ve discovered different types of foods! 🎉',
          incorrectFeedback: 'Nice try! Let\'s learn together. 😊\n\nThink about what each food is made from and try again.',
        },
      },
      // ── Scene 3 ───────────────────────────────────────────────────────────
      {
        stageKey: 'scene3',
        imageKey: 'resolution',
        text: `Priya now understands that eating different kinds of foods makes meals interesting and helps her get different nutrients.\n\n"Let's make my lunch colourful!" she says.\n\nHelp Priya build a balanced plate by choosing one food from each group!`,
        interaction: {
          type: 'plate-builder',
          instruction: 'Pick one food for each part of the plate.',
          slots: [
            {
              key: 'veggie',
              label: 'Fruit or Vegetable',
              emoji: '🥦',
              validGroup: 'fruits-veg',
              options: [
                { key: 'carrot',  label: 'Carrot',  emoji: '🥕' },
                { key: 'spinach', label: 'Spinach', emoji: '🥬' },
                { key: 'apple',   label: 'Apple',   emoji: '🍎' },
                { key: 'banana',  label: 'Banana',  emoji: '🍌' },
              ],
            },
            {
              key: 'grain',
              label: 'Grain or Energy Food',
              emoji: '🌾',
              validGroup: 'grains',
              options: [
                { key: 'rice',  label: 'Rice',  emoji: '🍚' },
                { key: 'roti',  label: 'Roti',  emoji: '🫓' },
                { key: 'idli',  label: 'Idli',  emoji: '🫔' },
                { key: 'dosa',  label: 'Dosa',  emoji: '🥞' },
              ],
            },
            {
              key: 'protein',
              label: 'Protein Food',
              emoji: '💪',
              validGroup: 'protein',
              options: [
                { key: 'dal',    label: 'Dal',    emoji: '🫘' },
                { key: 'eggs',   label: 'Eggs',   emoji: '🥚' },
                { key: 'paneer', label: 'Paneer', emoji: '🧀' },
                { key: 'beans',  label: 'Beans',  emoji: '🫛' },
              ],
            },
            {
              key: 'extra',
              label: 'Your Choice',
              emoji: '⭐',
              validGroup: null,  // any food accepted for this slot
              options: [
                { key: 'curd',   label: 'Curd',   emoji: '🥛' },
                { key: 'fruit2', label: 'Orange',  emoji: '🍊' },
                { key: 'nuts',   label: 'Nuts',    emoji: '🥜' },
                { key: 'water',  label: 'Water',   emoji: '💧' },
              ],
            },
          ],
          completionQuestion: {
            question: 'Why is it good to eat different kinds of foods?',
            options: [
              'Different foods provide different nutrients.',
              'We should only eat our favourite food.',
              'All foods provide exactly the same nutrients.',
            ],
            correctIndex: 0,
            correctFeedback: 'Awesome! You got it right! 🎉\n\nExactly! Different foods provide different nutrients that help our bodies grow and stay healthy.',
            incorrectFeedback: 'Nice try! Let\'s learn together. 😊\n\nDifferent foods provide different nutrients, so eating a variety is helpful.',
          },
          plateCompleteFeedback: 'Amazing! You\'ve helped Priya create a colourful and varied meal! 🌈',
        },
      },
      // ── Completion ────────────────────────────────────────────────────────
      {
        stageKey: 'completion',
        imageKey: 'resolution',
        text: `Great job! You helped Priya discover the wonderful world of food.\n\nRemember, try to enjoy a variety of foods as part of your daily meals.`,
        interaction: null,
      },
    ],
  },

  // ══════════════════════════════════════════════════════════════════════════
  // INTERACTIVE STORY 3: Arjun's Sleepy Adventure (type: 'interactive')
  // Character folder: src/assets/stories/arjun/
  // ══════════════════════════════════════════════════════════════════════════
  {
    id: 'arjun-sleepy-adventure',
    type: 'interactive',
    character: 'arjun',
    title: "Arjun's Sleepy Adventure",
    emoji: '🌙',
    description: 'Help Arjun discover why a good bedtime routine makes all the difference.',
    ageRange: '6–10',
    moral: '😴 A good night\'s sleep helps us feel rested and ready for a new day.',
    color: 'bg-violet-100 border-violet-300',
    xpReward: 20,
    scenes: [
      // ── Welcome ───────────────────────────────────────────────────────────
      {
        stageKey: 'welcome',
        imageKey: 'opening',
        text: `Meet Arjun!\n\nArjun loves playing with his toys, watching cartoons and having fun.\n\nOne evening, his mother says...\n\n"Arjun, it's bedtime!"\n\nBut Arjun replies...\n\n"Just five more minutes!"\n\nFive minutes pass. Then ten minutes. Then twenty!\n\nSoon, Arjun starts rubbing his sleepy eyes.\n\nHe still wants to play, but his body needs some rest.\n\nWhat should Arjun do?`,
        interaction: null,
      },
      // ── Scene 1 ───────────────────────────────────────────────────────────
      {
        stageKey: 'scene1',
        imageKey: 'opening',
        text: `Arjun's eyes are getting heavy. His yawns are getting bigger and bigger.`,
        interaction: {
          type: 'single-choice',
          question: 'What is the best choice for Arjun?',
          options: [
            'Keep playing until midnight.',
            'Get ready for bed and follow a bedtime routine.',
            'Drink lots of sugary drinks to stay awake.',
          ],
          correctIndex: 1,
          correctFeedback: 'Awesome! You got it right! 🎉\n\nWell done! A regular bedtime routine helps our bodies prepare for sleep.',
          incorrectFeedback: 'Nice try! Let\'s learn together. 😊\n\nArjun needs rest after a busy day. Let\'s help him get ready for bed!',
        },
      },
      // ── Scene 2 ───────────────────────────────────────────────────────────
      {
        stageKey: 'scene2',
        imageKey: 'learning',
        text: `Arjun decides to get ready for bed.\n\nBut he wants to make sure he doesn't forget anything!\n\nCan you help him put his bedtime routine in order?\n\nNote: brushing teeth and changing clothes can happen in either order.`,
        interaction: {
          type: 'arrange-steps',
          steps: [
            'Put away toys and finish playing.',
            'Brush your teeth.',
            'Change into comfortable night clothes.',
            'Get into bed.',
            'Switch off the lights and settle down to sleep.',
          ],
          // Primary correct order
          correctOrder: [0, 1, 2, 3, 4],
          // Acceptable alternative: brush and change swapped (steps 1 and 2)
          acceptableOrders: [
            [0, 1, 2, 3, 4],
            [0, 2, 1, 3, 4],
          ],
          correctFeedback: 'Fantastic work! 🎉\n\nArjun is now ready for a peaceful night\'s sleep!',
          incorrectFeedback: 'Nice try! Let\'s learn together. 😊\n\nAlmost! Think about what you usually do before going to bed.',
        },
      },
      // ── Scene 3 ───────────────────────────────────────────────────────────
      {
        stageKey: 'scene3',
        imageKey: 'resolution',
        text: `Arjun has finished his bedtime routine.\n\nHe gets comfortable in his bed.\n\nHis room is peaceful, and the moon shines through the window.\n\n"Good night, everyone!" says Arjun.\n\nHe closes his eyes and gets ready for a new adventure tomorrow!`,
        interaction: {
          type: 'select-all',
          question: 'Which habits can help us get ready for bedtime? Select all correct answers.',
          options: [
            'Going to bed at a regular time.',
            'Playing games on a screen until very late.',
            'Following a relaxing bedtime routine.',
            'Getting enough sleep.',
          ],
          correctIndices: [0, 2, 3],
          correctFeedback: 'Awesome! You got it right! 🎉\n\nExcellent! A regular bedtime, relaxing routine and enough sleep help us feel rested.',
          incorrectFeedback: 'Nice try! Let\'s learn together. 😊\n\nAvoid staying up late with screens. A relaxing routine is a better choice.',
        },
      },
      // ── Completion ────────────────────────────────────────────────────────
      {
        stageKey: 'completion',
        imageKey: 'resolution',
        text: `You helped Arjun discover the importance of a good bedtime routine!\n\nRemember, a good night's sleep helps us feel rested and ready for a new day.`,
        interaction: null,
      },
    ],
  },

  // ══════════════════════════════════════════════════════════════════════════
  // INTERACTIVE STORY 4: Meera Drinks Up! (type: 'interactive')
  // Character folder: src/assets/stories/meera/
  // ══════════════════════════════════════════════════════════════════════════
  {
    id: 'meera-drinks-up',
    type: 'interactive',
    character: 'meera',
    title: 'Meera Drinks Up!',
    emoji: '💧',
    description: 'Help Meera remember to drink water and discover why it matters.',
    ageRange: '6–10',
    moral: '💧 Remember to drink water regularly throughout the day.',
    color: 'bg-sky-100 border-sky-300',
    xpReward: 20,
    scenes: [
      // ── Welcome ───────────────────────────────────────────────────────────
      {
        stageKey: 'welcome',
        imageKey: 'opening',
        text: `Meet Meera!\n\nMeera loves playing outside with her friends.\n\nToday, she played football, ran around the garden and had lots of fun!\n\nShe was so busy playing that she forgot to take a water break.\n\nAfter some time, she noticed her water bottle sitting untouched.\n\n"Oh! I haven't had any water!" says Meera.\n\nCan you help her remember an important healthy habit?`,
        interaction: null,
      },
      // ── Scene 1 ───────────────────────────────────────────────────────────
      {
        stageKey: 'scene1',
        imageKey: 'opening',
        text: `Meera's mouth feels dry. She's starting to feel a little tired.`,
        interaction: {
          type: 'single-choice',
          question: 'What should Meera do?',
          options: [
            'Ignore her water bottle and continue playing.',
            'Take a break and drink some water.',
            'Drink only sugary soft drinks.',
          ],
          correctIndex: 1,
          correctFeedback: 'Awesome! You got it right! 🎉\n\nThat\'s right! Drinking water regularly helps our bodies stay hydrated.',
          incorrectFeedback: 'Nice try! Let\'s learn together. 😊\n\nWater is important, especially when we\'ve been playing and moving around.',
        },
      },
      // ── Scene 2 ───────────────────────────────────────────────────────────
      {
        stageKey: 'scene2',
        imageKey: 'learning',
        text: `Meera takes her water bottle and enjoys a refreshing drink.\n\n"That feels great!" she says.\n\nBut Meera wonders... "When should I remember to drink water?"\n\nLet's help her identify some good habits!`,
        interaction: {
          type: 'select-all',
          question: 'Select all the healthy water habits.',
          options: [
            'Drinking water throughout the day.',
            'Taking water breaks after playing.',
            'Waiting until you feel extremely thirsty every time.',
            'Carrying a reusable water bottle when going out.',
          ],
          correctIndices: [0, 1, 3],
          correctFeedback: 'Fantastic work! 🎉\n\nRemembering water breaks and carrying a water bottle are helpful habits.',
          incorrectFeedback: 'Nice try! Let\'s learn together. 😊\n\nTry choosing habits that help you remember to drink water regularly.',
        },
      },
      // ── Scene 3 ───────────────────────────────────────────────────────────
      {
        stageKey: 'scene3',
        imageKey: 'resolution',
        text: `Meera has learned an important lesson.\n\nShe decides to keep her water bottle nearby.\n\nNow, whenever she goes to school or plays outside, she remembers to take water breaks.\n\n"From today, my water bottle is my best buddy!" she says.\n\nBut before we finish, let's test what you've learned!`,
        interaction: {
          type: 'single-choice',
          question: 'Which of these statements about water is correct?',
          options: [
            'Our bodies need water to work properly.',
            'Water is only needed during summer.',
            'We should never drink water while playing.',
          ],
          correctIndex: 0,
          correctFeedback: 'Awesome! You got it right! 🎉\n\nWonderful! Our bodies need water every day, not just during summer.',
          incorrectFeedback: 'Nice try! Let\'s learn together. 😊\n\nOur bodies need water every day to stay hydrated and function properly.',
        },
      },
      // ── Completion ────────────────────────────────────────────────────────
      {
        stageKey: 'completion',
        imageKey: 'resolution',
        text: `You helped Meera become a Water Buddy!\n\nRemember to drink water regularly throughout the day.`,
        interaction: null,
      },
    ],
  },

];

export default kidsStories;
