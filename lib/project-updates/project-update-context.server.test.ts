import { expect, it, vi } from "vitest";
import { loadProjectUpdateContext } from "./project-update-context.server";
import { resolveProjectUpdateSenderReview } from "./project-update-sender";

const createClient = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({ createClient }));

it("loads alternate sender identities lazily with the authenticated owner filter and linked active project", async () => {
  const calls: Array<{ table: string; columns: string; filters: Array<[string, string, unknown]> }> = [];
  const from = (table: string) => ({
    select(columns: string) {
      const filters: Array<[string, string, unknown]> = [];
      calls.push({ table, columns, filters });
      const query = {
        eq: (key: string, value: unknown) => { filters.push(["eq", key, value]); return query; },
        is: (key: string, value: unknown) => { filters.push(["is", key, value]); return query; },
        order: () => query,
        limit: () => query,
        single: async () => ({ data: { id: "gym", user_id: "owner", client_id: "urban", title: "Urban Fit Gym",
          client_name: "Urban Fit Gym", contact_name: "Mike", clients: { id: "urban", name: "Urban Fit Gym" } }, error: null }),
        then: (resolve: (value: { error: null; data: unknown[] }) => unknown) => Promise.resolve({ error: null,
          data: table === "clients" ? [{ id: "bakery", name: "Sweet Crumbs", contact_name: "Dana" }] : table === "projects"
            ? [{ id: "brand", client_id: "bakery", title: "Brand assets", client_name: null, contact_name: null }] : [],
        }).then(resolve),
      };
      return query;
    },
  });
  createClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: "owner" } }, error: null }) }, from });
  const result = await loadProjectUpdateContext("gym");
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(await resolveProjectUpdateSenderReview(result, null, "Mike here. Please review the footer.")).toBeNull();
  expect(calls.map(call => call.table)).toEqual(["projects", "tasks"]);
  expect(await resolveProjectUpdateSenderReview(result, null, "Dana here. Please review the footer.")).toMatchObject({
    matchedClient: { name: "Sweet Crumbs", projectTitle: "Brand assets" },
  });
  expect(calls.slice(2)).toEqual([
    { table: "clients", columns: "id, name, contact_name", filters: [["eq", "user_id", "owner"]] },
    { table: "projects", columns: "id, client_id, title, client_name, contact_name",
      filters: [["eq", "user_id", "owner"], ["is", "deleted_at", null]] },
  ]);
});
