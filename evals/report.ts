import { readFileSync } from "node:fs";
import corpus from "./cases.json";
import { scoreProjectName, type Fields, type Observed } from "./scoring";

type RunRow = {
  id: string;
  action: string;
  phase: string;
  failed: boolean;
  fields: Fields;
  actual: Observed;
  calls: { model: string; input_tokens: number | null; cached_input_tokens: number | null; output_tokens: number | null }[];
};
type LedgerEntry = { id: string; phase: string; caseId: string; amount: number };
type Metric = { score: number; samples: number };
const critical = ["client", "budget", "operation", "projectDeadline", "taskDeadline", "recall", "precision", "mismatch"];
function jsonl<T>(file: string): T[] {
  return readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
}

function mean(metric?: Metric) {
  return metric && metric.samples > 0 ? metric.score / metric.samples : null;
}
function metrics(rows: RunRow[]) {
  const byField: Record<string, Metric> = {};
  const total: Metric = { score: 0, samples: 0 };
  for (const row of rows) {
    for (const [field, score] of Object.entries(row.fields)) {
      const result = (byField[field] ??= { score: 0, samples: 0 });
      result.score += score;
      result.samples++;
      total.score += score;
      total.samples++;
    }
  }
  return { total: mean(total) ?? 0, byField: Object.fromEntries(Object.entries(byField).map(([field, metric]) => [field, mean(metric) ?? 0])) };
}

function summarize(rows: RunRow[], amounts: Map<string, number>) {
  const usages = rows.flatMap(row => row.calls);
  const input = usages.reduce((total, item) => total + (item.input_tokens ?? 0), 0);
  const cached = usages.reduce((total, item) => total + (item.cached_input_tokens ?? 0), 0);
  const output = usages.reduce((total, item) => total + (item.output_tokens ?? 0), 0);
  return {
    cases: rows.length,
    rejected: rows.filter(row => row.failed).length,
    models: [...new Set(usages.map(item => item.model))].sort(),
    input, cached, output,
    cachedShare: input ? cached / input : 0,
    usd: rows.reduce((total, row) => total + (amounts.get(row.phase + "/" + row.id) ?? 0), 0),
    ...metrics(rows),
  };
}

const [ledgerFile, ...files] = process.argv.slice(2);
if (!ledgerFile || files.length < 2) throw new Error("Pass the ledger, baseline, fixed run, and any candidate runs in that order.");
const ledger = new Map(jsonl<LedgerEntry>(ledgerFile).map(entry => [entry.id, entry]));
const amounts = new Map<string, number>();
let spent = 0;
for (const charge of ledger.values()) {
  const key = charge.phase + "/" + charge.caseId;
  amounts.set(key, (amounts.get(key) ?? 0) + charge.amount);
  spent += charge.amount;
}
const expectedById = new Map(corpus.cases.map(fixture => [fixture.id, fixture.expected]));
const runs = files.map(file => jsonl<RunRow>(file).map(row => {
  const expected = expectedById.get(row.id);
  if (expected && "primary" in expected && expected.primary && "client" in expected && expected.client) {
    row.fields.projectName = row.failed ? 0 : scoreProjectName(expected, row.actual);
  }
  return row;
}));
const actions = [...new Set(corpus.cases.map(fixture => fixture.action))];
const actionRows = actions.map(action => {
  const measurements = runs.map(run => summarize(run.filter(row => row.action === action), amounts));
  const fixed = measurements[1];
  const eligible = measurements.slice(2).map((m, i) => ({
    index: i + 2,
    eligible: m.cases === fixed.cases && m.rejected <= fixed.rejected && m.total + 0.020000001 >= fixed.total &&
      critical.every(field => (m.byField[field] ?? 0) + 1e-9 >= (fixed.byField[field] ?? 0)),
  }));
  const cheapest = measurements.map((m, index) => ({ m, index }))
    .filter(({ index }) => index === 1 || eligible.some(entry => entry.index === index && entry.eligible))
    .sort((a, b) => a.m.usd - b.m.usd)[0];
  return { action, measurements, eligible, selectedRun: cheapest.index };
});
const bugs = [
  { bug: "budget", fields: ["budget", "operation"] },
  { bug: "mismatch", fields: ["mismatch"] },
  { bug: "milestone", fields: ["projectDeadline", "taskDeadline"] },
  { bug: "naming", fields: ["projectName"] },
].map(({ bug, fields }) => {
  const ids = new Set(corpus.cases.filter(fixture => "bug" in fixture.expected && fixture.expected.bug === bug).map(fixture => fixture.id));
  return { bug, runs: runs.map(run => metrics(run.filter(row => ids.has(row.id)).map(row => ({
    ...row,
    fields: Object.fromEntries(Object.entries(row.fields).filter(([field]) => fields.includes(field))),
  }))).total) };
});
const perCase = runs.map(run => ({
  phase: run[0]?.phase,
  cases: run.map(row => ({
    id: row.id, action: row.action, failed: row.failed, fields: row.fields,
    input: row.calls.reduce((total, call) => total + (call.input_tokens ?? 0), 0),
    cached: row.calls.reduce((total, call) => total + (call.cached_input_tokens ?? 0), 0),
    output: row.calls.reduce((total, call) => total + (call.output_tokens ?? 0), 0),
    usd: amounts.get(row.phase + "/" + row.id) ?? 0,
  })),
}));
console.log(JSON.stringify({
  spent, bugs, actionRows, perCase,
  runs: runs.map(run => ({ phase: run[0]?.phase, ...summarize(run, amounts) })),
}, null, 2));
