// Contracts for BASE methods only (Socket.js, MetaModel.js, Sequelize built-ins).
// Everything else (model statics, hooks, socket helpers) is followed automatically.
// Each contract names the source it summarises; its fingerprint (hash of that source)
// is checked on every run. A changed source = STALE: re-read it and update the contract.

import crypto from "node:crypto";
import * as walk from "acorn-walk";
import { V } from "./interp.mjs";

export const FINGERPRINTS = {
  "Socket.assertWriteAccess": { file: "webserver/Socket.js", method: "assertWriteAccess", sha: "" },
  "Socket.checkUserAccess": { file: "webserver/Socket.js", method: "checkUserAccess", sha: "" },
  "Socket.isAdmin": { file: "webserver/Socket.js", method: "isAdmin", sha: "" },
  "MetaModel.getByKey": { file: "db/MetaModel.js", method: "getByKey", sha: "" },
  "MetaModel.add": { file: "db/MetaModel.js", method: "add", sha: "" },
  "MetaModel.updateById": { file: "db/MetaModel.js", method: "updateById", sha: "" },
  "MetaModel.subselectFields": { file: "db/MetaModel.js", method: "subselectFields", sha: "" },
  "MetaModel.getAllByKey": { file: "db/MetaModel.js", method: "getAllByKey", sha: "" },
};

export function fingerprint(prog, entry) {
  const f = prog.file(entry.file);
  const m = f?.methods[entry.method];
  if (!m) return "MISSING";
  return crypto.createHash("sha1").update(f.src.slice(m.start, m.end)).digest("hex").slice(0, 12);
}

const isInputId = (v) => v?.t === "sym" && (v.input || /^data\./.test(v.s ?? ""));
const idText = (v) => v?.t === "row" ? v.ref : (v?.s ?? v?.c ?? v?.t);

// A row looked up by id: the situation's row when the id comes from the request input,
// otherwise a row whose existence is unknown (forks when used).
export function rowFor(table, idVal, st) {
  const sit = st.sit;
  if (isInputId(idVal)) (st.inputTables ??= new Set()).add(table);
  if (sit && sit.table === table && (isInputId(idVal) || sit.anyRow)) {
    st.rows ??= {};
    const cur = st.rows[table] ?? { state: sit.state, fields: { ...sit.fields } };
    st.rows[table] = cur;
    if (cur.state !== "active") return V.undef;              // missing, or deleted (skipped by reads)
    return V.row(table, `the ${table}`, { deleted: V.bool(false), ...cur.fields });
  }
  const key = `the ${table} row exists (looked up by ${idText(idVal)})`;
  const extra = sit?.others?.[table] ?? {};
  const known = st.facts.get(key) === true || st.assume.get(key) === true;
  // rows read through getById are never deleted (deleted rows are skipped)
  return V.row(table, table, { deleted: V.bool(false), ...extra }, known ? undefined : key);
}

export const contracts = {
  socket: {
    // Socket.assertWriteAccess(table, id): passes only when the row exists, is not deleted,
    // and the caller may write it (admin, own row, owner via accessMap, or a right).
    async assertWriteAccess(args, st, ctx, n) {
      const [tableV, idV] = args;
      const table = tableV?.s?.replace(/"/g, "") ?? "?";
      const where = `${ctx.file.rel}:${n.loc.start.line}`;
      const deny = (s, why) => ({ st: s, ctl: { k: "throw", key: "ACCESS_DENIED", why, line: n.loc.start.line, file: ctx.file.rel } });
      const row = rowFor(table, idV, st);
      const outs = [];
      let states = [];
      if (row.t === "undef") return [deny(st, "row missing or deleted")];
      if (row.existKey) {
        const a = this.branch(V.row(table, table, {}, row.existKey), st, n, ctx);
        for (const b of a) { if (!b.val) outs.push(deny(b.st, "row missing or deleted")); else { b.st.facts.set(row.existKey, true); states.push(b.st); } }
      } else states = [st];
      for (const s of states) {
        const who = V.sym(`caller may write the ${table} row (admin, its own user, owner of the parent row, or a right)`, { caller: true });
        for (const b of this.branch(who, s, n, ctx)) {
          if (!b.val) outs.push(deny(b.st, "caller not allowed"));
          else { b.st.effects.push({ k: "access", table, where }); outs.push({ st: b.st, v: V.undef }); }
        }
      }
      return outs;
    },
    async checkUserAccess(args, st) { return [{ st, v: V.sym(`caller is admin or is user ${idText(args[0])}`, { caller: true }) }]; },
    async isAdmin(args, st) { return [{ st, v: V.sym("caller is admin", { caller: true }) }]; },
    async emit(args, st, ctx, n) { st.effects.push({ k: "emit", event: args[0]?.s, where: `${ctx.file.rel}:${n.loc.start.line}` }); return [{ st, v: V.undef }]; },
    async sendToast(args, st, ctx, n) { st.effects.push({ k: "toast", key: args[0]?.s, where: `${ctx.file.rel}:${n.loc.start.line}` }); return [{ st, v: V.undef }]; },
  },
  model: {
    // MetaModel.getById / getByKey: the row, or nothing when missing or deleted (DB errors -> nothing).
    async getById(table, args, st) { return [{ st, v: rowFor(table, args[0], st) }]; },
    async getByKey(table, args, st) { return [{ st, v: rowFor(table, args[1], st) }]; },
    async findByPk(table, args, st) { return [{ st, v: rowFor(table, args[0], st) }]; },
    async findOne(table, args, st) { return [{ st, v: rowFor(table, V.sym(`query on ${table}`), st) }]; },
    async getAllByKey(table, args, st) { return [{ st, v: V.sym(`${table} rows`, { arr: true }) }]; },
    async getAll(table, args, st) { return [{ st, v: V.sym(`${table} rows`, { arr: true }) }]; },
    async findAll(table, args, st) { return [{ st, v: V.sym(`${table} rows`, { arr: true }) }]; },
    // Sequelize count: a number >= 0
    async count(table, args, st, ctx, n) {
      const w = args[0]?.fields?.where?.fields ?? {};
      const keys = Object.keys(w).join(", ");
      return [{ st, v: V.num("nonneg", `count of ${table} rows with the same ${keys}`) }];
    },
    // MetaModel.add: keeps only model fields (subselectFields fills nothing), sets hash,
    // runs beforeCreate with the instance, rethrows errors with the same message.
    async add(table, args, st, ctx, n) {
      const data = args[0]?.fields ?? {};
      const inst = V.obj({ ...data, hash: V.set("hash") });
      const outs = [];
      for (const r of await this.hook(table, "beforeCreate", inst, args[1] ?? V.obj({}), st)) {
        if (r.ctl) { outs.push(r); continue; }
        r.st.effects.push({ k: "write", op: "create", table, fields: summarize(inst.fields), where: `${ctx.file.rel}:${n.loc.start.line}` });
        const created = V.row(table, `new ${table}`, { ...inst.fields });
        outs.push({ st: r.st, v: created });
      }
      return outs;
    },
    // MetaModel.updateById: runs beforeUpdate / afterUpdate per row with the instance,
    // then returns the row (deleted rows included).
    async updateById(table, args, st, ctx, n) {
      const [idV, dataV] = args;
      const data = dataV?.fields ?? {};
      const before = rowFor(table, idV, st);
      const outs = [];
      const where = `${ctx.file.rel}:${n.loc.start.line}`;
      const oldFields = before.t === "row" ? { ...before.fields } : {};
      const ref = before.t === "row" ? before.ref : table;
      const inst = V.row(table, ref, { ...oldFields, ...data });
      inst.fields._previousDataValues = V.row(table, ref, { ...oldFields });
      let runs = await this.hook(table, "beforeUpdate", inst, args[2] ?? V.obj({}), st);
      const next = [];
      for (const r of runs) { if (r.ctl) next.push(r); else next.push(...await this.hook(table, "afterUpdate", inst, args[2] ?? V.obj({}), r.st)); }
      for (const r of next) {
        if (r.ctl) { outs.push(r); continue; }
        r.st.effects.push({ k: "write", op: "update", table, fields: summarize(data), target: before.t === "row" ? before.ref : idText(idV), where });
        if (r.st.rows?.[table] && st.sit?.table === table && before.ref === `the ${table}`) r.st.rows[table].fields = { ...r.st.rows[table].fields, ...data };
        const fields = { ...oldFields, ...data }; delete fields._previousDataValues;
        outs.push({ st: r.st, v: V.row(table, ref, fields) });
      }
      return outs;
    },
    async deleteById(table, args, st, ctx, n) {
      st.effects.push({ k: "write", op: "delete", table, target: idText(args[0]), where: `${ctx.file.rel}:${n.loc.start.line}` });
      return [{ st, v: V.undef }];
    },
  },
};

export function summarize(fields) {
  const out = {};
  for (const [k, v] of Object.entries(fields)) {
    if (k === "_previousDataValues") continue;
    out[k] = v?.t === "null" ? "empty" : v?.t === "undef" ? "not set" : v?.t === "num" ? (v.c === "zero" ? "0" : v.c === "pos" ? "above 0" : v.c === "nonneg" ? "0 or above" : "a number") + (v.s ? ` (${v.s})` : "") : v?.t === "set" ? `set (${v.s})` : v?.s ?? v?.t;
  }
  return out;
}
