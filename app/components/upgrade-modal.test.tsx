// @vitest-environment jsdom
import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import UpgradeModal from "./upgrade-modal";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

it.each([[true, true], [true, false], [false, true]])(
  "shows one primary quota action for upgrade=%s and packs=%s",
  (canUpgrade, canBuyCredits) => {
    render(<UpgradeModal notice={{ message: "Limit reached", canUpgrade, canBuyCredits }} onClose={vi.fn()} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveClass("tt-dialog");
    const actions = dialog.querySelectorAll('[data-variant="primary"]');
    expect(actions).toHaveLength(1);
    expect(actions[0]).toHaveTextContent(canUpgrade ? "Upgrade to Pro" : "Buy 100 actions");
  },
);
