import type { Calculator } from "./calculator";

/**
 * Our own small arithmetic parser for calculators in answers (docs/CHAT_PARITY.md CP-14, step 15.3). A formula is
 * read once into plain functions (closures) and computed again each time an input changes: never `eval` or
 * `Function` (the page's policy forbids them anyway), no access to anything but the numbers it is given.
 *
 * - Numbers (`12`, `3.5`, `.5`), names, parentheses.
 * - `+ - * / ^` (also `− × ÷`), `x%` = x / 100; `^` is right-associative and binds tighter than a sign (−2^2 = −4).
 * - Comparisons `< <= > >= == !=` (also `= ≤ ≥ ≠ <>`), 1 when true and 0 when false, for `if`.
 * - `min(a, …)`, `max(a, …)`, `round(x)` / `round(x, digits)` (half away from zero, 0–10 digits), `if(test, then,
 *   otherwise)` (only the branch taken is computed).
 * - Only the names it is given (a calculator's inputs and the results before this one), compared without case.
 * - At most `ARITHMETIC_LIMITS.length` characters and `ARITHMETIC_LIMITS.depth` levels of nesting.
 *
 * Errors are values, never thrown: a formula that does not read says why (`FormulaError`); a computation that cannot
 * be done (a division by zero, an input that is not a number) gives its reason (`EvalError`).
 */

/** Per formula: its characters, and how deep parentheses and function calls may nest. */
export const ARITHMETIC_LIMITS = { length: 300, depth: 16 } as const;

export type FormulaError =
  | { error: "length" }
  | { error: "depth" }
  | { error: "syntax"; at: number }
  | { error: "unknown"; name: string }
  | { error: "arguments"; name: string };
/** Why a computation has no value: a division by zero, not a number, too large, an input that is not a number, an earlier result in error. */
export type EvalError = "divide" | "invalid" | "overflow" | "input" | "depends";
export type Outcome = { value: number } | { error: EvalError };
/** What the names of a formula stand for: a number, or why there is none. Keys in lower case. */
export type Scope = ReadonlyMap<string, number | EvalError>;
export type Formula = { ok: true; run: (scope: Scope) => Outcome } | ({ ok: false } & FormulaError);

type Node = (scope: Scope) => number;
type Token = { kind: "number"; value: number; at: number } | { kind: "name"; value: string; at: number } | { kind: "op"; value: string; at: number };

class Stop {
  constructor(readonly reason: EvalError) {}
}
class Refused {
  constructor(readonly why: FormulaError) {}
}

const SAME: Record<string, string> = { "−": "-", "×": "*", "÷": "/", "≤": "<=", "≥": ">=", "≠": "!=", "=": "==", "<>": "!=" };
const TOKEN = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|([\p{L}_][\p{L}\p{N}_]*)|(<=|>=|==|!=|<>|[-+*/^%(),<>=−×÷≤≥≠]))/uy;

function tokens(source: string): Token[] {
  const out: Token[] = [];
  TOKEN.lastIndex = 0;
  let at = 0;
  while (at < source.length) {
    if (!source.slice(at).trim()) break;
    TOKEN.lastIndex = at;
    const m = TOKEN.exec(source);
    if (!m) throw new Refused({ error: "syntax", at: at + (source.slice(at).length - source.slice(at).trimStart().length) });
    const start = m.index + m[0].length - (m[1] ?? m[2] ?? m[3]).length;
    if (m[1] !== undefined) out.push({ kind: "number", value: Number(m[1]), at: start });
    else if (m[2] !== undefined) out.push({ kind: "name", value: m[2], at: start });
    else out.push({ kind: "op", value: SAME[m[3]] ?? m[3], at: start });
    at = TOKEN.lastIndex;
  }
  return out;
}

/** A number checked after each step: never NaN or infinite inside a computation. */
const checked = (n: number): number => {
  if (Number.isNaN(n)) throw new Stop("invalid");
  if (!Number.isFinite(n)) throw new Stop("overflow");
  return n;
};

/** Rounded half away from zero, to `digits` decimals, through the number's decimal writing (1.005 → 1.01). */
export function roundTo(value: number, digits = 0): number {
  if (!Number.isInteger(digits) || digits < 0 || digits > 10) throw new Stop("invalid");
  const size = Math.abs(value);
  const scaled = String(size).includes("e") ? size * 10 ** digits : Number(`${size}e${digits}`);
  const rounded = Math.round(scaled);
  const back = String(rounded).includes("e") ? rounded / 10 ** digits : Number(`${rounded}e-${digits}`);
  return Math.sign(value) * back || 0;
}

const COMPARE: Record<string, (a: number, b: number) => boolean> = {
  "<": (a, b) => a < b,
  "<=": (a, b) => a <= b,
  ">": (a, b) => a > b,
  ">=": (a, b) => a >= b,
  "==": (a, b) => a === b,
  "!=": (a, b) => a !== b,
};

/** Reads one formula (`names`: the names it may use, in lower case). */
export function compileFormula(source: string, names: ReadonlySet<string>): Formula {
  if (source.length > ARITHMETIC_LIMITS.length) return { ok: false, error: "length" };
  try {
    const list = tokens(source);
    let i = 0;
    let depth = 0;
    const peek = () => list[i];
    const isOp = (value: string) => peek()?.kind === "op" && peek()!.value === value;
    const fail = (): never => {
      throw new Refused({ error: "syntax", at: peek()?.at ?? source.length });
    };
    const expect = (value: string) => (isOp(value) ? i++ : fail());
    const deeper = <T,>(read: () => T): T => {
      if (++depth > ARITHMETIC_LIMITS.depth) throw new Refused({ error: "depth" });
      const node = read();
      depth--;
      return node;
    };

    const expression = (): Node =>
      deeper(() => {
        const left = additive();
        const op = peek();
        if (op?.kind !== "op" || !COMPARE[op.value]) return left;
        i++;
        const right = additive();
        const test = COMPARE[op.value];
        return (s) => (test(left(s), right(s)) ? 1 : 0);
      });
    const additive = (): Node => {
      let node = term();
      while (isOp("+") || isOp("-")) {
        const minus = list[i++].value === "-";
        const left = node;
        const right = term();
        node = minus ? (s) => checked(left(s) - right(s)) : (s) => checked(left(s) + right(s));
      }
      return node;
    };
    const term = (): Node => {
      let node = unary();
      while (isOp("*") || isOp("/")) {
        const divide = list[i++].value === "/";
        const left = node;
        const right = unary();
        node = divide
          ? (s) => {
              // Left to right, like the rest: an input that is not a number is said before a division by zero.
              const n = left(s);
              const d = right(s);
              if (d === 0) throw new Stop("divide");
              return checked(n / d);
            }
          : (s) => checked(left(s) * right(s));
      }
      return node;
    };
    const unary = (): Node => {
      if (!isOp("-") && !isOp("+")) return power();
      const minus = list[i++].value === "-";
      const operand = unary();
      return minus ? (s) => -operand(s) : operand;
    };
    const power = (): Node => {
      const base = postfix();
      if (!isOp("^")) return base;
      i++;
      const exponent = unary();
      return (s) => {
        const a = base(s);
        const b = exponent(s);
        if (a === 0 && b < 0) throw new Stop("divide");
        return checked(a ** b);
      };
    };
    const postfix = (): Node => {
      let node = primary();
      while (isOp("%")) {
        i++;
        const of = node;
        node = (s) => of(s) / 100;
      }
      return node;
    };
    const primary = (): Node => {
      const token = peek();
      if (!token) return fail();
      if (token.kind === "number") {
        i++;
        return () => token.value;
      }
      if (token.kind === "op") {
        if (token.value !== "(") return fail();
        i++;
        const inside = expression();
        expect(")");
        return inside;
      }
      i++;
      const name = token.value.toLowerCase();
      if (isOp("(")) {
        i++;
        const args: Node[] = [];
        if (!isOp(")")) {
          args.push(expression());
          while (isOp(",")) {
            i++;
            args.push(expression());
          }
        }
        expect(")");
        return call(name, token.value, args);
      }
      if (!names.has(name)) throw new Refused({ error: "unknown", name: token.value });
      return (s) => {
        const value = s.get(name);
        if (typeof value !== "number") throw new Stop(value === "input" || value === undefined ? "input" : "depends");
        return value;
      };
    };
    const call = (name: string, written: string, args: Node[]): Node => {
      const arity = (ok: boolean) => {
        if (!ok) throw new Refused({ error: "arguments", name: written });
      };
      switch (name) {
        case "min":
        case "max": {
          arity(args.length >= 1);
          const pick = name === "min" ? Math.min : Math.max;
          return (s) => pick(...args.map((a) => a(s)));
        }
        case "round": {
          arity(args.length === 1 || args.length === 2);
          const [value, digits] = args;
          return (s) => roundTo(value(s), digits ? digits(s) : 0);
        }
        case "if": {
          arity(args.length === 3);
          const [test, then, otherwise] = args;
          return (s) => (test(s) !== 0 ? then(s) : otherwise(s));
        }
        default:
          throw new Refused({ error: "unknown", name: written });
      }
    };

    if (!list.length) return { ok: false, error: "syntax", at: 0 };
    const root = expression();
    if (i < list.length) fail();
    return {
      ok: true,
      run: (scope) => {
        try {
          return { value: checked(root(scope)) || 0 };
        } catch (stop) {
          return { error: stop instanceof Stop ? stop.reason : "invalid" };
        }
      },
    };
  } catch (refused) {
    if (refused instanceof Refused) return { ok: false, ...refused.why };
    // Anything unexpected is a formula that does not read (the length cap bounds the recursion of signs).
    return { ok: false, error: "syntax", at: 0 };
  }
}

/** A calculator's formulas, each read with the names before it: its inputs, then the results above it. */
export function compileCalculator(calculator: Calculator): Formula[] {
  const names = new Set(calculator.inputs.map((input) => input.name.toLowerCase()));
  return calculator.results.map((result) => {
    const formula = compileFormula(result.formula, names);
    if (result.name) names.add(result.name.toLowerCase());
    return formula;
  });
}

/**
 * Every result for these inputs (`values[i]`: the i-th input's number, or null when what was typed is not one), in
 * order: a result that does not read, or cannot be computed, says why, and those that use it say so in turn.
 */
export function runCalculator(calculator: Calculator, formulas: readonly Formula[], values: readonly (number | null)[]): (Outcome | FormulaError)[] {
  const scope = new Map<string, number | EvalError>();
  calculator.inputs.forEach((input, i) => scope.set(input.name.toLowerCase(), values[i] ?? "input"));
  return calculator.results.map((result, i) => {
    const formula = formulas[i];
    const outcome = formula.ok ? formula.run(scope) : formula;
    if (result.name) scope.set(result.name.toLowerCase(), "value" in outcome ? outcome.value : "depends");
    return outcome;
  });
}
