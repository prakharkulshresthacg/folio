import { db, docPages, uid, type CodeExercise, type CodeLesson } from "../db";
import * as claude from "../engine/claude";
import { claudeOn } from "../settings";
import { codeLang } from "./run";

export const CODE_LEVELS = ["Beginner", "Intermediate", "Advanced"];

const running = new Set<string>();
const listeners = new Set<() => void>();
const live = new Map<string, string>();
export const lessonStatus = (id: string) => live.get(id);
export function onLessonStatus(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
function setStatus(id: string, s?: string) {
  if (s === undefined) live.delete(id);
  else live.set(id, s);
  listeners.forEach((l) => l());
}

export interface NewLesson {
  lang: string;
  topic: string;
  material: string;
  docId?: string;
  level: string;
}

export async function createLesson(opts: NewLesson): Promise<string> {
  if (!claudeOn()) throw new Error("Writing lessons needs Claude. Add your API key in Settings.");
  const rec: CodeLesson = {
    id: uid(),
    title: opts.topic,
    ...opts,
    theory: "",
    exercises: [],
    work: {},
    chat: [],
    status: "writing",
    createdAt: Date.now(),
  };
  await db.lessons.add(rec);
  void writeLesson(rec.id);
  return rec.id;
}

export async function writeLesson(id: string): Promise<void> {
  if (running.has(id)) return;
  running.add(id);
  try {
    const rec = await db.lessons.get(id);
    if (!rec) return;
    await db.lessons.update(id, { status: "writing", error: undefined });
    let material = rec.material;
    if (rec.docId) {
      const doc = await db.docs.get(rec.docId);
      const pages = await docPages(rec.docId);
      const text = pages.map((p) => `[Page ${p.n}]\n${p.text}`).join("\n\n");
      material = `${doc ? `From “${doc.title}”:\n` : ""}${text}${material ? `\n\nStudent's notes:\n${material}` : ""}`;
    }
    const lang = codeLang(rec.lang);
    const out = await claude.writeLesson(
      { langName: lang.name, check: lang.check, topic: rec.topic, material, level: rec.level },
      { onStatus: (s) => setStatus(id, s) },
    );
    const exercises: CodeExercise[] = out.exercises.map((e) => ({ ...e, id: uid(), setup: e.setup || undefined }));
    await db.lessons.update(id, { title: out.title, theory: out.theory, exercises, status: "ready" });
  } catch (err) {
    await db.lessons.update(id, { status: "error", error: claude.toAIError(err).message });
  } finally {
    running.delete(id);
    setStatus(id, undefined);
  }
}

export async function markStaleLessons(): Promise<void> {
  const stale = await db.lessons.filter((l) => l.status === "writing" && !running.has(l.id)).toArray();
  for (const l of stale) await db.lessons.update(l.id, { status: "error", error: "Stopped when the page closed. Press Try again." });
}

/* ------------------------------------------------------------------ */
/* Samples: work without a key                                         */
/* ------------------------------------------------------------------ */

const ex = (e: Omit<CodeExercise, "id">): CodeExercise => ({ ...e, id: uid() });

const PY_THEORY = `A **function** that calls itself is *recursive*. Recursion fits problems that contain smaller copies of themselves: a folder holds folders, a list is a first item plus a shorter list.

## The two parts

Every recursive function needs:

1. **A base case** that answers directly, with no further calls.
2. **A recursive case** that makes the problem smaller and calls the function on it.

\`\`\`python
def countdown(n):
    if n == 0:            # base case
        print("Lift off")
        return
    print(n)
    countdown(n - 1)      # smaller problem

countdown(3)
\`\`\`

Prints \`3\`, \`2\`, \`1\`, \`Lift off\`.

## Returning values

The result of the smaller call is used to build the answer:

\`\`\`python
def total(nums):
    if not nums:
        return 0
    return nums[0] + total(nums[1:])

print(total([4, 5, 6]))   # 15
\`\`\`

Trace it: \`total([4,5,6]) = 4 + total([5,6]) = 4 + 5 + total([6]) = 4 + 5 + 6 + 0\`.

## The call stack

Each call waits for the one below it. Python keeps about 1000 waiting calls; past that you get \`RecursionError\`. For very deep problems a loop is safer.

## Common mistakes

- No base case, or one that is never reached: \`RecursionError\`.
- Forgetting \`return\` before the recursive call, so the answer is \`None\`.
- Not making the problem smaller (\`f(n)\` calling \`f(n)\`).

## Cheat sheet

- Base case first, then the recursive case.
- Each call must move toward the base case.
- Trust the smaller call: assume it returns the right answer.`;

const JS_THEORY = `Arrays have methods that replace most hand-written loops. Each takes a **callback**: a function called once per item.

## map: transform every item

\`\`\`javascript
const prices = [10, 20, 30];
const withTax = prices.map((p) => p * 1.2);
console.log(withTax); // [12, 24, 36]
\`\`\`

\`map\` always returns a new array of the **same length**.

## filter: keep some items

\`\`\`javascript
const ages = [12, 19, 25, 16];
const adults = ages.filter((a) => a >= 18);
console.log(adults); // [19, 25]
\`\`\`

The callback returns \`true\` to keep an item.

## reduce: fold to one value

\`\`\`javascript
const sum = [1, 2, 3, 4].reduce((acc, n) => acc + n, 0);
console.log(sum); // 10
\`\`\`

\`acc\` carries the running result; \`0\` is where it starts.

## Chaining

\`\`\`javascript
const orders = [{ total: 40, paid: true }, { total: 15, paid: false }, { total: 60, paid: true }];
const revenue = orders.filter((o) => o.paid).map((o) => o.total).reduce((a, b) => a + b, 0);
console.log(revenue); // 100
\`\`\`

## Common mistakes

- Forgetting to \`return\` inside a callback with braces: \`x => { x * 2 }\` returns \`undefined\`.
- Leaving out the start value of \`reduce\` on an empty array: TypeError.
- Using \`map\` just to loop. Use \`forEach\` when you don't need the new array.

## Cheat sheet

- \`map\`: same length, new values.
- \`filter\`: fewer items, same values.
- \`reduce\`: one value.`;

const SQL_THEORY = `\`GROUP BY\` collapses rows that share a value into one row per group, so you can count or total each group.

## One row per group

\`\`\`sql
SELECT city, COUNT(*) AS customers
FROM customers
GROUP BY city;
\`\`\`

Every column in \`SELECT\` must be either in \`GROUP BY\` or inside an aggregate: \`COUNT\`, \`SUM\`, \`AVG\`, \`MIN\`, \`MAX\`.

## Filtering groups with HAVING

\`WHERE\` filters rows **before** grouping. \`HAVING\` filters groups **after**:

\`\`\`sql
SELECT city, COUNT(*) AS customers
FROM customers
WHERE active = 1
GROUP BY city
HAVING COUNT(*) >= 2;
\`\`\`

## Order of a query

\`FROM\` → \`WHERE\` → \`GROUP BY\` → \`HAVING\` → \`SELECT\` → \`ORDER BY\`.

## Common mistakes

- Using \`WHERE COUNT(*) > 2\`: aggregates belong in \`HAVING\`.
- Selecting a column that is neither grouped nor aggregated.

## Cheat sheet

- \`GROUP BY col\`: one row per value of \`col\`.
- \`HAVING\`: conditions on aggregates.`;

const SHOP = `CREATE TABLE orders (id INTEGER PRIMARY KEY, customer TEXT, city TEXT, total REAL);
INSERT INTO orders (customer, city, total) VALUES
 ('Ada', 'London', 40), ('Ben', 'Paris', 15), ('Ada', 'London', 25), ('Cleo', 'Rome', 60),
 ('Dev', 'Paris', 35), ('Eve', 'London', 10), ('Ben', 'Paris', 20), ('Finn', 'Rome', 5);`;

export function sampleLessons(): CodeLesson[] {
  const base = { material: "", work: {}, chat: [], status: "ready" as const, sample: true, level: "Beginner" };
  return [
    {
      ...base,
      id: uid(),
      title: "Recursion",
      topic: "Recursion",
      lang: "python",
      theory: PY_THEORY,
      createdAt: Date.now() - 2,
      exercises: [
        ex({
          title: "Factorial",
          difficulty: "warm-up",
          prompt: "Write `factorial(n)` that returns `n!` (the product `1 × 2 × … × n`) **using recursion**. `factorial(0)` is `1`.\n\n```\nfactorial(5)  ->  120\n```",
          starter: "def factorial(n):\n    # TODO: base case, then recursive case\n    pass\n\n\nprint(factorial(5))\n",
          solution: "def factorial(n):\n    if n == 0:\n        return 1\n    return n * factorial(n - 1)\n\n\nprint(factorial(5))\n",
          tests: [
            { name: "factorial(0) is 1", code: "assert_equal(factorial(0), 1)" },
            { name: "factorial(1) is 1", code: "assert_equal(factorial(1), 1)" },
            { name: "factorial(5) is 120", code: "assert_equal(factorial(5), 120)" },
            { name: "factorial(10) is 3628800", code: "assert_equal(factorial(10), 3628800)" },
          ],
          hints: ["What should happen when n is 0?", "n! is n times (n - 1)!", "return n * factorial(n - 1)"],
        }),
        ex({
          title: "Sum of digits",
          difficulty: "core",
          prompt: "Write `digit_sum(n)` that adds up the digits of a non-negative integer, recursively.\n\n```\ndigit_sum(1234)  ->  10\ndigit_sum(7)     ->  7\n```",
          starter: "def digit_sum(n):\n    # TODO\n    pass\n\n\nprint(digit_sum(1234))\n",
          solution: "def digit_sum(n):\n    if n < 10:\n        return n\n    return n % 10 + digit_sum(n // 10)\n\n\nprint(digit_sum(1234))\n",
          tests: [
            { name: "single digit", code: "assert_equal(digit_sum(7), 7)" },
            { name: "1234 gives 10", code: "assert_equal(digit_sum(1234), 10)" },
            { name: "zero", code: "assert_equal(digit_sum(0), 0)" },
            { name: "99999 gives 45", code: "assert_equal(digit_sum(99999), 45)" },
          ],
          hints: ["n % 10 is the last digit.", "n // 10 drops the last digit.", "Base case: a number below 10 is its own digit sum."],
        }),
        ex({
          title: "Flatten a nested list",
          difficulty: "stretch",
          prompt: "Write `flatten(items)` that turns a list nested to any depth into a flat list, keeping the order.\n\n```\nflatten([1, [2, [3, 4]], 5])  ->  [1, 2, 3, 4, 5]\n```",
          starter: "def flatten(items):\n    # TODO\n    pass\n\n\nprint(flatten([1, [2, [3, 4]], 5]))\n",
          solution: "def flatten(items):\n    out = []\n    for x in items:\n        if isinstance(x, list):\n            out.extend(flatten(x))\n        else:\n            out.append(x)\n    return out\n\n\nprint(flatten([1, [2, [3, 4]], 5]))\n",
          tests: [
            { name: "already flat", code: "assert_equal(flatten([1, 2]), [1, 2])" },
            { name: "nested", code: "assert_equal(flatten([1, [2, [3, 4]], 5]), [1, 2, 3, 4, 5])" },
            { name: "empty lists", code: "assert_equal(flatten([[], [[]]]), [])" },
          ],
          hints: ["Loop over the items. Some are lists, some are not.", "isinstance(x, list) tells you which.", "For a list item, extend the result with flatten(x)."],
        }),
      ],
    },
    {
      ...base,
      id: uid(),
      title: "map, filter and reduce",
      topic: "Array methods",
      lang: "javascript",
      theory: JS_THEORY,
      createdAt: Date.now() - 1,
      exercises: [
        ex({
          title: "Double them",
          difficulty: "warm-up",
          prompt: "Write `doubleAll(nums)` that returns a new array with every number doubled. Use `map`.\n\n```\ndoubleAll([1, 2, 3])  ->  [2, 4, 6]\n```",
          starter: "function doubleAll(nums) {\n  // TODO\n}\n\nconsole.log(doubleAll([1, 2, 3]));\n",
          solution: "function doubleAll(nums) {\n  return nums.map((n) => n * 2);\n}\n\nconsole.log(doubleAll([1, 2, 3]));\n",
          tests: [
            { name: "doubles each", code: "assertEqual(doubleAll([1, 2, 3]), [2, 4, 6])" },
            { name: "empty array", code: "assertEqual(doubleAll([]), [])" },
            { name: "does not change the input", code: "const a = [5]; doubleAll(a); assertEqual(a, [5])" },
          ],
          hints: ["map calls your function on each number.", "return nums.map((n) => ...)"],
        }),
        ex({
          title: "Paid revenue",
          difficulty: "core",
          prompt: "Write `revenue(orders)` that returns the total of `total` for orders where `paid` is `true`. Chain `filter` and `reduce`.\n\n```\nrevenue([{ total: 40, paid: true }, { total: 15, paid: false }])  ->  40\n```",
          starter: "function revenue(orders) {\n  // TODO\n}\n\nconsole.log(revenue([{ total: 40, paid: true }, { total: 15, paid: false }]));\n",
          solution: "function revenue(orders) {\n  return orders.filter((o) => o.paid).reduce((sum, o) => sum + o.total, 0);\n}\n",
          tests: [
            { name: "only paid orders", code: "assertEqual(revenue([{ total: 40, paid: true }, { total: 15, paid: false }]), 40)" },
            { name: "no orders gives 0", code: "assertEqual(revenue([]), 0)" },
            { name: "several paid", code: "assertEqual(revenue([{ total: 1, paid: true }, { total: 2, paid: true }]), 3)" },
          ],
          hints: ["filter first, keeping orders with paid true.", "reduce needs a start value of 0 for the empty case."],
        }),
      ],
    },
    {
      ...base,
      id: uid(),
      title: "GROUP BY and HAVING",
      topic: "Grouping",
      lang: "sql",
      theory: SQL_THEORY,
      createdAt: Date.now(),
      exercises: [
        ex({
          title: "Orders per city",
          difficulty: "warm-up",
          prompt: "The `orders` table has `customer`, `city` and `total`. List each `city` with its number of orders as `orders`.",
          starter: "-- TODO: one row per city\nSELECT city\nFROM orders;\n",
          solution: "SELECT city, COUNT(*) AS orders FROM orders GROUP BY city;",
          setup: SHOP,
          tests: [],
          hints: ["GROUP BY city", "COUNT(*) counts rows in each group."],
        }),
        ex({
          title: "Big-spending cities",
          difficulty: "core",
          prompt: "List each `city` whose orders add up to **more than 50**, with the sum as `revenue`, highest first.",
          starter: "SELECT city\nFROM orders;\n",
          solution: "SELECT city, SUM(total) AS revenue FROM orders GROUP BY city HAVING SUM(total) > 50 ORDER BY revenue DESC;",
          setup: SHOP,
          tests: [],
          hints: ["SUM(total) per city.", "Conditions on SUM go in HAVING.", "ORDER BY revenue DESC"],
        }),
      ],
    },
  ];
}

export async function ensureSampleLessons(): Promise<void> {
  if (await db.kv.get("codeSamples")) return;
  await db.kv.put({ key: "codeSamples", value: true });
  await db.lessons.bulkAdd(sampleLessons());
}
