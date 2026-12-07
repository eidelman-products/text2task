import { z } from "zod";

const projectSchema = z.object({
  id: z.string(),
  title: z.string(),
  client_id: z.string().nullable(),
  client_name: z.string(),
  status: z.string(),
  is_archived: z.boolean().nullable(),
  amount: z.string().nullable(),
  amount_value: z.number().nullable(),
  currency_code: z.string().nullable(),
  deadline_date: z.string().nullable(),
  deadline_text: z.string().nullable(),
  created_at: z.string(),
});

export const todayMessageSchema = z.object({
  id: z.string(),
  project_id: z.string(),
  author_display_name: z.string().nullable(),
  body: z.string(),
  created_at: z.string(),
});

export const todayActivitySchema = z.object({
  id: z.string(),
  project_id: z.string(),
  event_type: z.string().optional(),
  next_status: z.string().nullable().optional(),
  event_title: z.string(),
  event_summary: z.string().nullable(),
  created_at: z.string(),
});

export const todayDataSchema = z.object({
  projects: z.array(projectSchema).nullable(),
  messages: z.object({ count: z.number().int().nonnegative(), items: z.array(todayMessageSchema) }).nullable(),
  activity: z.array(todayActivitySchema).nullable(),
});

export type TodayProject = z.infer<typeof projectSchema>;
export type TodayData = z.infer<typeof todayDataSchema>;
