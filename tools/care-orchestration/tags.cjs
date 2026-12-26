'use strict'

const { parse } = require('@vue/compiler-sfc')
const socketTags = ['socketEvent', 'useTransaction']
const modelTags = ['autoTable', 'publicTable', 'accessMap']
const usageTags = ['requiresRight', 'usesSetting', 'serviceCmd']
const managed = new Set([...socketTags, ...modelTags, ...usageTags, 'subscribeTable'])
const target = {
  socketEvent: 'event',
  subscribeTable: 'subs',
  requiresRight: 'access',
  usesSetting: 'setting',
  serviceCmd: 'command',
}
const line = (n) => n.loc.start.line
const literal = (n) =>
  n?.type === 'StringLiteral'
    ? n.value
    : n?.type === 'TemplateLiteral' && !n.expressions.length
      ? n.quasis[0].value.cooked
      : undefined
const key = (n) => (n?.computed ? literal(n.key) : (n?.key?.name ?? literal(n?.key)))
const member = (n) => (n?.computed ? literal(n.property) : (n?.property?.name ?? n?.name))
const field = (obj, name) => obj?.properties?.find((p) => key(p) === name)?.value
const call = (n) => n.type === 'CallExpression' || n.type === 'OptionalCallExpression'
const token = /^[a-zA-Z0-9_.:-]+$/
const tagLine = /^\s*\*?\s*@(\w+)\b\s*(.*?)\s*$/

const ACCESS_GUARD_RE =
  /^(isAdmin|isAdminInUserRoles|(?:has|check|assert|validate|filter|ensure)\w*(?:Access|Permission|AccessMap|Right))$/

// All edits are confined to JSDoc. Never evaluate CARE code or write the checkout.
function inspect({ file, src, ast, walk, add, sfc: descriptor, resolver, sync = false, emitMissingMirror = false }) {
  if (!ast) return src
  const vue = file.endsWith('.vue')
  const sfc = vue && (descriptor || parse(src, { filename: file }).descriptor)
  const offset = (sfc?.script || sfc?.scriptSetup)?.loc.start.offset || 0
  const nl = src.includes('\r\n') ? '\r\n' : '\n'
  const edits = []
  const docs = new Map()
  const warn = (key, node, text, refs = []) => add('warning', key, line(node), text, refs)
  for (const c of ast.comments || []) {
    if (c.type !== 'CommentBlock' || !c.value.startsWith('*')) continue
    const entries = []
    docs.set(c.start, entries)
    c.value.split(/\r?\n/).forEach((row, i) => {
      const match = row.match(tagLine)
      if (!match) return
      const [, name, value] = match
      if (!managed.has(name) && !name.startsWith('care')) return
      entries.push({ name, value, i })
      const links = target[name] && token.test(value) ? [target[name] + ':' + value] : []
      add('tag', name, line(c) + i, '@' + name + ' ' + value, links)
      if (name.startsWith('care') && !value) add('warning', 'docs', line(c) + i, 'Empty @' + name, [])
    })
  }

  function resolvedStrings(node) {
    const lit = literal(node)
    if (lit !== undefined) return { values: [lit], exact: true }
    if (resolver && node) return resolver.resolveValues(node)
    return { values: [], exact: false }
  }
  function isThisUserId(n) {
    return (
      (n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression') &&
      n.object?.type === 'ThisExpression' &&
      !n.computed &&
      n.property?.name === 'userId'
    )
  }
  function isUserIdProp(n) {
    return (
      (n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression') &&
      !n.computed &&
      n.property?.name === 'userId'
    )
  }
  // An unresolved value protects that tag from removals. A literal in another
  // branch is still useful evidence, but is never evidence about the dynamic one.
  function scope(node, tags, links) {
    const expected = new Map(tags.map((t) => [t, new Set()]))
    const uncertain = new Set()
    const comment = node.leadingComments?.at(-1)
    const doc = docs.has(comment?.start) ? comment : null
    const entries = docs.get(doc?.start) || []
    function fact(name, value, source) {
      if (typeof value !== 'string' || !token.test(value)) {
        uncertain.add(name)
        warn(
          'tag-unresolved',
          source,
          'Cannot infer @' + name + ' from dynamic or unsupported expression',
          links,
        )
      } else expected.get(name).add(value)
    }
    function factExpr(name, exprNode, source) {
      const res = resolvedStrings(exprNode)
      if (res.values.length && res.exact && res.values.every((v) => token.test(v))) {
        for (const v of res.values) expected.get(name).add(v)
      } else {
        fact(name, undefined, source)
      }
    }
    function syncTags() {
      const remove = new Set(),
        append = []
      const wantMissing = Boolean(sync || emitMissingMirror)
      for (const [name, values] of expected) {
        const remaining = new Set(values)
        for (const { value, i } of entries.filter((t) => t.name === name)) {
          if (remaining.delete(value)) continue
          if (value && !token.test(value)) {
            if (!uncertain.has(name) && !values.has(value.split(/\s/)[0]))
              add(
                'warning',
                'docs',
                line(doc) + i,
                'Review annotated @' + name + ' ' + value + ' manually',
                links,
              )
            else remaining.delete(value.split(/\s/)[0])
            continue
          }
          if (uncertain.has(name)) continue
          remove.add(i)
          add('warning', 'tag-drift', line(doc) + i, 'Stale or duplicate @' + name + ' ' + value, links)
        }
        if (wantMissing) {
          for (const value of [...remaining].sort()) {
            append.push('@' + name + ' ' + value)
            warn('tag-drift', node, 'Missing @' + name + ' ' + value, links)
          }
        }
      }
      if (!remove.size && !append.length) return
      const start = offset + (doc || node).start
      const indent = src.slice(src.lastIndexOf('\n', start - 1) + 1, start).match(/^\s*/)[0]
      const prefix = indent + ' * '
      const newLines = append.map((t) => prefix + t)
      if (!doc) {
        edits.push([start, start, ['/**', ...newLines, indent + ' */', indent].join(nl)])
        return
      }
      const rows = doc.value.split(/\r?\n/)
      const body = rows.filter((_, i) => !remove.has(i))
      if (remove.has(0)) body.unshift('*')
      if (!body.at(-1)?.trim()) body.pop()
      const text = '/*' + [...body, ...newLines, indent + ' '].join(nl) + '*/'
      edits.push([start, offset + doc.end, text])
    }
    return { fact, factExpr, sync: syncTags, links, entries }
  }

  function hasGuardInNode(root, methodMap = null, depth = 0) {
    let found = false
    let selfLookup = false
    const selfVars = new Set()
    let hasOtherWrite = false
    let hasSelfWrite = false
    walk(root, (n) => {
      if (found) return
      if (
        n.type === 'BinaryExpression' &&
        ['===', '!==', '==', '!='].includes(n.operator) &&
        ((isThisUserId(n.left) && (isUserIdProp(n.right) || n.right?.name === 'userId')) ||
          (isThisUserId(n.right) && (isUserIdProp(n.left) || n.left?.name === 'userId')))
      ) {
        found = true
        return
      }
      if (n.type === 'VariableDeclarator' && n.id?.type === 'Identifier' && n.init) {
        let assignsSelf = false
        walk(n.init, (sub) => {
          if (sub.type === 'ObjectProperty' && key(sub) === 'userId' && isThisUserId(sub.value))
            assignsSelf = true
        })
        if (assignsSelf) selfVars.add(n.id.name)
      }
      if (!call(n)) return
      const op = member(n.callee)
      const receiver = n.callee.object
      if (['hasAccess', 'hasAccessByUserRoles', 'auth/checkRight'].includes(op) || ACCESS_GUARD_RE.test(op)) {
        found = true
        return
      }
      // Self-scoped fetch: `this.models['user'].getById(this.userId)`
      if (
        op === 'getById' &&
        member(receiver?.object) === 'models' &&
        isThisUserId(n.arguments?.[0])
      ) {
        selfLookup = true
      }
      if (
        member(receiver?.object) === 'models' &&
        ['add', 'create', 'bulkCreate', 'update', 'updateById', 'deleteById', 'destroy', 'upsert'].includes(op)
      ) {
        let localSelf = false
        for (const arg of n.arguments || []) {
          if (isThisUserId(arg) || (arg?.type === 'Identifier' && selfVars.has(arg.name))) localSelf = true
          walk(arg, (sub) => {
            if (sub.type === 'ObjectProperty' && key(sub) === 'userId' && isThisUserId(sub.value))
              localSelf = true
          })
        }
        if (localSelf) hasSelfWrite = true
        else hasOtherWrite = true
      }
      // 1-hop same-file delegated access check: `this.<helper>(...)`
      if (
        depth < 1 &&
        methodMap &&
        receiver?.type === 'ThisExpression' &&
        op &&
        methodMap.has(op)
      ) {
        if (hasGuardInNode(methodMap.get(op).body, methodMap, depth + 1)) found = true
      }
    })
    return found || (hasSelfWrite && !hasOtherWrite) || selfLookup
  }

  function usages(root, ctx, tx, handler = false, methodMap = null) {
    let guard = false
    const writes = []
    walk(root, (n) => {
      if (n.computed && member(n.object) === 'settings') ctx.factExpr('usesSetting', n.property, n)
      if (!call(n)) return
      const op = member(n.callee),
        receiver = n.callee.object
      const [first, second] = n.arguments
      if (['hasAccess', 'hasAccessByUserRoles', 'auth/checkRight'].includes(op)) {
        ctx.factExpr('requiresRight', op === 'hasAccessByUserRoles' ? second : first, n)
        guard = true
      }
      if (ACCESS_GUARD_RE.test(op)) guard = true
      if (
        /^settings\/getValue/.test(op) ||
        (op === 'get' && member(receiver) === 'setting' && member(receiver.object) === 'models')
      )
        ctx.factExpr('usesSetting', first, n)
      if (
        ['emit', 'emitWithAck'].includes(op) &&
        member(receiver) === '$socket' &&
        literal(first) === 'serviceCommand'
      )
        ctx.factExpr('serviceCmd', field(second, 'command'), n)
      if (
        handler &&
        member(receiver?.object) === 'models' &&
        ['add', 'create', 'bulkCreate', 'update', 'updateById', 'deleteById', 'destroy', 'upsert'].includes(
          op,
        )
      ) {
        writes.push(n)
        const options = n.arguments[op === 'updateById' ? 2 : op === 'destroy' ? 0 : 1]
        const forwarded =
          options &&
          (options.type !== 'ObjectExpression' ||
            options.properties.some((p) => key(p) === 'transaction' || p.type === 'SpreadElement'))
        if (tx === true && !forwarded)
          warn(
            'transaction',
            n,
            op + ' has no visible transaction forwarding in a transactional handler',
            ctx.links,
          )
      }
    })
    if (writes.length && !guard && !hasGuardInNode(root, methodMap))
      warn(
        'access',
        writes[0],
        'Direct model write without visible access helper. Check ownership or delegated checks.',
        ctx.links,
      )
    if (writes.length > 1 && tx === false)
      warn(
        'transaction',
        writes[1],
        'Multiple write sites with useTransaction=false. Review atomicity or local transactions.',
        ctx.links,
      )
  }

  function socket(cls) {
    const methods = cls.body.body.filter((n) => n.type === 'ClassMethod' && !n.static)
    const methodMap = new Map(methods.map((m) => [key(m), m]))
    const registrations = new Map()
    let unknown = false
    walk(cls.body, (n) => {
      if (!call(n) || member(n.callee) !== 'createSocket' || n.callee.object.type !== 'ThisExpression') return
      const [event, fn, , flag] = n.arguments
      const method =
        fn?.object?.type === 'ThisExpression' && member(fn) && methods.find((m) => key(m) === member(fn))
      if (!method) {
        unknown = true
        warn(
          'tag-unresolved',
          n,
          'No local method for createSocket',
          literal(event) ? ['event:' + literal(event)] : [],
        )
        return
      }
      const rows = registrations.get(method) || []
      rows.push({
        n,
        event: literal(event),
        tx: !flag ? false : flag.type === 'BooleanLiteral' ? flag.value : null,
      })
      registrations.set(method, rows)
    })
    for (const method of methods) {
      const rows = registrations.get(method) || []
      const links = ['symbol:' + key(method), ...rows.filter((r) => r.event).map((r) => 'event:' + r.event)]
      const ctx = scope(method, rows.length ? [...socketTags, ...usageTags] : socketTags, links)
      if (!rows.length) {
        if (!unknown) ctx.sync()
        continue
      }
      for (const row of rows) ctx.fact('socketEvent', row.event, row.n)
      const tx = rows.every((r) => r.tx === rows[0].tx) ? rows[0].tx : null
      ctx.fact('useTransaction', tx == null ? null : String(tx), rows[0].n)
      for (const { name, value } of ctx.entries) {
        if (name === 'careTx' && tx != null && /^(true|false)$/.test(value) && value !== String(tx))
          warn(
            'docs',
            method,
            '@careTx ' + value + ' conflicts with createSocket useTransaction=' + tx,
            links,
          )
      }
      if (tx && method.params.length < 2 && !method.params.some((p) => p.type === 'RestElement'))
        warn(
          'transaction',
          method,
          'Transactional handler has no explicit options parameter. Check how it receives the transaction.',
          links,
        )
      usages(method.body, ctx, tx, true, methodMap)
      ctx.sync()
    }
  }

  function model(cls) {
    const links = [
      'model:' +
        file
          .split(/[\\/]/)
          .pop()
          .replace(/\.m?js$/, ''),
    ]
    const ctx = scope(cls, modelTags, links)
    for (const prop of cls.body.body.filter((n) => n.static && modelTags.includes(key(n)))) {
      const tag = key(prop)
      if (tag === 'autoTable' && prop.value?.type === 'ObjectExpression') {
        ctx.fact(tag, 'true', prop)
        for (const rel of prop.value.properties) {
          const kind = key(rel)
          if (!['foreignTables', 'parentTables'].includes(kind) || !rel.value?.elements) {
            ctx.fact(tag, null, rel)
            continue
          }
          for (const rule of rel.value.elements) {
            const table = literal(field(rule, 'table')),
              by = literal(field(rule, 'by'))
            ctx.fact(
              tag,
              table && (!field(rule, 'by') || by) ? [kind, table, by].filter(Boolean).join(':') : null,
              rule || prop,
            )
          }
        }
        continue
      }
      if (tag !== 'accessMap') {
        ctx.fact(tag, prop.value?.type === 'BooleanLiteral' ? String(prop.value.value) : null, prop)
        if (
          tag === 'publicTable' &&
          prop.value?.value === true &&
          !ctx.entries.some((t) => t.name === 'careAccess' && t.value)
        )
          warn(
            'access',
            prop,
            'publicTable=true. Review visibility and document the intended scope in @careAccess.',
            links,
          )
        continue
      }
      if (!prop.value?.elements) ctx.fact(tag, null, prop)
      for (const rule of prop.value?.elements || []) {
        const names = ['right', 'table'].filter((k) => field(rule, k))
        if (!names.length) ctx.fact(tag, null, rule || prop)
        for (const name of names) {
          const value = literal(field(rule, name))
          ctx.fact(tag, value && name + ':' + value, rule)
        }
      }
    }
    ctx.sync()
  }

  if (vue) {
    const node = ast.program.body.find((n) => n.type === 'ExportDefaultDeclaration')
    const obj =
      node?.declaration?.callee?.name === 'defineComponent'
        ? node.declaration.arguments[0]
        : node?.declaration
    if (obj?.type === 'ObjectExpression') {
      const owner = literal(field(obj, 'name')) || file.split(/[\\/]/).pop().slice(0, -4)
      const ctx = scope(node, ['subscribeTable', ...usageTags], ['component:' + owner])
      const tables = field(obj, 'subscribeTable')
      if (
        !tables &&
        obj.properties.some((p) => p.type === 'SpreadElement') &&
        ctx.entries.some((t) => t.name === 'subscribeTable')
      )
        ctx.fact('subscribeTable', null, obj)
      if (tables && !tables.elements) ctx.fact('subscribeTable', null, tables)
      for (const item of tables?.elements || [])
        ctx.fact('subscribeTable', literal(item) || literal(field(item, 'table')), item || tables)
      usages(obj, ctx)
      ctx.sync()
    }
  } else
    walk(ast, (n) => {
      if (n.type !== 'ClassDeclaration' && n.type !== 'ClassExpression') return
      if (n.superClass?.name === 'Socket') socket(n)
      if (n.superClass?.name === 'MetaModel') model(n)
      if (n.superClass?.name === 'Service') {
        for (const method of n.body.body.filter((m) => key(m) === 'command' && m.type === 'ClassMethod')) {
          const ctx = scope(method, usageTags, ['symbol:command'])
          walk(method.body, (part, parent) => {
            if (part.type === 'SwitchCase' && parent.discriminant?.name === 'command' && part.test)
              ctx.fact('serviceCmd', literal(part.test), part)
            if (
              part.type === 'BinaryExpression' &&
              ['===', '=='].includes(part.operator) &&
              part.left.name === 'command'
            )
              ctx.fact('serviceCmd', literal(part.right), part)
            if (part.type === 'VariableDeclarator' && part.id.name === 'handlers')
              for (const h of part.init?.properties || []) ctx.fact('serviceCmd', key(h), h)
          })
          usages(method.body, ctx)
          ctx.sync()
        }
      }
    })
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0]))
    src = src.slice(0, start) + text + src.slice(end)
  return src
}

module.exports = { inspect }
