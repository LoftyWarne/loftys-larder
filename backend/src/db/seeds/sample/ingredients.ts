import type {
  StapleState,
  StorageLocation,
} from '../../../../../shared/src/index.ts';
import type {
  INGREDIENT_CATEGORIES,
  UNITS_OF_MEASUREMENT,
} from '../reference.ts';

export interface SampleIngredient {
  name: string;
  category: (typeof INGREDIENT_CATEGORIES)[number];
  unit: (typeof UNITS_OF_MEASUREMENT)[number];
  isPlant: boolean;
  shelfLifeDays?: number;
  staple?: { state: StapleState; location: StorageLocation };
}

type Extra = Pick<SampleIngredient, 'shelfLifeDays' | 'staple'>;

function plant(
  name: string,
  category: SampleIngredient['category'],
  unit: SampleIngredient['unit'],
  extra: Extra = {},
): SampleIngredient {
  return { name, category, unit, isPlant: true, ...extra };
}

function other(
  name: string,
  category: SampleIngredient['category'],
  unit: SampleIngredient['unit'],
  extra: Extra = {},
): SampleIngredient {
  return { name, category, unit, isPlant: false, ...extra };
}

export const SAMPLE_INGREDIENTS: readonly SampleIngredient[] = [
  plant('Onion', 'Fruit & Veg', 'piece', { shelfLifeDays: 21 }),
  plant('Red Onion', 'Fruit & Veg', 'piece', { shelfLifeDays: 21 }),
  plant('Garlic', 'Fruit & Veg', 'piece', {
    staple: { state: 'running_low', location: 'pantry' },
  }),
  plant('Ginger', 'Fruit & Veg', 'g', { shelfLifeDays: 21 }),
  plant('Carrot', 'Fruit & Veg', 'piece', { shelfLifeDays: 14 }),
  plant('Celery', 'Fruit & Veg', 'piece', { shelfLifeDays: 10 }),
  plant('Tomato', 'Fruit & Veg', 'piece', { shelfLifeDays: 6 }),
  plant('Red Pepper', 'Fruit & Veg', 'piece', { shelfLifeDays: 7 }),
  plant('Courgette', 'Fruit & Veg', 'piece', { shelfLifeDays: 7 }),
  plant('Mushroom', 'Fruit & Veg', 'g', { shelfLifeDays: 5 }),
  plant('Spinach', 'Fruit & Veg', 'g', { shelfLifeDays: 3 }),
  plant('Broccoli', 'Fruit & Veg', 'piece', { shelfLifeDays: 5 }),
  plant('Potato', 'Fruit & Veg', 'g', { shelfLifeDays: 28 }),
  plant('Baking Potato', 'Fruit & Veg', 'piece', { shelfLifeDays: 28 }),
  plant('Coriander', 'Fruit & Veg', 'g', { shelfLifeDays: 4 }),
  plant('Lemon', 'Fruit & Veg', 'piece', { shelfLifeDays: 21 }),
  plant('Lime', 'Fruit & Veg', 'piece', { shelfLifeDays: 21 }),
  plant('Avocado', 'Fruit & Veg', 'piece', { shelfLifeDays: 4 }),
  plant('Apple', 'Fruit & Veg', 'piece', { shelfLifeDays: 28 }),
  plant('Olive Oil', 'Pantry', 'tbsp', {
    staple: { state: 'in_stock', location: 'pantry' },
  }),
  plant('Soy Sauce', 'Pantry', 'tbsp', {
    staple: { state: 'in_stock', location: 'pantry' },
  }),
  plant('Spaghetti', 'Pantry', 'g'),
  plant('Penne', 'Pantry', 'g'),
  plant('Basmati Rice', 'Pantry', 'g'),
  plant('Egg Noodles', 'Pantry', 'g'),
  plant('Chopped Tomatoes', 'Pantry', 'g'),
  plant('Coconut Milk', 'Pantry', 'ml'),
  plant('Kidney Beans', 'Pantry', 'g'),
  plant('Chickpeas', 'Pantry', 'g'),
  plant('Red Lentils', 'Pantry', 'g'),
  plant('Curry Paste', 'Pantry', 'tbsp'),
  plant('Smoked Paprika', 'Pantry', 'tsp'),
  plant('Ground Cumin', 'Pantry', 'tsp'),
  plant('Rolled Oats', 'Pantry', 'g'),
  plant('Plain Flour', 'Pantry', 'g', {
    staple: { state: 'in_stock', location: 'pantry' },
  }),
  other('Caster Sugar', 'Pantry', 'g'),
  other('Egg', 'Dairy', 'piece', { shelfLifeDays: 21 }),
  other('Butter', 'Dairy', 'g', {
    staple: { state: 'out', location: 'fridge' },
  }),
  other('Milk', 'Dairy', 'ml', { shelfLifeDays: 7 }),
  other('Cheddar', 'Dairy', 'g', { shelfLifeDays: 21 }),
  other('Parmesan', 'Dairy', 'g', { shelfLifeDays: 30 }),
  other('Feta', 'Dairy', 'g', { shelfLifeDays: 14 }),
  other('Greek Yoghurt', 'Dairy', 'g', { shelfLifeDays: 10 }),
  other('Chicken Thigh', 'Meat', 'g', { shelfLifeDays: 2 }),
  other('Beef Mince', 'Meat', 'g', { shelfLifeDays: 2 }),
  other('Sausage', 'Meat', 'piece', { shelfLifeDays: 4 }),
  other('Smoked Bacon', 'Meat', 'g', { shelfLifeDays: 10 }),
  other('Salmon Fillet', 'Fish', 'piece', { shelfLifeDays: 2 }),
  other('Cod Fillet', 'Fish', 'g', { shelfLifeDays: 2 }),
  plant('Frozen Peas', 'Frozen', 'g'),
  plant('Tortilla Wrap', 'Bakery', 'piece', { shelfLifeDays: 7 }),
  plant('Sourdough Bread', 'Bakery', 'piece', { shelfLifeDays: 4 }),
];
