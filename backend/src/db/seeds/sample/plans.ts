import type {
  LeftoversSource,
  SlotType,
  StorageLocation,
} from '../../../../../shared/src/index.ts';

export interface SampleDish {
  recipe: string;
  prepared: number;
  eaten: number;
  frozen?: number;
  fromStorage?: number;
}

export interface SampleSlot {
  // Days from today.
  day: number;
  occasion: 'Lunch' | 'Dinner';
  type: SlotType;
  leftoversSource?: LeftoversSource;
  dishes?: readonly SampleDish[];
  guests?: number;
  comment?: string;
  // Who's eating. Everyone, unless it says otherwise.
  diners?: 'everyone' | 'first' | 'nobody';
}

export interface SamplePlan {
  startDay: number;
  endDay: number;
  // In date order. A day and occasion with no entry stays empty.
  slots: readonly SampleSlot[];
}

function cook(
  day: number,
  occasion: SampleSlot['occasion'],
  recipe: string,
  portions = 2,
): SampleSlot {
  return {
    day,
    occasion,
    type: 'recipe',
    dishes: [{ recipe, prepared: portions, eaten: portions }],
  };
}

export const PREVIOUS_PLAN: SamplePlan = {
  startDay: -9,
  endDay: -3,
  slots: [
    cook(-9, 'Lunch', 'Greek Salad'),
    cook(-9, 'Dinner', 'Chicken Fajitas', 4),
    { day: -8, occasion: 'Lunch', type: 'leftovers', leftoversSource: 'other' },
    cook(-8, 'Dinner', 'Tuna Pasta Bake'),
    cook(-7, 'Lunch', 'Spinach Omelette'),
    cook(-7, 'Dinner', 'Salmon Noodle Stir-Fry'),
    { day: -6, occasion: 'Dinner', type: 'takeaway' },
    {
      day: -5,
      occasion: 'Lunch',
      type: 'leftovers',
      leftoversSource: 'takeaway',
    },
    cook(-5, 'Dinner', 'Red Lentil Dal', 4),
    cook(-4, 'Dinner', 'Sausage Traybake'),
    { day: -3, occasion: 'Lunch', type: 'eat_out' },
    cook(-3, 'Dinner', 'Fish Pie', 2),
  ],
};

export const CURRENT_PLAN: SamplePlan = {
  startDay: -2,
  endDay: 4,
  slots: [
    {
      day: -2,
      occasion: 'Lunch',
      type: 'recipe',
      dishes: [{ recipe: 'Carrot and Lentil Soup', prepared: 4, eaten: 2 }],
    },
    cook(-2, 'Dinner', 'Tomato Pasta'),
    {
      day: -1,
      occasion: 'Lunch',
      type: 'leftovers',
      leftoversSource: 'plan_meal',
      dishes: [{ recipe: 'Carrot and Lentil Soup', prepared: 0, eaten: 2 }],
    },
    {
      day: -1,
      occasion: 'Dinner',
      type: 'recipe',
      dishes: [{ recipe: 'Beef Chilli', prepared: 6, eaten: 2, frozen: 4 }],
    },
    cook(0, 'Lunch', 'Cheese and Tomato Toastie'),
    // Two portions more than are eaten, so there's something to store.
    {
      day: 0,
      occasion: 'Dinner',
      type: 'recipe',
      dishes: [{ recipe: 'Thai Green Chicken Curry', prepared: 6, eaten: 4 }],
      guests: 2,
      comment: 'Guests at seven, one doesn’t like it hot',
    },
    { day: 1, occasion: 'Dinner', type: 'takeaway' },
    {
      day: 2,
      occasion: 'Lunch',
      type: 'leftovers',
      leftoversSource: 'storage',
      dishes: [
        {
          recipe: 'Carrot and Lentil Soup',
          prepared: 0,
          eaten: 2,
          fromStorage: 2,
        },
      ],
    },
    // The chilli comes from the freezer.
    {
      day: 2,
      occasion: 'Dinner',
      type: 'recipe',
      dishes: [
        {
          recipe: 'Chilli Jacket Potatoes',
          prepared: 2,
          eaten: 2,
          fromStorage: 2,
        },
      ],
    },
    { day: 3, occasion: 'Lunch', type: 'eat_out', diners: 'first' },
    // Tomorrow's sauce is cooked alongside tonight's dinner.
    {
      day: 3,
      occasion: 'Dinner',
      type: 'recipe',
      dishes: [
        { recipe: 'Roast Chicken with Veg', prepared: 4, eaten: 4 },
        { recipe: 'Bolognese Sauce', prepared: 4, eaten: 0 },
      ],
      guests: 2,
    },
    { day: 4, occasion: 'Lunch', type: 'empty' },
    cook(4, 'Dinner', 'Spaghetti Bolognese'),
  ],
};

// The `large` household's plan: the longest the app allows, with the second
// week full.
export function longPlan(recipes: readonly string[]): SamplePlan {
  const slots = [...CURRENT_PLAN.slots];
  let next = 0;
  for (let day = CURRENT_PLAN.endDay + 1; day <= 11; day++) {
    for (const occasion of ['Lunch', 'Dinner'] as const) {
      const recipe = recipes[next++ % recipes.length];
      if (recipe !== undefined) slots.push(cook(day, occasion, recipe));
    }
  }
  return { startDay: CURRENT_PLAN.startDay, endDay: 11, slots };
}

// The current plan's shopping list, part done. Ticked lines can't be Staples
// or be covered from storage: a tick remembers the whole amount.
export const TICKED = [
  'Carrot',
  'Onion',
  'Chopped Tomatoes',
  'Curry Paste',
  'Kidney Beans',
] as const;
// Ticked, and marked to go into storage.
export const MARKED = ['Cheddar', 'Coconut Milk'] as const;
// Lines that take what they can from storage.
export const COVERED_FROM_STORAGE = ['Chicken Thigh', 'Basmati Rice'] as const;

export interface SampleStock {
  item: { ingredient: string } | { recipe: string };
  location: StorageLocation;
  quantity: number;
  // Days from today.
  added: number;
  useBy?: number;
}

export const SAMPLE_STOCK: readonly SampleStock[] = [
  {
    item: { recipe: 'Carrot and Lentil Soup' },
    location: 'freezer',
    quantity: 3,
    added: -20,
  },
  {
    item: { recipe: 'Shepherdless Pie' },
    location: 'freezer',
    quantity: 4,
    added: -95,
  },
  {
    item: { ingredient: 'Frozen Peas' },
    location: 'freezer',
    quantity: 600,
    added: -30,
  },
  {
    item: { ingredient: 'Salmon Fillet' },
    location: 'freezer',
    quantity: 4,
    added: -12,
  },
  // One past its Use-by, one due today, one due tomorrow, one with time left.
  {
    item: { ingredient: 'Spinach' },
    location: 'fridge',
    quantity: 180,
    added: -4,
    useBy: -1,
  },
  {
    item: { recipe: 'Fish Pie' },
    location: 'fridge',
    quantity: 1,
    added: -3,
    useBy: 0,
  },
  {
    item: { ingredient: 'Chicken Thigh' },
    location: 'fridge',
    quantity: 600,
    added: -1,
    useBy: 1,
  },
  {
    item: { ingredient: 'Feta' },
    location: 'fridge',
    quantity: 150,
    added: -5,
    useBy: 9,
  },
  {
    item: { ingredient: 'Basmati Rice' },
    location: 'pantry',
    quantity: 1000,
    added: -40,
  },
  {
    item: { ingredient: 'Spaghetti' },
    location: 'pantry',
    quantity: 500,
    added: -40,
  },
  {
    item: { ingredient: 'Chickpeas' },
    location: 'pantry',
    quantity: 960,
    added: -60,
  },
];
