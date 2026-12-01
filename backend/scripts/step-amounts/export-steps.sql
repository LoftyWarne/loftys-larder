-- Read-only export of every method step that mentions a number or an amount
-- word, with the ingredients tagged on that step and the recipe's ingredient
-- totals. Run with psql -At and redirect to a file; it prints one JSON array.
SELECT coalesce(json_agg(step ORDER BY step.recipe_id, step.step_number), '[]')
FROM (
  SELECT m.id,
         m.recipe_id,
         m.step_number,
         m.instruction,
         coalesce(
           (SELECT json_agg(json_build_object(
                     'name', i.name,
                     'quantity', mi.quantity,
                     'unit', u.name) ORDER BY i.name)
            FROM recipe_method_ingredients mi
            JOIN ingredients i ON i.id = mi.ingredient_id
            JOIN units_of_measurement u ON u.id = i.default_unit_id
            WHERE mi.method_step_id = m.id),
           '[]') AS ingredients,
         coalesce(
           (SELECT json_agg(json_build_object(
                     'name', t.name,
                     'quantity', t.quantity,
                     'unit', t.unit) ORDER BY t.name)
            FROM (SELECT i.name, sum(ri.quantity) AS quantity, u.name AS unit
                  FROM recipe_ingredients ri
                  JOIN ingredients i ON i.id = ri.ingredient_id
                  JOIN units_of_measurement u ON u.id = i.default_unit_id
                  WHERE ri.recipe_id = m.recipe_id
                  GROUP BY i.name, u.name) AS t),
           '[]') AS recipe_ingredients
  FROM recipe_method m
  WHERE m.instruction ~ '[0-9½¼¾⅓⅔⅛]'
     OR m.instruction ~* '\m(half|halves|third|thirds|quarter|quarters|tins?|cans?|jars?|packs?|packets?|bunch(es)?|handfuls?|mugfuls?|cupfuls?|spoonfuls?|one|two|three|four|five|six|seven|eight|nine|ten|dozen|couple|pair)\M'
) AS step;
