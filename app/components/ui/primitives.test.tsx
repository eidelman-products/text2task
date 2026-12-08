// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ClientAvatar } from "./client-avatar";
import { Dialog } from "./dialog";
import { Button, Card, EmptyState, Input, ProgressBar, Select, StatusPill, Textarea } from "./primitives";

describe("UI primitives", () => {
  it("uses directional initials and keeps a client's avatar tone stable by identity", () => {
    render(
      <>
        <ClientAvatar name="סטודיו גפן" clientId="client-a" />
        <ClientAvatar name="Gefen Studio" clientId="client-a" />
        <ClientAvatar name="  Bloom " />
        <ClientAvatar name="bloom" />
        <ClientAvatar name=" " />
      </>,
    );
    const hebrew = screen.getByText("סג");
    expect(hebrew).toHaveAttribute("dir", "auto");
    expect(hebrew.parentElement).toHaveAttribute("aria-hidden", "true");
    const tone = hebrew.parentElement?.getAttribute("data-tone");
    expect(tone).toMatch(/^(blue|violet|slate|sky|indigo|plum)$/);
    expect(screen.getByText("GS").parentElement).toHaveAttribute("data-tone", tone);
    const singleInitials = screen.getAllByText("B");
    expect(singleInitials[0].parentElement).toHaveAttribute(
      "data-tone", singleInitials[1].parentElement?.getAttribute("data-tone"),
    );
    expect(screen.getByText("–").parentElement).toHaveAttribute("data-tone", "slate");
  });

  it("activates buttons from the keyboard and blocks activation while loading", async () => {
    const user = userEvent.setup();
    const click = vi.fn();
    const { rerender } = render(<Button onClick={click}>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toHaveAttribute("type", "button");
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(click).toHaveBeenCalledOnce();

    rerender(<Button onClick={click} loading>Save</Button>);
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    await user.click(button);
    expect(click).toHaveBeenCalledOnce();
  });

  it("associates field labels, hints and errors and supports mixed-direction text", () => {
    render(
      <>
        <Input label="Name" defaultValue="שם פרויקט" hint="Use the project name." error="Enter a unique name." />
        <Textarea label="Notes" />
        <Select label="Status" defaultValue="done" disabled><option value="done">Done</option></Select>
      </>,
    );
    const name = screen.getByRole("textbox", { name: "Name" });
    expect(name).toHaveValue("שם פרויקט");
    expect(name).toHaveAttribute("dir", "auto");
    expect(name).toHaveAttribute("aria-invalid", "true");
    expect(name).toHaveAccessibleDescription("Use the project name. Enter a unique name.");
    expect(screen.getByRole("textbox", { name: "Notes" })).toHaveAttribute("dir", "auto");
    expect(screen.getByRole("combobox", { name: "Status" })).toBeDisabled();
  });

  it("renders status text, native progress semantics and an empty state with a heading", () => {
    render(
      <Card>
        <StatusPill status="waiting-on-client" />
        <ProgressBar value={7} max={5} label="Tasks completed" />
        <EmptyState title="אין פרויקטים" description="Add a request." action={<Button>Start</Button>} />
      </Card>,
    );
    expect(screen.getByText("Waiting on client")).toBeVisible();
    const progress = screen.getByRole("progressbar", { name: "Tasks completed" });
    expect(progress).toHaveAttribute("value", "5");
    expect(progress).toHaveAttribute("max", "5");
    expect(screen.getByRole("heading", { name: "אין פרויקטים" })).toHaveAttribute("dir", "auto");
    expect(screen.getByRole("button", { name: "Start" })).toBeVisible();
  });

  it("names the dialog, dismisses it on native Escape and scrim events, and returns focus", async () => {
    const user = userEvent.setup();
    function Fixture() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <Button onClick={() => setOpen(true)}>Open</Button>
          <Dialog open={open} title="Edit project" description="Enter a name." onClose={() => setOpen(false)}>
            <Input label="Project name" />
          </Dialog>
        </>
      );
    }
    render(<Fixture />);
    const trigger = screen.getByRole("button", { name: "Open" });
    await user.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Edit project" });
    expect(dialog).toHaveAccessibleDescription("Enter a name.");
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    await user.click(trigger);
    fireEvent.click(screen.getByRole("dialog", { name: "Edit project" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("dismisses only the nested dialog when Escape closes its date picker", async () => {
    const dismissParent = vi.fn();
    function Fixture() {
      const [dateOpen, setDateOpen] = useState(false);

      return <Dialog open title="Client update" onClose={dismissParent}>
        <Button onClick={() => setDateOpen(true)}>Choose date</Button>
        <Dialog open={dateOpen} title="Suggested date" onClose={() => setDateOpen(false)}>
          <Button>Today</Button>
        </Dialog>
      </Dialog>;
    }

    render(<Fixture />);
    const trigger = screen.getByRole("button", { name: "Choose date" });
    await userEvent.click(trigger);
    fireEvent(screen.getByRole("dialog", { name: "Suggested date" }), new Event("cancel", { cancelable: true }));
    expect(screen.queryByRole("dialog", { name: "Suggested date" })).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Client update" })).toBeVisible();
    expect(dismissParent).not.toHaveBeenCalled();
    expect(trigger).toHaveFocus();
  });
});
