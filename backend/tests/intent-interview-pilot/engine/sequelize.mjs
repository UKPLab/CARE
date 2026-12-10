// Library model for Sequelize (the ORM). Generic for any Sequelize app: it describes what
// the library does, not what any app does.
//   findOne / findByPk / findAll / count: a database row that may or may not exist; a found
//     row satisfies the query's where-clause. Unknown parts of a where-clause are left open.
//   create(values): a new instance with exactly the given values (no defaults yet), runs the
//     model's beforeCreate hooks, records the write, runs afterCreate hooks.
//   update(values, {where, individualHooks}): with individualHooks, runs beforeUpdate and
//     afterUpdate per found row with an instance whose _previousDataValues is the old row.
//   getAttributes(): the model's attributes (read from the loaded registry).
// The "situation" row: when a query looks a row of the situation's model up by an id that
// comes from the request input, the row is the situation's row (its state constrains Z3).
import { z, sym, C, truthy, strictEq, tagTerm, is, T } from "./values.mjs";
import { getField, addPc, addDecision, loc, clone } from "./symex.mjs";

const isInput = (v) => v?.t === "sym" && v.input;
const show = (v) => v?.t === "sym" ? v.name : v?.t === "str" ? JSON.stringify(v.v) : v?.t === "num" ? String(v.v) : v?.t ?? "?";

// constraints a where-clause puts on a row (unknown parts become open booleans)
function whereOf(eng, st, row, where) {
  const Z = z();
  if (!where || where.t !== "obj") return Z.Bool.const(`where_${Math.random()}`);
  const parts = [];
  for (const [k, v] of Object.entries(where.fields)) {
    if (k === "$Op.and" && v.arr) parts.push(Z.And(...v.arr.map((x) => whereOf(eng, st, row, x))));
    else if (k === "$Op.or" && v.arr) parts.push(Z.Or(...v.arr.map((x) => whereOf(eng, st, row, x))));
    else if (k.startsWith("$") || k.startsWith("<")) parts.push(Z.Bool.const(`where_${Math.random()}`));
    else if (v?.t === "obj" && !v.instanceOf) parts.push(Z.Bool.const(`where_${k}_${Math.random()}`));   // operators like {[Op.in]: [...]}
    else parts.push(strictEq(getField(st, row, k), v));
  }
  return parts.length ? Z.And(...parts) : Z.Bool.val(true);
}
// the id a where-clause asks for, also inside [Op.and]: [...]
function idOf(where) {
  if (where?.t !== "obj") return undefined;
  if (where.fields.id && !(where.fields.id.t === "obj" && !where.fields.id.instanceOf)) return where.fields.id;
  const and = where.fields["$Op.and"];
  if (and?.arr) for (const x of and.arr) { const i = idOf(x); if (i) return i; }
  return undefined;
}

// the database row a query may find
async function dbRow(eng, st, model, where) {
  const Z = z();
  const id = idOf(where);
  const sit = st.sit;
  const isTarget = sit && sit.model === model && (isInput(id) || sit.anyRow);
  const key = isTarget ? `TARGET:${model}` : `${model}|${show(id) ?? "query"}`;
  if (isInput(id)) st.inputModels = [...new Set([...(st.inputModels ?? []), model])];
  if (st.rows[key]) return st.rows[key];
  // the same row looked up again through another expression for the same id (Z3 proves equal)
  if (id && !isTarget) {
    for (const r of Object.values(st.rows)) {
      if (r.model !== model || !r.idValue) continue;
      if (!(await eng.sat([...st.facts, ...st.pc], Z.Not(strictEq(r.idValue, id))))) { st.rows = { ...st.rows, [key]: r }; return r; }
    }
  }
  const d = sym(isTarget ? `the ${model}` : `${model}(${id ? "id " + show(id) : "query"})`, { model, rowKey: key, idValue: id });
  const exists = d.tag.eq(T.obj);
  st.facts = [...st.facts, Z.Or(d.tag.eq(T.nul), exists)];
  // create every column of the row now, so its type fact is on this path and all later ones
  for (const k of Object.keys(eng.reg[model]?.types ?? {})) getField(st, d, k);
  for (const k of eng.reg[model]?.props?.primaryKeyAttributes ?? []) st.facts = [...st.facts, Z.Implies(exists, z().Not(is.nullish(getField(st, d, k))))];
  // the row looked up by an id has that id
  if (id) st.facts = [...st.facts, z().Implies(exists, strictEq(getField(st, d, "id"), id))];
  if (isTarget) st.facts = [...st.facts, sit.constraints(d, (k) => getField(st, d, k))];
  st.rows = { ...st.rows, [key]: d };
  return d;
}

async function find(eng, st, model, where, n, ctx, what) {
  const Z = z();
  const d = await dbRow(eng, st, model, where);
  const found = Z.And(d.tag.eq(T.obj), whereOf(eng, st, d, where));
  const out = [];
  for (const b of await eng.branch(found, st, `${what} on ${model} finds a row (${show(idOf(where)) !== "?" ? "id " + show(idOf(where)) : "query"})`, loc(ctx.file, n), "db")) {
    out.push({ st: b.st, v: b.val ? d : C.nul });
  }
  return out;
}

export async function sequelizeCall(eng, model, name, args, st, ctx, n) {
  const Z = z();
  const opts = (i) => args[i]?.t === "obj" ? args[i] : C.obj({});
  const reg = eng.reg[model];
  switch (name) {
    case "findOne": return find(eng, st, model, opts(0).fields.where, n, ctx, "findOne");
    case "findByPk": return find(eng, st, model, C.obj({ id: args[0] }), n, ctx, "findByPk");
    case "findAll": {
      const out = [];
      for (const r of await find(eng, st, model, opts(0).fields.where, n, ctx, "findAll")) {
        const len = sym(`${model}.findAll() length`);
        const c = r.v.t === "null" ? Z.And(len.tag.eq(T.num), len.n.eq(0)) : Z.And(len.tag.eq(T.num), len.n.ge(1));
        out.push({ st: addPc(r.st, c), v: C.obj({}, { lengthVal: len, rowsOf: model }) });   // rows: for-of gives row items
      }
      return out;
    }
    case "count": {
      const w = opts(0).fields.where;
      const v = sym(`count of ${model} rows with ${w?.t === "obj" ? Object.keys(w.fields).join(", ") : "query"}`);
      return [{ st: addPc(st, Z.And(v.tag.eq(T.num), v.n.ge(0))), v }];
    }
    case "getAttributes": return [{ st, v: C.obj(Object.fromEntries(reg.attributes.map((a) => [a, C.obj({})]))) }];
    case "create": {
      const values = args[0]?.t === "obj" ? args[0].fields : {};
      const inst = C.obj({ ...values }, { instanceOf: model });
      let outs = [{ st, v: inst }];
      outs = await runHooks(eng, model, "beforeCreate", inst, opts(1), outs);
      outs = outs.map((o) => o.thr ? o : { st: { ...o.st, effects: [...o.st.effects, { k: "write", op: "create", model, inst: inst.id, fields: snapshot(o.st, inst), where: loc(ctx.file, n) }] }, v: inst });
      outs = await runHooks(eng, model, "afterCreate", inst, opts(1), outs);
      return outs.map((o) => o.thr ? o : { st: o.st, v: inst });
    }
    case "update": {
      const values = args[0]?.t === "obj" ? args[0].fields : {};
      const o1 = opts(1);
      const where = o1.fields.where;
      const individual = o1.fields.individualHooks && truthyConst(o1.fields.individualHooks);
      const out = [];
      for (const r of await find(eng, st, model, where, n, ctx, "update")) {
        if (r.v.t === "null") { out.push({ st: r.st, v: C.obj({}, { arr: [C.num(0)] }) }); continue; }
        const d = r.v;
        const inst = C.obj({ ...values }, { instanceOf: model, base: d, prev: d });
        let outs = [{ st: r.st, v: inst }];
        if (individual) outs = await runHooks(eng, model, "beforeUpdate", inst, o1, outs);
        outs = outs.map((o) => {
          if (o.thr) return o;
          const fields = snapshot(o.st, inst);
          const st2 = { ...o.st, effects: [...o.st.effects, { k: "write", op: "update", model, rowKey: d.rowKey, fields, where: loc(ctx.file, n) }] };
          st2.overlay = { ...st2.overlay, [d.rowKey]: { ...(st2.overlay[d.rowKey] ?? {}), ...fields } };
          return { st: st2, v: inst };
        });
        if (individual) outs = await runHooks(eng, model, "afterUpdate", inst, o1, outs);
        out.push(...outs.map((o) => o.thr ? o : { st: o.st, v: C.obj({}, { arr: [C.num(1)] }) }));
      }
      return out;
    }
    case "destroy": return [{ st: { ...st, effects: [...st.effects, { k: "write", op: "delete", model, where: loc(ctx.file, n) }] }, v: C.num(1) }];
    case "upsert": return [{ st: { ...st, effects: [...st.effects, { k: "write", op: "upsert", model, fields: args[0]?.t === "obj" ? snapshot(st, args[0]) : {}, where: loc(ctx.file, n) }] }, v: sym(`${model}.upsert()`) }];
    default: return null;
  }
}
const truthyConst = (v) => v.t === "bool" ? v.v : v.t !== "undef" && v.t !== "null";
function snapshot(st, inst) {
  const out = {};
  for (const k of Object.keys(inst.fields)) out[k] = inst.fields[k];
  for (const [k, v] of Object.entries(st.overlay[inst.id] ?? {})) out[k] = v;
  return out;
}

async function runHooks(eng, model, hook, inst, options, outs) {
  const list = eng.reg[model]?.hooks?.[hook] ?? [];
  for (const h of list) {
    if (h.library) continue;
    const target = eng.fnFromRange(h);
    if (!target) continue;
    const next = [];
    for (const o of outs) {
      if (o.thr) { next.push(o); continue; }
      const st = o.st;
      st.effects = [...st.effects, { k: "hook", model, hook, where: `${h.file}:${h.line}` }];
      for (const r of await eng.invoke({ t: "fn", node: target.node, file: target.file, env: [] }, [inst, options], { t: "model", name: model }, st, `${model}.${hook}`)) next.push(r.thr ? r : { st: r.st, v: inst });
    }
    outs = next;
  }
  return outs;
}

export async function sequelizeInstanceCall(eng, inst, name, args, st, ctx, n) {
  const Z = z();
  switch (name) {
    case "get": return [{ st, v: inst }];
    case "changed": {
      const k = args[0]?.t === "str" ? args[0].v : null;
      if (!k || !inst.prev) return [{ st, v: sym(`${inst.instanceOf}.changed()`) }];
      const s = sym(`${inst.instanceOf}.changed(${k})`);
      return [{ st: addPc(st, Z.And(s.tag.eq(T.bool), s.b.eq(Z.Not(strictEq(getField(st, inst, k), getField(st, inst.prev, k)))))), v: s }];
    }
    case "setDataValue": {
      const k = args[0]?.t === "str" ? args[0].v : null;
      if (k) st.overlay = { ...st.overlay, [inst.id]: { ...(st.overlay[inst.id] ?? {}), [k]: args[1] } };
      return [{ st, v: C.undef }];
    }
    default: return null;
  }
}
