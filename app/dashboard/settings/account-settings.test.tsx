// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountProfile } from "@/lib/account/account-profile";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }) }));

import { AccountSettings } from "./account-settings";

const profile: AccountProfile = {
  name: "Alex Rivera", email: "alex@example.com", memberSince: "April 2026", signedInWithGoogle: false, businessName: "Alex Rivera",
};

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === "/api/account/business-name") {
      return new Response(JSON.stringify({ businessName: "Studio North", shareName: "Studio North" }), { status: 200 });
    }
    if (url === "/api/account/delete") return new Response(JSON.stringify({ error: "Deletion paused." }), { status: 409 });
    return new Response(JSON.stringify({ error: "unavailable" }), { status: 503 });
  });
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("Settings › Account", () => {
  it("shows name, email and member since, and Google only for Google accounts", () => {
    const { rerender } = render(<AccountSettings profile={profile} />);
    expect(screen.getByText("Alex Rivera", { selector: "strong" })).toBeVisible();
    expect(screen.getByText("alex@example.com")).toBeVisible();
    expect(screen.getByText("Member since April 2026")).toBeVisible();
    expect(screen.queryByText("Signed in with Google")).not.toBeInTheDocument();
    rerender(<AccountSettings profile={{ ...profile, signedInWithGoogle: true }} />);
    expect(screen.getByText("Signed in with Google")).toBeVisible();
  });

  it("saves the business name and resets the form to the saved value", async () => {
    render(<AccountSettings profile={profile} />);
    const field = screen.getByRole("textbox", { name: "Business name" });
    expect(field).toHaveAccessibleDescription("Shown to clients on your share links.");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    await userEvent.clear(field);
    await userEvent.type(field, "  Studio North ");
    await userEvent.click(screen.getByRole("button", { name: "Save changes" }));
    expect(fetchMock).toHaveBeenCalledWith("/api/account/business-name", expect.objectContaining({
      method: "POST", body: JSON.stringify({ businessName: "  Studio North " }),
    }));
    expect(await screen.findByText("Business name saved.")).toBeVisible();
    expect(field).toHaveValue("Studio North");
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  });

  it("Cancel restores the saved business name", async () => {
    render(<AccountSettings profile={profile} />);
    const field = screen.getByRole("textbox", { name: "Business name" });
    await userEvent.type(field, " Ltd");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(field).toHaveValue("Alex Rivera");
  });

  it("keeps the existing deletion flow wired: type DELETE, then POST to the deletion route", async () => {
    render(<AccountSettings profile={profile} />);
    expect(screen.getByRole("heading", { name: "Danger zone" })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Delete account…" }));
    const confirm = screen.getByRole("button", { name: "Permanently delete account" });
    expect(confirm).toBeDisabled();
    await userEvent.type(screen.getByRole("textbox", { name: "Type DELETE to confirm" }), "DELETE");
    await userEvent.click(confirm);
    expect(fetchMock).toHaveBeenCalledWith("/api/account/delete", expect.objectContaining({
      method: "POST", body: JSON.stringify({ confirmation: "DELETE" }),
    }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Deletion paused.");
  });
});
