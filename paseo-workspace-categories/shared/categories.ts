import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

const category = z.object({ id: z.string().min(1), name: z.string().trim().min(1) });
export type Category = z.infer<typeof category>;

export const categorySettings = defineSettings({
  id: "categories",
  scope: "host",
  version: 1,
  schema: z.object({
    categories: z.array(category).default([]),
    projectCategories: z.record(z.string(), category.shape.id).default({}),
    uncategorizedName: category.shape.name.default("未分類"),
  }),
});

export type CategoryValues = z.infer<typeof categorySettings.schema>;
