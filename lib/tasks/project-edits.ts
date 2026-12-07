import { z } from "zod";

export const projectBudgetEditSchema = z.object({
  currencyCode: z.string().regex(/^[A-Z]{3}$/).nullable(),
  expected: z.object({
    amount: z.string().nullable(),
    amountValue: z.number().nullable(),
    currencyCode: z.string().nullable(),
  }).strict(),
}).strict();

export type ProjectBudgetEdit = z.infer<typeof projectBudgetEditSchema>;

export const addProjectTaskSchema = z.object({
  action: z.literal("add_project_task"),
  projectId: z.string().uuid(),
  task: z.string().trim().min(1).max(500),
  deadline: z.string().trim().max(200).optional(),
}).strict();
