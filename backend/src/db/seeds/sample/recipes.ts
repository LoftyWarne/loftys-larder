import type { PREPARATION_TYPES } from '../reference.ts';

type Prep = (typeof PREPARATION_TYPES)[number];

export interface SampleLine {
  ingredient: string;
  quantity: number;
  prep?: Prep;
  isOptional?: boolean;
}

export interface SampleStep {
  instruction: string;
  // Ingredients the step uses. A missing quantity means "not stated".
  uses?: readonly (string | { ingredient: string; quantity: number })[];
  tip?: string;
  safetyNote?: string;
  prepAhead?: 'optional' | 'required';
}

export interface SampleRecipe {
  name: string;
  description?: string;
  servings: number;
  // Active and total minutes.
  times?: readonly [number, number];
  // The picture's background colour. No colour means no picture.
  colour?: string;
  source?: { name: string; url?: string; detail?: string };
  // Calories, then grams of protein, carbs, fat, saturated fat, fibre, sugar
  // and salt.
  nutrition?: readonly [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  nutritionIsEstimated?: boolean;
  isBase?: boolean;
  // The base this is a variation of. It has to come earlier in the list.
  baseRecipe?: string;
  isDeleted?: boolean;
  tags?: readonly string[];
  health?: {
    score: number;
    summary: string;
    suggestion?: string;
    isStale?: boolean;
  };
  // One per household member, in the order they joined.
  ratings?: readonly number[];
  lines: readonly SampleLine[];
  method: readonly SampleStep[];
}

function line(ingredient: string, quantity: number, prep?: Prep): SampleLine {
  return { ingredient, quantity, ...(prep && { prep }) };
}

function optional(ingredient: string, quantity: number): SampleLine {
  return { ingredient, quantity, isOptional: true };
}

const WEEKNIGHTS = { name: 'The Weeknight Table' };
const NOTEBOOK = { name: 'Family notebook' };

export const SAMPLE_RECIPES: readonly SampleRecipe[] = [
  {
    name: 'Tomato Pasta',
    description: 'A weeknight standby with whatever tomatoes are around.',
    servings: 2,
    times: [10, 25],
    colour: 'c2412d',
    nutrition: [480, 14, 80, 13, 2, 7, 9, 0.2],
    tags: ['Quick', 'Vegetarian'],
    health: {
      score: 7,
      summary: 'Mostly plants and light on salt, though low in protein.',
      suggestion: 'Stir in a tin of white beans for protein and fibre.',
    },
    ratings: [4, 5],
    lines: [
      line('Penne', 200),
      line('Tomato', 4, 'chopped'),
      line('Garlic', 2, 'minced'),
      line('Olive Oil', 2),
    ],
    method: [
      {
        instruction: 'Boil a pan of salted water and cook the pasta.',
        uses: ['Penne'],
      },
      {
        instruction: 'Warm 1 tbsp of the olive oil and soften the garlic.',
        uses: [{ ingredient: 'Olive Oil', quantity: 1 }, 'Garlic'],
      },
      {
        instruction:
          'Add the chopped tomato and the rest of the oil, reduce, and toss with the drained pasta.',
        uses: ['Tomato', 'Olive Oil'],
        tip: 'Keep a mug of the pasta water to loosen the sauce.',
      },
    ],
  },
  {
    name: 'Roast Chicken with Veg',
    description: 'A simple sheet-pan dinner.',
    servings: 4,
    times: [15, 50],
    colour: 'b7791f',
    source: { ...NOTEBOOK, detail: 'Page 12' },
    nutrition: [410, 34, 28, 18, 6, 6, 9, 0.6],
    tags: ['Family Favourite'],
    health: {
      score: 7,
      summary: 'Plenty of protein with a good share of vegetables.',
      suggestion: 'Swap the butter for olive oil to cut saturated fat.',
    },
    ratings: [5, 4],
    lines: [
      line('Chicken Thigh', 600),
      line('Carrot', 3, 'chopped'),
      line('Potato', 600, 'chopped'),
      line('Onion', 1, 'sliced'),
      line('Butter', 20),
    ],
    method: [
      { instruction: 'Heat the oven to 200°C.' },
      {
        instruction:
          'Toss the carrots, potatoes and onion in half the butter and roast for 15 minutes.',
        uses: [
          'Carrot',
          'Potato',
          'Onion',
          { ingredient: 'Butter', quantity: 10 },
        ],
      },
      {
        instruction:
          'Add the chicken thighs, dot with the remaining butter and roast for about 25 minutes.',
        uses: ['Chicken Thigh', 'Butter'],
        safetyNote: 'Check the juices run clear before serving.',
      },
    ],
  },
  {
    name: 'Beef Chilli',
    description:
      'A big pot that freezes well. Serve it a different way each time.',
    servings: 6,
    times: [25, 90],
    colour: '8b2e16',
    source: NOTEBOOK,
    nutrition: [360, 28, 24, 16, 6, 9, 9, 0.9],
    isBase: true,
    tags: ['Batch Cook', 'Freezer Friendly'],
    health: {
      score: 7,
      summary: 'High in protein and fibre, with some saturated fat.',
      suggestion: 'Replace half the mince with extra beans.',
    },
    ratings: [5, 5],
    lines: [
      line('Beef Mince', 750),
      line('Onion', 2, 'diced'),
      line('Red Pepper', 2, 'diced'),
      line('Garlic', 3, 'minced'),
      line('Kidney Beans', 480, 'drained'),
      line('Chopped Tomatoes', 800),
      line('Ground Cumin', 2),
      line('Smoked Paprika', 2),
      line('Olive Oil', 1),
    ],
    method: [
      {
        instruction: 'Brown the mince in the oil in two batches.',
        uses: ['Beef Mince', 'Olive Oil'],
      },
      {
        instruction:
          'Soften the onions, peppers and garlic, then stir in the spices for a minute.',
        uses: [
          'Onion',
          'Red Pepper',
          'Garlic',
          'Ground Cumin',
          'Smoked Paprika',
        ],
      },
      {
        instruction: 'Add the tomatoes and simmer for 45 minutes.',
        uses: ['Chopped Tomatoes'],
      },
      {
        instruction: 'Stir in the beans and cook for 10 more minutes.',
        uses: ['Kidney Beans'],
        tip: 'Tastes better the next day.',
      },
    ],
  },
  {
    name: 'Chilli Jacket Potatoes',
    description: 'Crisp potatoes with chilli from the freezer.',
    servings: 2,
    times: [10, 75],
    baseRecipe: 'Beef Chilli',
    tags: ['Family Favourite'],
    health: {
      score: 7,
      summary: 'Filling and high in fibre, with the cheese adding some fat.',
    },
    lines: [
      line('Baking Potato', 2),
      line('Cheddar', 60, 'grated'),
      optional('Greek Yoghurt', 60),
    ],
    method: [
      {
        instruction: 'Bake the potatoes at 200°C for about an hour.',
        uses: ['Baking Potato'],
      },
      {
        instruction: 'Warm the chilli through and pile it on with the cheese.',
        uses: ['Cheddar', 'Greek Yoghurt'],
        safetyNote: 'Reheat until piping hot all the way through.',
      },
    ],
  },
  {
    name: 'Chilli Burrito Bowls',
    servings: 4,
    times: [15, 30],
    baseRecipe: 'Beef Chilli',
    tags: ['Quick'],
    lines: [
      line('Basmati Rice', 300),
      line('Avocado', 2, 'sliced'),
      line('Lime', 1),
      line('Coriander', 20, 'chopped'),
    ],
    method: [
      { instruction: 'Cook the rice.', uses: ['Basmati Rice'] },
      {
        instruction: 'Top with warm chilli, avocado, lime and coriander.',
        uses: ['Avocado', 'Lime', 'Coriander'],
      },
    ],
  },
  {
    name: 'Bolognese Sauce',
    description: 'Slow-cooked sauce to make ahead.',
    servings: 6,
    times: [25, 120],
    colour: '9b2c2c',
    nutrition: [290, 24, 12, 16, 6, 4, 8, 0.7],
    nutritionIsEstimated: true,
    isBase: true,
    tags: ['Batch Cook', 'Freezer Friendly'],
    health: {
      score: 6,
      summary: 'Good protein, but the bacon adds salt and saturated fat.',
      suggestion: 'Leave out the bacon and add mushrooms.',
      isStale: true,
    },
    lines: [
      line('Beef Mince', 500),
      line('Smoked Bacon', 100, 'diced'),
      line('Onion', 1, 'diced'),
      line('Carrot', 2, 'diced'),
      line('Celery', 2, 'diced'),
      line('Chopped Tomatoes', 800),
      line('Milk', 150),
    ],
    method: [
      {
        instruction: 'Fry the bacon, then brown the mince in its fat.',
        uses: ['Smoked Bacon', 'Beef Mince'],
      },
      {
        instruction: 'Add the vegetables and soften for 10 minutes.',
        uses: ['Onion', 'Carrot', 'Celery'],
      },
      {
        instruction: 'Pour in the milk and tomatoes and simmer for 90 minutes.',
        uses: ['Milk', 'Chopped Tomatoes'],
      },
    ],
  },
  {
    name: 'Spaghetti Bolognese',
    servings: 2,
    times: [5, 15],
    colour: 'a63d2f',
    baseRecipe: 'Bolognese Sauce',
    tags: ['Quick', 'Family Favourite'],
    health: {
      score: 6,
      summary: 'Balanced, though a little heavy on refined carbohydrates.',
      suggestion: 'Use wholewheat spaghetti.',
    },
    ratings: [5],
    lines: [line('Spaghetti', 200), line('Parmesan', 30, 'grated')],
    method: [
      { instruction: 'Cook the spaghetti.', uses: ['Spaghetti'] },
      {
        instruction: 'Toss with the hot sauce and finish with Parmesan.',
        uses: ['Parmesan'],
      },
    ],
  },
  {
    name: 'Carrot and Lentil Soup',
    description: 'Cheap, quick and good for lunches.',
    servings: 4,
    times: [15, 40],
    colour: 'd9731a',
    nutrition: [230, 12, 38, 4, 1, 9, 11, 0.5],
    tags: ['Vegetarian', 'Batch Cook', 'Freezer Friendly'],
    health: {
      score: 9,
      summary: 'High in fibre and plants, and low in fat and salt.',
    },
    ratings: [4],
    lines: [
      line('Carrot', 6, 'chopped'),
      line('Onion', 1, 'chopped'),
      line('Red Lentils', 150),
      line('Ground Cumin', 1),
      line('Olive Oil', 1),
    ],
    method: [
      {
        instruction: 'Soften the onion in the oil with the cumin.',
        uses: ['Onion', 'Olive Oil', 'Ground Cumin'],
      },
      {
        instruction:
          'Add the carrots, lentils and 1.2 litres of water. Simmer for 25 minutes.',
        uses: ['Carrot', 'Red Lentils'],
      },
      { instruction: 'Blend until smooth.' },
    ],
  },
  {
    name: 'Thai Green Chicken Curry',
    description: 'Fragrant and fast. Go easy on the paste for guests.',
    servings: 4,
    times: [20, 35],
    colour: '5a7d2a',
    source: { ...WEEKNIGHTS, url: 'https://example.com/green-curry' },
    nutrition: [590, 33, 58, 25, 16, 5, 7, 1.6],
    tags: ['Quick', 'Spicy'],
    health: {
      score: 5,
      summary: 'Good protein, but the coconut milk is high in saturated fat.',
      suggestion: 'Use half the coconut milk and top up with stock.',
    },
    ratings: [5, 4],
    lines: [
      line('Chicken Thigh', 500, 'sliced'),
      line('Curry Paste', 3),
      line('Coconut Milk', 400),
      line('Red Pepper', 1, 'sliced'),
      line('Courgette', 1, 'sliced'),
      line('Basmati Rice', 300),
      line('Lime', 1),
      optional('Coriander', 15),
    ],
    method: [
      {
        instruction: 'Slice the chicken and vegetables.',
        uses: ['Chicken Thigh', 'Red Pepper', 'Courgette'],
        prepAhead: 'optional',
        safetyNote: 'Use a separate board for the raw chicken.',
      },
      { instruction: 'Put the rice on to cook.', uses: ['Basmati Rice'] },
      {
        instruction:
          'Fry the paste for a minute, add the chicken and cook until sealed.',
        uses: ['Curry Paste', 'Chicken Thigh'],
      },
      {
        instruction:
          'Pour in the coconut milk, add the vegetables and simmer for 12 minutes.',
        uses: ['Coconut Milk', 'Red Pepper', 'Courgette'],
      },
      {
        instruction: 'Finish with lime juice and coriander.',
        uses: ['Lime', 'Coriander'],
      },
    ],
  },
  {
    name: 'Cheese and Tomato Toastie',
    servings: 2,
    times: [5, 10],
    nutrition: [440, 19, 40, 22, 13, 3, 5, 1.7],
    tags: ['Quick', 'Vegetarian', 'Lunch'],
    health: {
      score: 4,
      summary: 'High in saturated fat and salt for a light meal.',
      suggestion: 'Use less cheese and add a side salad.',
    },
    lines: [
      line('Sourdough Bread', 4),
      line('Cheddar', 120, 'sliced'),
      line('Tomato', 1, 'sliced'),
      line('Butter', 20),
    ],
    method: [
      {
        instruction: 'Butter the bread and fill it with cheese and tomato.',
        uses: ['Sourdough Bread', 'Butter', 'Cheddar', 'Tomato'],
      },
      { instruction: 'Fry on both sides until golden.' },
    ],
  },
  {
    name: 'Fish Pie',
    description: 'Creamy cod and peas under mashed potato.',
    servings: 4,
    times: [35, 75],
    colour: '4a7a96',
    source: { ...NOTEBOOK, detail: 'Page 31' },
    nutrition: [520, 32, 52, 20, 11, 6, 8, 1.1],
    tags: ['Family Favourite', 'Freezer Friendly'],
    health: {
      score: 6,
      summary: 'Lean fish and peas, with a rich sauce.',
      suggestion: 'Leave half the potato skins on for fibre.',
    },
    ratings: [3, 5],
    lines: [
      line('Cod Fillet', 500, 'chopped'),
      line('Potato', 900, 'chopped'),
      line('Frozen Peas', 150),
      line('Milk', 500),
      line('Butter', 60),
      line('Plain Flour', 40),
    ],
    method: [
      { instruction: 'Boil and mash the potatoes.', uses: ['Potato'] },
      {
        instruction: 'Make a white sauce with the butter, flour and milk.',
        uses: ['Butter', 'Plain Flour', 'Milk'],
      },
      {
        instruction:
          'Fold in the fish and peas, top with the mash and bake for 35 minutes at 190°C.',
        uses: ['Cod Fillet', 'Frozen Peas'],
      },
    ],
  },
  {
    name: 'Salmon Noodle Stir-Fry',
    servings: 2,
    times: [15, 20],
    colour: 'd0665a',
    nutrition: [560, 36, 58, 20, 4, 6, 9, 2.1],
    tags: ['Quick'],
    health: {
      score: 7,
      summary: 'Oily fish and vegetables, though the soy adds salt.',
      suggestion: 'Use reduced-salt soy sauce.',
    },
    ratings: [4, 3],
    lines: [
      line('Salmon Fillet', 2),
      line('Egg Noodles', 150),
      line('Broccoli', 1, 'chopped'),
      line('Ginger', 15, 'grated'),
      line('Garlic', 2, 'sliced'),
      line('Soy Sauce', 3),
    ],
    method: [
      { instruction: 'Cook the noodles and drain.', uses: ['Egg Noodles'] },
      {
        instruction: 'Fry the salmon skin side down for 6 minutes. Set aside.',
        uses: ['Salmon Fillet'],
      },
      {
        instruction:
          'Stir-fry the broccoli, ginger and garlic, then toss everything with the soy.',
        uses: ['Broccoli', 'Ginger', 'Garlic', 'Soy Sauce'],
      },
    ],
  },
  {
    name: 'Spinach and Chickpea Curry',
    description: 'A storecupboard curry that takes half an hour.',
    servings: 4,
    times: [10, 30],
    colour: '6b7f1e',
    nutrition: [380, 13, 42, 17, 11, 11, 8, 0.8],
    tags: ['Vegetarian', 'Quick', 'Spicy'],
    health: {
      score: 8,
      summary: 'Full of fibre and plants, with some saturated fat.',
    },
    lines: [
      line('Chickpeas', 480, 'drained'),
      line('Spinach', 200),
      line('Onion', 1, 'sliced'),
      line('Curry Paste', 2),
      line('Coconut Milk', 200),
      line('Chopped Tomatoes', 400),
    ],
    method: [
      {
        instruction: 'Soften the onion and fry the paste for a minute.',
        uses: ['Onion', 'Curry Paste'],
      },
      {
        instruction:
          'Add the tomatoes, coconut milk and chickpeas. Simmer for 15 minutes.',
        uses: ['Chopped Tomatoes', 'Coconut Milk', 'Chickpeas'],
      },
      { instruction: 'Wilt in the spinach.', uses: ['Spinach'] },
    ],
  },
  {
    name: 'Sausage Traybake',
    servings: 4,
    times: [10, 50],
    colour: 'a8551e',
    tags: ['Family Favourite'],
    health: {
      score: 4,
      summary: 'The sausages make this salty and high in saturated fat.',
      suggestion: 'Use half the sausages and add a tin of beans.',
    },
    lines: [
      line('Sausage', 8),
      line('Potato', 800, 'chopped'),
      line('Red Onion', 2, 'sliced'),
      line('Red Pepper', 2, 'sliced'),
      line('Olive Oil', 2),
    ],
    method: [
      {
        instruction: 'Toss everything in a large tray with the oil.',
        uses: ['Sausage', 'Potato', 'Red Onion', 'Red Pepper', 'Olive Oil'],
      },
      { instruction: 'Roast at 200°C for 40 minutes, turning once.' },
    ],
  },
  {
    name: 'Mushroom Risotto',
    servings: 3,
    times: [35, 40],
    tags: ['Vegetarian'],
    health: {
      score: 5,
      summary: 'Mostly refined carbohydrate, with butter and cheese.',
      isStale: true,
    },
    lines: [
      line('Mushroom', 300, 'sliced'),
      line('Basmati Rice', 250),
      line('Onion', 1, 'diced'),
      line('Parmesan', 50, 'grated'),
      line('Butter', 30),
    ],
    method: [
      {
        instruction: 'Fry the mushrooms in half the butter and set aside.',
        uses: ['Mushroom', { ingredient: 'Butter', quantity: 15 }],
      },
      {
        instruction:
          'Soften the onion, stir in the rice, then add stock slowly.',
        uses: ['Onion', 'Basmati Rice'],
      },
      {
        instruction:
          'Stir in the mushrooms, Parmesan and the last of the butter.',
        uses: ['Parmesan', 'Butter'],
      },
    ],
  },
  {
    name: 'Chicken Fajitas',
    servings: 4,
    times: [20, 30],
    colour: 'c9581a',
    source: WEEKNIGHTS,
    nutrition: [510, 34, 48, 19, 4, 7, 7, 1.4],
    tags: ['Quick', 'Spicy', 'Family Favourite'],
    health: {
      score: 7,
      summary: 'Lean and colourful, with plenty of vegetables.',
    },
    ratings: [5, 5],
    lines: [
      line('Chicken Thigh', 500, 'sliced'),
      line('Red Pepper', 2, 'sliced'),
      line('Red Onion', 1, 'sliced'),
      line('Smoked Paprika', 2),
      line('Tortilla Wrap', 8),
      line('Lime', 1),
      optional('Avocado', 1),
    ],
    method: [
      {
        instruction: 'Marinate the chicken in the paprika and lime overnight.',
        uses: ['Chicken Thigh', 'Smoked Paprika', 'Lime'],
        prepAhead: 'required',
      },
      {
        instruction: 'Fry over a high heat with the peppers and onion.',
        uses: ['Red Pepper', 'Red Onion'],
      },
      {
        instruction: 'Serve in warm wraps with sliced avocado.',
        uses: ['Tortilla Wrap', 'Avocado'],
      },
    ],
  },
  {
    name: 'Greek Salad',
    servings: 2,
    times: [10, 10],
    colour: '3d8b6e',
    nutrition: [320, 11, 14, 25, 9, 5, 10, 1.3],
    tags: ['Quick', 'Vegetarian', 'Lunch'],
    health: { score: 8, summary: 'Fresh vegetables with healthy fats.' },
    lines: [
      line('Tomato', 4, 'chopped'),
      line('Red Onion', 0.5, 'sliced'),
      line('Feta', 100, 'diced'),
      line('Olive Oil', 2),
      line('Lemon', 0.5),
    ],
    method: [
      {
        instruction:
          'Toss the vegetables with the oil and lemon. Top with feta.',
        uses: ['Tomato', 'Red Onion', 'Olive Oil', 'Lemon', 'Feta'],
      },
    ],
  },
  {
    name: 'Bacon and Pea Pasta',
    servings: 2,
    times: [10, 20],
    tags: ['Quick'],
    health: {
      score: 5,
      summary: 'Quick and filling, but salty.',
      suggestion: 'Halve the bacon and double the peas.',
    },
    lines: [
      line('Penne', 200),
      line('Smoked Bacon', 120, 'diced'),
      line('Frozen Peas', 150),
      line('Parmesan', 30, 'grated'),
    ],
    method: [
      {
        instruction: 'Cook the pasta, adding the peas for the last 2 minutes.',
        uses: ['Penne', 'Frozen Peas'],
      },
      {
        instruction: 'Crisp the bacon and toss it all with the Parmesan.',
        uses: ['Smoked Bacon', 'Parmesan'],
      },
    ],
  },
  {
    name: 'Red Lentil Dal',
    servings: 4,
    times: [10, 35],
    colour: 'c98a12',
    nutrition: [310, 17, 46, 7, 1, 10, 6, 0.4],
    tags: ['Vegetarian', 'Freezer Friendly'],
    health: { score: 9, summary: 'High in fibre and plant protein.' },
    ratings: [4, 4],
    lines: [
      line('Red Lentils', 300),
      line('Onion', 1, 'diced'),
      line('Garlic', 3, 'minced'),
      line('Ginger', 20, 'grated'),
      line('Ground Cumin', 2),
      line('Tomato', 2, 'chopped'),
    ],
    method: [
      {
        instruction: 'Fry the onion, garlic, ginger and cumin.',
        uses: ['Onion', 'Garlic', 'Ginger', 'Ground Cumin'],
      },
      {
        instruction: 'Add the lentils, tomatoes and 1 litre of water. Simmer.',
        uses: ['Red Lentils', 'Tomato'],
      },
    ],
  },
  {
    name: 'Baked Cod with Lemon Potatoes',
    servings: 2,
    times: [15, 45],
    nutrition: [420, 35, 46, 11, 2, 5, 3, 0.5],
    health: { score: 8, summary: 'Lean fish with simple, unprocessed sides.' },
    lines: [
      line('Cod Fillet', 300),
      line('Potato', 500, 'sliced'),
      line('Lemon', 1),
      line('Olive Oil', 2),
    ],
    method: [
      {
        instruction:
          'Roast the potatoes with the oil and lemon for 30 minutes.',
        uses: ['Potato', 'Olive Oil', 'Lemon'],
      },
      {
        instruction: 'Sit the cod on top and bake for 12 more minutes.',
        uses: ['Cod Fillet'],
      },
    ],
  },
  {
    name: 'Spinach Omelette',
    servings: 1,
    times: [10, 10],
    tags: ['Quick', 'Vegetarian', 'Lunch'],
    health: { score: 8, summary: 'High in protein with a serving of greens.' },
    lines: [
      line('Egg', 3),
      line('Spinach', 60),
      line('Cheddar', 30, 'grated'),
      line('Butter', 10),
    ],
    method: [
      {
        instruction: 'Wilt the spinach in the butter.',
        uses: ['Spinach', 'Butter'],
      },
      {
        instruction: 'Add the beaten eggs, scatter with cheese and fold.',
        uses: ['Egg', 'Cheddar'],
      },
    ],
  },
  {
    name: 'Vegetable Fried Rice',
    servings: 3,
    times: [15, 20],
    colour: 'd1a01f',
    tags: ['Quick', 'Vegetarian'],
    health: { score: 6, summary: 'A decent mix, with salt from the soy.' },
    lines: [
      line('Basmati Rice', 250),
      line('Egg', 2),
      line('Frozen Peas', 100),
      line('Carrot', 1, 'diced'),
      line('Soy Sauce', 3),
    ],
    method: [
      {
        instruction: 'Cook the rice and cool it completely.',
        uses: ['Basmati Rice'],
        prepAhead: 'required',
        safetyNote: 'Chill cooked rice within an hour.',
      },
      {
        instruction:
          'Fry the carrot and peas, scramble in the eggs, add the rice.',
        uses: ['Carrot', 'Frozen Peas', 'Egg'],
      },
      { instruction: 'Season with the soy.', uses: ['Soy Sauce'] },
    ],
  },
  {
    name: 'Slow-Roasted Tomato, Red Pepper and Smoked Paprika Soup with Garlic Sourdough Croutons',
    description:
      'A long name on purpose, for the places a card or a slot has to cut it short.',
    servings: 4,
    times: [20, 95],
    colour: 'b5341f',
    tags: ['Vegetarian', 'Freezer Friendly', 'Lunch'],
    health: { score: 8, summary: 'Mostly vegetables, with little fat.' },
    lines: [
      line('Tomato', 10, 'chopped'),
      line('Red Pepper', 3, 'chopped'),
      line('Smoked Paprika', 2),
      line('Garlic', 4),
      line('Sourdough Bread', 2, 'diced'),
      line('Olive Oil', 3),
    ],
    method: [
      {
        instruction:
          'Roast the vegetables and garlic with the paprika for an hour.',
        uses: ['Tomato', 'Red Pepper', 'Garlic', 'Smoked Paprika'],
      },
      { instruction: 'Blend with 500 ml of water and reheat.' },
      {
        instruction: 'Fry the bread in the oil and scatter on top.',
        uses: ['Sourdough Bread', 'Olive Oil'],
      },
    ],
  },
  {
    name: 'Chicken Noodle Soup',
    servings: 4,
    times: [15, 45],
    nutrition: [340, 28, 34, 10, 3, 4, 5, 1.2],
    health: { score: 7, summary: 'Light, with a good amount of protein.' },
    lines: [
      line('Chicken Thigh', 400),
      line('Egg Noodles', 200),
      line('Carrot', 2, 'sliced'),
      line('Celery', 2, 'sliced'),
      line('Onion', 1, 'chopped'),
    ],
    method: [
      {
        instruction: 'Simmer the chicken with the vegetables for 30 minutes.',
        uses: ['Chicken Thigh', 'Carrot', 'Celery', 'Onion'],
      },
      {
        instruction:
          'Shred the chicken, add the noodles and cook until tender.',
        uses: ['Egg Noodles'],
      },
    ],
  },
  {
    name: 'Courgette Fritters',
    servings: 2,
    times: [20, 25],
    colour: '7d9440',
    tags: ['Vegetarian', 'Lunch'],
    lines: [
      line('Courgette', 2, 'grated'),
      line('Egg', 1),
      line('Plain Flour', 60),
      line('Feta', 80),
      line('Greek Yoghurt', 80),
    ],
    method: [
      {
        instruction:
          'Squeeze the courgette dry and mix with the egg, flour and feta.',
        uses: ['Courgette', 'Egg', 'Plain Flour', 'Feta'],
      },
      {
        instruction: 'Fry spoonfuls until golden. Serve with the yoghurt.',
        uses: ['Greek Yoghurt'],
      },
    ],
  },
  {
    name: 'Shepherdless Pie',
    description: 'Lentils under mash.',
    servings: 6,
    times: [30, 80],
    colour: '85603a',
    tags: ['Vegetarian', 'Batch Cook'],
    health: { score: 8, summary: 'Lots of fibre and little saturated fat.' },
    lines: [
      line('Red Lentils', 300),
      line('Potato', 1000, 'chopped'),
      line('Carrot', 3, 'diced'),
      line('Mushroom', 200, 'chopped'),
      line('Onion', 1, 'diced'),
      line('Butter', 30),
    ],
    method: [
      {
        instruction: 'Boil and mash the potatoes.',
        uses: ['Potato', 'Butter'],
      },
      {
        instruction: 'Cook the vegetables and lentils until thick.',
        uses: ['Onion', 'Carrot', 'Mushroom', 'Red Lentils'],
      },
      { instruction: 'Top with the mash and bake for 30 minutes.' },
    ],
  },
  {
    name: 'Apple Crumble',
    servings: 6,
    times: [20, 60],
    colour: 'b98a4a',
    source: { ...NOTEBOOK, detail: 'Page 58' },
    nutrition: [390, 4, 62, 14, 8, 4, 38, 0.3],
    tags: ['Pudding'],
    health: {
      score: 3,
      summary: 'High in sugar and butter, with a little fibre from the oats.',
      suggestion: 'Halve the sugar and use more oats than flour.',
    },
    ratings: [5, 4],
    lines: [
      line('Apple', 6, 'sliced'),
      line('Plain Flour', 150),
      line('Rolled Oats', 80),
      line('Butter', 100),
      line('Caster Sugar', 120),
    ],
    method: [
      {
        instruction:
          'Rub the butter into the flour, oats and most of the sugar.',
        uses: ['Butter', 'Plain Flour', 'Rolled Oats', 'Caster Sugar'],
      },
      {
        instruction:
          'Scatter over the apples and bake for 40 minutes at 180°C.',
        uses: ['Apple'],
      },
    ],
  },
  {
    name: 'Overnight Oats',
    servings: 1,
    times: [5, 5],
    tags: ['Quick', 'Vegetarian'],
    // Never scored.
    lines: [
      line('Rolled Oats', 50),
      line('Milk', 120),
      line('Greek Yoghurt', 50),
      line('Apple', 1, 'grated'),
    ],
    method: [
      {
        instruction: 'Mix everything and chill overnight.',
        uses: ['Rolled Oats', 'Milk', 'Greek Yoghurt', 'Apple'],
        prepAhead: 'required',
      },
    ],
  },
  {
    // Ingredients but no method, as a half-finished recipe is left.
    name: 'Tomato Wraps',
    servings: 2,
    lines: [line('Tortilla Wrap', 4), line('Tomato', 2), line('Lemon', 0.5)],
    method: [],
  },
  {
    // Saved with only a name and servings.
    name: "Neighbour's Flapjacks",
    servings: 12,
    lines: [],
    method: [],
  },
  {
    // Deleted, but last week's plan still shows it.
    name: 'Tuna Pasta Bake',
    servings: 4,
    times: [15, 45],
    isDeleted: true,
    lines: [
      line('Penne', 350),
      line('Cheddar', 100, 'grated'),
      line('Milk', 300),
    ],
    method: [
      {
        instruction: 'Mix, top with cheese and bake.',
        uses: ['Penne', 'Milk', 'Cheddar'],
      },
    ],
  },
];

export const RELATED_RECIPES: readonly (readonly [string, string])[] = [
  ['Thai Green Chicken Curry', 'Spinach and Chickpea Curry'],
  ['Carrot and Lentil Soup', 'Red Lentil Dal'],
];

// `member` counts household members in the order they joined.
export const RECIPE_COMMENTS: readonly {
  recipe: string;
  member: number;
  comment: string;
}[] = [
  {
    recipe: 'Thai Green Chicken Curry',
    member: 0,
    comment: 'Two spoons of paste is plenty.',
  },
  {
    recipe: 'Thai Green Chicken Curry',
    member: 1,
    comment: 'Green beans work instead of courgette.',
  },
  {
    recipe: 'Beef Chilli',
    member: 0,
    comment: 'Froze in twos. Lasted a month.',
  },
];

// Extra recipes for the `large` household, made from the ones above under
// new names. The variations, the unfinished and the deleted are left out.
const STYLES = ['Smoky', 'Weekend', 'One-Pot', 'Garden', "Grandad's", 'Speedy'];

export function largeLibrary(total: number): SampleRecipe[] {
  const recipes = [...SAMPLE_RECIPES];
  const templates = SAMPLE_RECIPES.filter(
    (recipe) =>
      recipe.baseRecipe === undefined &&
      recipe.isBase !== true &&
      recipe.isDeleted !== true &&
      recipe.method.length > 0,
  );
  for (const style of STYLES) {
    for (const template of templates) {
      if (recipes.length >= total) return recipes;
      recipes.push({ ...template, name: `${style} ${template.name}` });
    }
  }
  return recipes;
}
