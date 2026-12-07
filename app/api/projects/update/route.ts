import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { parseDeadline } from "@/lib/tasks/parse-deadline";
import { parseAmount } from "@/lib/tasks/parse-amount";
import { projectBudgetEditSchema } from "@/lib/tasks/project-edits";
import {
  normalizeEmbeddedRelation,
  type EmbeddedClientRow,
} from "@/lib/supabase/joined-row";

const UpdateProjectSchema = z.object({
  projectId: z.string().uuid(),
  field: z.enum([
    "title",
    "summary",
    "amount",
    "deadline",
    "priority",
    "status",
    "client_name",
    "contact_name",
    "phone",
    "email",
    "notes",
  ]),
  value: z.union([z.string(), z.number(), z.boolean(), z.null()]).optional(),
  budget: projectBudgetEditSchema.optional(),
}).refine(({ field, budget }) => !budget || field === "amount");

function staleBudgetResponse() {
  return NextResponse.json(
    { code: "STALE_PROJECT_BUDGET", error: "The budget changed. Close this editor and reopen it to review the latest budget." },
    { status: 409 },
  );
}

function normalizeText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function parseProjectPriority(value: unknown): "Low" | "Medium" | "High" | null {
  if (typeof value !== "string") return null;

  const priority = value.trim();

  if (priority === "Low" || priority === "Medium" || priority === "High") {
    return priority;
  }

  return null;
}

function normalizeNullableText(value: unknown): string | null {
  const clean = normalizeText(value);
  return clean === "" ? null : clean;
}

function normalizeAmountInput(value: unknown): string | number | null {
  if (value === null || value === undefined) return null;

  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed === "" ? null : trimmed;
  }

  return null;
}

function isDoneStatus(status: unknown) {
  return String(status || "").trim().toLowerCase() === "done";
}

type ReloadedProjectRow = {
  clients: EmbeddedClientRow[] | EmbeddedClientRow | null;
} & Record<string, unknown>;

async function reloadProject({
  supabase,
  projectId,
  userId,
}: {
  supabase: Awaited<ReturnType<typeof createClient>>;
  projectId: string;
  userId: string;
}) {
  const { data, error } = await supabase
    .from("projects")
    .select(
      `
      *,
      clients (
        id,
        name,
        contact_name,
        phone,
        email,
        notes,
        created_at
      )
    `
    )
    .eq("id", projectId)
    .eq("user_id", userId)
    .is("deleted_at", null)
    .single();

  if (error || !data) {
    throw new Error(error?.message || "Failed to reload updated project");
  }

  const projectRow = data as ReloadedProjectRow;
  const project = {
    ...projectRow,
    client: normalizeEmbeddedRelation(projectRow.clients),
  };

  const { clients, ...cleanProject } = project;

  return cleanProject;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = UpdateProjectSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { code: "INVALID_REQUEST", error: "Invalid request body" },
        { status: 400 }
      );
    }

    const { projectId, field, value, budget } = parsed.data;

    const supabase = await createClient();

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();

    if (userError || !user?.id) {
      return NextResponse.json({ code: "UNAUTHORIZED", error: "Unauthorized" }, { status: 401 });
    }

    const { data: existingProject, error: existingProjectError } =
      await supabase
        .from("projects")
        .select(
          `
          id,
          user_id,
          client_id,
          client_name,
          contact_name,
          title,
          summary,
          amount,
          amount_value,
          currency_code,
          deadline_text,
          deadline_date,
          priority,
          priority_source,
          status,
          completed_at,
          deleted_at,
          created_at,
          updated_at
        `
        )
        .eq("id", projectId)
        .eq("user_id", user.id)
        .is("deleted_at", null)
        .single();

    if (existingProjectError || !existingProject) {
      if (existingProjectError?.code !== "PGRST116" && existingProjectError) {
        console.error("Project update lookup failed");
      }
      return NextResponse.json(
        { code: "NOT_FOUND", error: "Project not found" },
        { status: 404 }
      );
    }

    const updateData: Record<string, unknown> = {};
    const nowIso = new Date().toISOString();

    if (field === "title") {
      const title = normalizeText(value);

      if (!title) {
        return NextResponse.json(
          { code: "INVALID_REQUEST", error: "Project title cannot be empty" },
          { status: 400 }
        );
      }

      updateData.title = title;
    }

    if (field === "summary") {
      updateData.summary = normalizeNullableText(value);
    }

    if (field === "amount") {
      const normalizedInput = normalizeAmountInput(value);
      const parsedAmount = parseAmount(normalizedInput);

      if (budget) {
        if (normalizedInput !== null && (!parsedAmount.matched || parsedAmount.currencyCode)) {
          return NextResponse.json(
            { code: "INVALID_REQUEST", error: "Enter a numeric budget and choose its currency separately." },
            { status: 400 },
          );
        }

        const expected = budget.expected;
        if (existingProject.amount !== expected.amount ||
          existingProject.amount_value !== expected.amountValue ||
          existingProject.currency_code !== expected.currencyCode) {
          return staleBudgetResponse();
        }
      }

      updateData.amount =
        parsedAmount.displayAmount ??
        (typeof normalizedInput === "string"
          ? normalizedInput
          : typeof normalizedInput === "number"
            ? String(normalizedInput)
            : null);

      updateData.amount_value = parsedAmount.amountValue;
      updateData.currency_code = normalizedInput === null ? null : budget ? budget.currencyCode : parsedAmount.currencyCode;
      if (budget && parsedAmount.amountValue !== null && budget.currencyCode) {
        updateData.amount = `${parsedAmount.amountValue} ${budget.currencyCode}`;
      }
    }

    if (field === "deadline") {
      const deadlineText = normalizeText(value);
      const parsedDeadline = parseDeadline(deadlineText);

      updateData.deadline_text = deadlineText;
      updateData.deadline_date = parsedDeadline.deadlineDate;
    }

    if (field === "priority") {
      const priority = parseProjectPriority(value);

      if (priority === null) {
        return NextResponse.json(
          { code: "INVALID_REQUEST", error: "Invalid request body" },
          { status: 400 }
        );
      }

      updateData.priority = priority;
      updateData.priority_source = "user";
    }

    if (field === "status") {
      const nextStatus = normalizeText(value) || "New";

      updateData.status = nextStatus;

      /*
        Project-level completed state:
        Once a project is marked Done, completed_at is preserved as a lifetime signal.
        If the user later changes status away from Done, we do not erase completed_at.
      */
      if (isDoneStatus(nextStatus) && !existingProject.completed_at) {
        updateData.completed_at = nowIso;
      }
    }

    if (field === "client_name") {
      const nextClientName = normalizeText(value);

      if (!nextClientName) {
        return NextResponse.json(
          { code: "INVALID_REQUEST", error: "Client name cannot be empty" },
          { status: 400 }
        );
      }

      updateData.client_name = nextClientName;
    }

    if (field === "contact_name") {
      const nextContactName = normalizeNullableText(value);

      updateData.contact_name = nextContactName;
    }

    if (field === "phone" || field === "email" || field === "notes") {
      if (!existingProject.client_id) {
        return NextResponse.json(
          { code: "INVALID_REQUEST", error: "This project has no linked client." }, { status: 400 },
        );
      }

      const { data: client, error } = await supabase.from("clients")
        .update({ [field]: normalizeNullableText(value) })
        .eq("id", existingProject.client_id)
        .eq("user_id", user.id)
        .select("id, name, contact_name, phone, email, notes")
        .single();

      if (error || !client) {
        return NextResponse.json(
          { code: "NOT_FOUND", error: "Could not update the linked client." }, { status: 404 },
        );
      }
      return NextResponse.json({ success: true, project: { ...existingProject, client } });
    }

    if (Object.keys(updateData).length === 0) {
      return NextResponse.json(
        { code: "INVALID_REQUEST", error: "Unsupported project field" },
        { status: 400 }
      );
    }

    const isSimpleProjectField =
      field !== "client_name" && field !== "contact_name";

    if (isSimpleProjectField) {
      let query = supabase
        .from("projects")
        .update(updateData)
        .eq("id", projectId)
        .eq("user_id", user.id)
        .is("deleted_at", null);

      if (budget) {
        // Match the reviewed fields in the UPDATE itself so a concurrent AI
        // apply or another tab cannot overwrite a budget we did not review.
        const { amount, amountValue, currencyCode } = budget.expected;
        query = amount === null ? query.is("amount", null) : query.eq("amount", amount);
        query = amountValue === null ? query.is("amount_value", null) : query.eq("amount_value", amountValue);
        query = currencyCode === null ? query.is("currency_code", null) : query.eq("currency_code", currencyCode);
      }

      const { data: updatedProject, error: projectUpdateError } = await query
        .select("*")
        .single();

      if (projectUpdateError || !updatedProject) {
        if (budget && (projectUpdateError?.code === "PGRST116" || (!projectUpdateError && !updatedProject))) {
          return staleBudgetResponse();
        }
        console.error("Project update error");

        if (projectUpdateError?.code === "PGRST116" || !updatedProject) {
          return NextResponse.json(
            { code: "NOT_FOUND", error: "Project not found" },
            { status: 404 }
          );
        }

        return NextResponse.json(
          { code: "INTERNAL_ERROR", error: "Failed to update project" },
          { status: 500 }
        );
      }

      try {
        const project = await reloadProject({
          supabase,
          projectId,
          userId: user.id,
        });

        return NextResponse.json({
          success: true,
          project,
        });
      } catch {
        console.warn("Project updated, but relationship reload failed");

        return NextResponse.json({
          success: true,
          project: updatedProject,
        });
      }
    }

    const identityValue =
      field === "client_name"
        ? String(updateData.client_name)
        : (updateData.contact_name as string | null);
    const { data: updatedProject, error: projectUpdateError } =
      await supabase.rpc("update_project_client_identity_transaction", {
        p_project_id: projectId,
        p_field: field,
        p_value: identityValue,
      });

    if (projectUpdateError || !updatedProject) {
      console.error("Project update error");

      const message = projectUpdateError?.message || "";

      if (message.includes("PROJECT_NOT_FOUND")) {
        return NextResponse.json(
          { code: "NOT_FOUND", error: "Project not found" },
          { status: 404 }
        );
      }

      if (
        message.includes("INVALID_REQUEST") ||
        message.includes("INVALID_CLIENT_NAME")
      ) {
        return NextResponse.json(
          { code: "INVALID_REQUEST", error: "Invalid request body" },
          { status: 400 }
        );
      }

      return NextResponse.json(
        { code: "INTERNAL_ERROR", error: "Failed to update project" },
        { status: 500 }
      );
    }

    try {
      const project = await reloadProject({
        supabase,
        projectId,
        userId: user.id,
      });

      return NextResponse.json({
        success: true,
        project,
      });
    } catch {
      console.warn("Project client identity updated, but relationship reload failed");

      return NextResponse.json({
        success: true,
        project: updatedProject,
      });
    }
  } catch {
    console.error("Update project route error");

    return NextResponse.json(
      {
        code: "INTERNAL_ERROR",
        error: "Failed to update project",
      },
      { status: 500 }
    );
  }
}
