import { describe, expect, it } from "vitest";
import { deadlineEvidence, groundBudgetOperation, matchDatedTask } from "./project-update-review-evidence";
import { resolveProjectUpdateDeadline } from "./project-update-field-normalizers";

describe("source-grounded budget operations", () => {
  it.each([
    ["add $135", "add", 135, "USD"],
    ["I can put in another 200", "add", 200, null],
    ["200 more", "add", 200, null],
    ["£20 on top", "add", 20, "GBP"],
    ["We can put €45 on top of the existing budget", "add", 45, "EUR"],
    ["Increase the project budget: plus $95", "add", 95, "USD"],
    ["Increase by $80", "add", 80, "USD"],
    ["An extra €75 toward the budget", "add", 75, "EUR"],
    ["new budget is 900", "set", 900, null],
    ["Use $650 as the project budget", "set", 650, "USD"],
    ["reduce by 100", "subtract", 100, null],
    ["£75 less", "subtract", 75, "GBP"],
    ["Decrease by €90", "subtract", 90, "EUR"],
    ["תוסיף 300 ש״ח לתקציב", "add", 300, "ILS"],
    ["תוסיפו 50 שקלים לתקציב", "add", 50, "ILS"],
    ["אפשר להוסיף ₪125 לתקציב", "add", 125, "ILS"],
    ["עוד 85 ש״ח לתקציב", "add", 85, "ILS"],
    ["תוספת של 250 לתקציב", "add", 250, null],
    ["סכום נוסף של ₪110 לתקציב", "add", 110, "ILS"],
    ["תקציב חדש: 700 ש״ח", "set", 700, "ILS"],
    ["להוריד ₪90 מהתקציב", "subtract", 90, "ILS"],
    ["₪120 פחות בתקציב", "subtract", 120, "ILS"],
  ])("grounds %s", (text, operation, amount, currency) => {
    expect(groundBudgetOperation(text)).toEqual({ operation, amount, currency, sourceQuote: text });
  });

  it.each([
    "Add two pages. The budget has no changes.",
    "Do not add $85 to our budget",
    "We can add $75 or $90 to our budget",
    "Reduce the budget by 20%",
    "Add 100 labels for the hallway",
    "The budget is less than $900",
    "The budget is $750-$900",
    "Budget unchanged, add another exhibit for $30",
    "אולי להוסיף 120 ש״ח לתקציב",
  ])("leaves %s for review", text => expect(groundBudgetOperation(text)).toBeNull());
});

const dateOf = (deadlineText: string) => resolveProjectUpdateDeadline({ deadlineText }).deadline_date;

describe("deadline scope evidence", () => {
  it("scopes dates for the whole project and named milestones in the same sentence", () => {
    const evidence = deadlineEvidence("Draft of the elevator poster by 12 April 2032, and final project delivery by April 23, 2032.", dateOf);
    expect(evidence.project?.date).toBe("2032-04-23");
    expect(evidence.taskCandidates[0]?.date).toBe("2032-04-12");
    const tasks = ["Elevator poster", "Staff handbook"];
    expect(matchDatedTask(tasks, title => title, evidence.taskCandidates[0].quote)).toBe(tasks[0]);
  });

  it("uses one date for the whole project when there is a single deliverable", () => {
    expect(deadlineEvidence("Please produce the elevator poster by April 4, 2032.", dateOf, true).project?.date)
      .toBe("2032-04-04");
    expect(deadlineEvidence("Give us the first draft by April 4, 2032.", dateOf, true).project).toBeNull();
    expect(deadlineEvidence("Please deliver by April 4, 2032 or April 5, 2032.", dateOf, true).ambiguous)
      .toHaveLength(1);
  });

  it("recognizes Hebrew scope, Hebrew dates and matching task names", () => {
    const evidence = deadlineEvidence("טיוטה למצגת מכירות עד 3 באפריל 2032. כל העבודה צריכה להסתיים ב־6 במאי 2032.", dateOf);
    expect(evidence.project?.date).toBe("2032-05-06");
    expect(evidence.taskCandidates[0]?.date).toBe("2032-04-03");
    expect(matchDatedTask(["מצגת מכירות", "דף תמחור"], title => title, evidence.taskCandidates[0].quote))
      .toBe("מצגת מכירות");
  });

  it("uses the explicit year for an end-of-month deadline", () => {
    expect(dateOf("Final delivery by the last calendar day of February 2032")).toBe("2032-02-29");
  });
});
