import { expect, it, vi } from "vitest";
import { deleteAccount, type AccountDeletionOperations } from "./delete-account";

function fixture() {
  const events: string[] = [];
  let billingConfirmed = false;
  const remaining = ["first.pdf", "second.pdf"];
  const operations: AccountDeletionOperations = {
    claim: async () => ({ state: "claimed", subscriptionId: "sub_1", customerId: "cust_1", needsSubscription: false, billingConfirmed }),
    cancelSubscription: vi.fn(async () => { events.push("cancel"); }),
    confirmBilling: async () => { billingConfirmed = true; events.push("confirm"); },
    listObjects: async () => remaining.length ? remaining.slice(0, 1) : [],
    removeObjects: vi.fn(async ([file]) => { events.push(file); remaining.shift(); }),
    finish: vi.fn(async () => { events.push("finish"); return true; }),
    release: vi.fn(async () => { events.push("release"); }),
  };
  return { operations, events };
}

it("confirms cancellation before Storage and the transactional account erase", async () => {
  const { operations, events } = fixture();
  await expect(deleteAccount(operations, () => true)).resolves.toBe("completed");
  expect(operations.cancelSubscription).toHaveBeenCalledWith("sub_1", "cust_1");
  expect(events).toEqual(["cancel", "confirm", "first.pdf", "second.pdf", "finish"]);
});

it("resumes an interrupted Storage cleanup without repeating confirmed billing", async () => {
  const { operations, events } = fixture();
  const remove = operations.removeObjects;
  operations.removeObjects = async (files) => {
    if (files[0] === "second.pdf") throw new Error("temporary Storage error");
    await remove(files);
  };
  await expect(deleteAccount(operations, () => true)).resolves.toBe("retry");
  expect(events).toEqual(["cancel", "confirm", "first.pdf", "release"]);
  operations.removeObjects = remove;
  await expect(deleteAccount(operations, () => true)).resolves.toBe("completed");
  expect(events).toEqual(["cancel", "confirm", "first.pdf", "release", "second.pdf", "finish"]);
});

it("leaves workspace and Storage intact until cancellation can be confirmed", async () => {
  const { operations, events } = fixture();
  operations.cancelSubscription = async () => { throw new Error("provider unavailable"); };
  await expect(deleteAccount(operations, () => true)).resolves.toBe("billing_pending");
  expect(events).toEqual(["release"]);
  expect(operations.finish).not.toHaveBeenCalled();
});
