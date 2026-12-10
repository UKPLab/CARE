// JavaScript values for symbolic execution, encoded for the Z3 SMT solver.
// Every symbolic value has a type tag and per-type parts:
//   tag: 0 undefined, 1 null, 2 boolean, 3 number, 4 string, 5 object/function
//   b: the boolean, n: the number (real), sne: string is non-empty, oid: object identity
// Truthiness and comparisons follow JavaScript rules on this encoding.
import { init } from "z3-solver";

export const T = { undef: 0, nul: 1, bool: 2, num: 3, str: 4, obj: 5 };
let Z, counter = 0;
export async function setup() {
  const { Context } = await init();
  Z = Context("symex");
  return Z;
}
export const z = () => Z;

// a fresh symbolic value; name is the readable access path ("data.studySessionId")
export function sym(name, extra = {}) {
  const id = `${name}#${++counter}`;
  return {
    t: "sym", name, ...extra,
    tag: Z.Int.const(`tag_${id}`), b: Z.Bool.const(`b_${id}`), n: Z.Real.const(`n_${id}`),
    sne: Z.Bool.const(`sne_${id}`), oid: Z.Int.const(`oid_${id}`),
    fields: extra.fields ?? {},
  };
}
// well-formedness of a symbolic value (tag in range)
export const wf = (v) => v.t === "sym" ? Z.And(v.tag.ge(0), v.tag.le(5)) : Z.Bool.val(true);

export const C = {
  undef: { t: "undef" }, nul: { t: "null" },
  bool: (v) => ({ t: "bool", v }), num: (v) => ({ t: "num", v }), str: (v) => ({ t: "str", v }),
  obj: (fields = {}, extra = {}) => ({ t: "obj", fields, id: ++counter, ...extra }),
};

export function tagTerm(v) {
  switch (v.t) {
    case "sym": return v.tag;
    case "undef": return Z.Int.val(0); case "null": return Z.Int.val(1);
    case "bool": return Z.Int.val(2); case "num": return Z.Int.val(3); case "str": return Z.Int.val(4);
    default: return Z.Int.val(5);
  }
}
export function boolPart(v) { return v.t === "sym" ? v.b : Z.Bool.val(v.t === "bool" ? v.v : false); }
export function numPart(v) { return v.t === "sym" ? v.n : Z.Real.val(v.t === "num" ? v.v : 0); }
export function snePart(v) { return v.t === "sym" ? v.sne : Z.Bool.val(v.t === "str" ? v.v.length > 0 : false); }
// identity part: objects by id, strings by a number per distinct string (so equal strings are equal)
const strIds = new Map();
const strId = (x) => { if (!strIds.has(x)) strIds.set(x, -(strIds.size + 1)); return strIds.get(x); };
export function oidPart(v) { return v.t === "sym" ? v.oid : Z.Int.val(v.t === "str" ? strId(v.v) : (v.id ?? 0)); }

// JS truthiness as a Z3 boolean
export function truthy(v) {
  if (v.t !== "sym") {
    switch (v.t) {
      case "undef": case "null": return Z.Bool.val(false);
      case "bool": return Z.Bool.val(v.v);
      case "num": return Z.Bool.val(v.v !== 0 && !Number.isNaN(v.v));
      case "str": return Z.Bool.val(v.v.length > 0);
      default: return Z.Bool.val(true);
    }
  }
  return Z.Or(
    Z.And(v.tag.eq(2), v.b),
    Z.And(v.tag.eq(3), v.n.neq(0)),
    Z.And(v.tag.eq(4), v.sne),
    v.tag.eq(5),
  );
}
// strict equality (===). Strings compare by an unknown when not both concrete.
export function strictEq(a, b) {
  if (a.t !== "sym" && b.t !== "sym") {
    if (a.t !== b.t) return Z.Bool.val(false);
    if (["undef", "null"].includes(a.t)) return Z.Bool.val(true);
    if (["bool", "num", "str"].includes(a.t)) return Z.Bool.val(a.v === b.v);
    return Z.Bool.val(a === b || (a.id !== undefined && a.id === b.id));
  }
  if (a.t === "sym" && b.t === "sym" && a.name === b.name) return Z.Bool.val(true);
  const ta = tagTerm(a), tb = tagTerm(b);
  const strEq = oidPart(a).eq(oidPart(b));
  return Z.And(ta.eq(tb), Z.Or(
    ta.eq(0), ta.eq(1),
    Z.And(ta.eq(2), boolPart(a).eq(boolPart(b))),
    Z.And(ta.eq(3), numPart(a).eq(numPart(b))),
    Z.And(ta.eq(4), strEq),
    Z.And(ta.eq(5), oidPart(a).eq(oidPart(b))),
  ));
}
// loose equality (==): null and undefined are equal to each other; numbers vs number-like
export function looseEq(a, b) {
  const ta = tagTerm(a), tb = tagTerm(b);
  const nullish = (t) => Z.Or(t.eq(0), t.eq(1));
  return Z.Or(Z.And(nullish(ta), nullish(tb)), Z.And(Z.Not(nullish(ta)), Z.Not(nullish(tb)), strictEq(a, b)));
}
// numeric value used by < > <= >= (null -> 0, false -> 0, true -> 1); undefined -> NaN (all false)
export function numeric(v) {
  const t = tagTerm(v);
  const val = Z.If(t.eq(3), numPart(v), Z.If(Z.And(t.eq(2), boolPart(v)), Z.Real.val(1), Z.Real.val(0)));
  const isNaNish = Z.Or(t.eq(0), t.eq(4), t.eq(5));  // strings/objects: treated as unknown -> NaN (sound: comparison may be false)
  return { val, nan: isNaNish };
}
export function compare(op, a, b) {
  const x = numeric(a), y = numeric(b);
  const ok = Z.Not(Z.Or(x.nan, y.nan));
  const r = op === ">" ? x.val.gt(y.val) : op === ">=" ? x.val.ge(y.val) : op === "<" ? x.val.lt(y.val) : x.val.le(y.val);
  return Z.And(ok, r);
}
// a + b for numbers (null counts as 0); otherwise a fresh value
export function plus(a, b, name) {
  const ta = tagTerm(a), tb = tagTerm(b);
  const r = sym(name);
  const isNumLike = (t) => Z.Or(t.eq(1), t.eq(2), t.eq(3));
  return { v: r, constraint: Z.Implies(Z.And(isNumLike(ta), isNumLike(tb)), Z.And(r.tag.eq(3), r.n.eq(numeric(a).val.add(numeric(b).val)))) };
}
// constraint that a value has a given JS type and simple facts
export const is = {
  nullish: (v) => Z.Or(tagTerm(v).eq(0), tagTerm(v).eq(1)),
  obj: (v) => tagTerm(v).eq(5),
  num: (v) => tagTerm(v).eq(3),
};
