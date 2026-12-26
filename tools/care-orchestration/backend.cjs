'use strict'

// Keep call sites separate from declarations. Links express references, never
// proof of authorization, transaction coverage, or the current database state.
module.exports = function backend({ file, src, ast, walk, add, resolver }) {
  const path = file.replaceAll('\\', '/')
  const stem = path
    .split('/')
    .pop()
    .replace(/\.m?js$/, '')
  const migration = path.includes('/migrations/')
  const modelFile = path.includes('/db/models/') || stem === 'MetaModel'
  const rpcFile = path.includes('/rpcs/') || stem === 'RPC'
  const serviceFile = path.includes('/services/') || stem === 'Service'
  const isFrameworkBase =
    path === 'backend/webserver/Socket.js' ||
    path === 'backend/webserver/RPC.js' ||
    path === 'backend/webserver/Server.js' ||
    path === 'backend/db/MetaModel.js' ||
    path === 'backend/db/index.js'
  const isTestFile = /(?:^|\/)(?:tests?|__tests__)(?:\/|$)|\.(?:test|spec)\.[cm]?js$/.test(path)
  const line = (n) => n.loc.start.line
  const span = (n) => line(n) + '-' + n.loc.end.line
  const show = (n, limit = 145) => {
    if (!n) return ''
    const s = src.slice(n.start, Math.min(n.end, n.start + 4 * limit)).replace(/\s+/g, ' ')
    return s.length > limit || n.end > n.start + 4 * limit ? s.slice(0, limit) + '…' : s
  }
  const member = (n) => n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression'
  const call = (n) => n?.type === 'CallExpression' || n?.type === 'OptionalCallExpression'
  const key = (n) => (n?.computed ? n.key?.value : (n?.key?.name ?? n?.key?.value))
  function prop(n, k) {
    return n?.properties?.findLast((p) => key(p) === k)?.value
  }
  const nodes = [],
    parents = new Map(),
    methods = new Map(),
    constants = new Map()
  // Resolve only unambiguous, in-scope const declarations. Never evaluate project code.
  const declarations = new Set()
  walk(ast, (n, p) => {
    nodes.push(n)
    parents.set(n, p)
    if (n.type === 'VariableDeclarator' && n.id.name) {
      if (p?.kind === 'const' && !declarations.has(n.id.name)) constants.set(n.id.name, n)
      else constants.delete(n.id.name)
      declarations.add(n.id.name)
    }
    if (n.type === 'ClassMethod' || n.type === 'ObjectMethod') methods.set(key(n), n)
    if (n.type === 'FunctionDeclaration' && n.id) methods.set(n.id.name, n)
  })
  function resolve(n) {
    const declaration = n?.type === 'Identifier' && constants.get(n.name)
    if (!declaration || n.start <= declaration.end) return n
    const scope = parents.get(parents.get(declaration))
    for (let p = parents.get(n); p; p = parents.get(p)) {
      if (p === scope) return declaration.init
      if (p.params?.some((arg) => arg.name === n.name)) return n
    }
    return n
  }
  function literal(node) {
    const n = resolve(node)
    if (n?.type === 'StringLiteral') return n.value
    if (n?.type === 'TemplateLiteral' && !n.expressions.length) return n.quasis[0].value.cooked
    if (member(n) && !n.computed) {
      const object = resolve(n.object)
      if (object?.type === 'ObjectExpression') return literal(prop(object, n.property.name))
    }
    if (resolver && node) {
      const res = resolver.resolveValues(node)
      if (res.exact && res.values.length === 1) return res.values[0]
    }
  }
  function literals(node) {
    const single = literal(node)
    if (single != null) return { values: [single], exact: true }
    if (resolver && node) return resolver.resolveValues(node)
    return { values: [], exact: false }
  }
  const name = (n) => (member(n) ? (n.computed ? literal(n.property) : n.property.name) : n?.name)
  const field = (n, k) => literal(prop(n, k))
  const cls = nodes.find((n) => /^Class(Declaration|Expression)$/.test(n.type))?.id?.name || stem
  const init =
    modelFile && nodes.find((n) => call(n) && name(n.callee) === 'init' && prop(n.arguments[1], 'modelName'))
  const model = init ? field(init.arguments[1], 'modelName') || stem : stem
  const registrations = new Map()
  function context(node) {
    for (let n = node; n; n = parents.get(n)) {
      if (n.type.endsWith('Method')) return key(n)
      if (n.type === 'FunctionDeclaration') return n.id?.name
      if (n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression') {
        const p = parents.get(n)
        if (p?.type === 'VariableDeclarator') return p.id.name
        if (p?.type === 'ObjectProperty') return key(p)
      }
    }
    return stem
  }
  function record(n, kind, value, detail, links = []) {
    const caller = context(n) || stem
    const refs = new Set(links)
    if (caller !== stem) refs.add('symbol:' + caller)
    if (modelFile) refs.add('model:' + model)
    if (migration) refs.add('migration:' + stem)
    for (let parent = n; parent; parent = parents.get(parent)) {
      for (const event of registrations.get(parent) || []) refs.add('event:' + event)
    }
    if (!value) {
      if (isFrameworkBase && ['event', 'access', 'model', 'rpc', 'rpcClass', 'service'].includes(kind)) return
      detail = 'dynamic ' + kind + ' ' + detail
      value = kind
      kind = 'warning'
    }
    refs.delete(kind + ':' + value)
    const summary = detail.startsWith(caller + ' ') ? detail : caller + ' ' + detail
    add(kind, String(value), line(n), summary, [...refs])
  }

  for (const n of nodes) {
    if (!call(n) || name(n.callee) !== 'createSocket') continue
    // Ignore local test factory helpers like `createSocket({ userId })` — real registrations are `this.createSocket(...)`.
    if (isTestFile && !member(n.callee)) continue
    const [eventNode, handler, , flag] = n.arguments
    const event = literal(eventNode),
      method = name(handler)
    const body = methods.get(method) || (resolve(handler)?.body && resolve(handler))
    const useTx = flag ? show(resolve(flag)) : 'false (default)'
    const detail =
      'createSocket ' +
      show(eventNode) +
      ' handler ' +
      (method || 'inline') +
      (body ? ' L' + span(body) : ' unresolved ' + show(handler)) +
      ' useTransaction=' +
      useTx
    record(n, 'event', event, detail, method ? ['symbol:' + method] : [])
    if (event && path.startsWith('backend/webserver/sockets/')) {
      const arg = flag && resolve(flag)
      const mode = !flag ? 'default' : arg?.type === 'BooleanLiteral' ? String(arg.value) : 'dynamic'
      add('registration', event, line(n), mode, ['event:' + event])
    }
    if (event && body) {
      if (!registrations.has(body)) registrations.set(body, [])
      registrations.get(body).push(event)
    }
  }

  function schema(n) {
    const emit = (node, description, links) => record(node, 'model', model, description, links)
    if (n === init) {
      const [columns, options] = n.arguments
      const cols = resolve(columns)?.properties || []
      emit(
        n,
        cls +
          '.init tableName=' +
          (field(options, 'tableName') || '?') +
          ' columns ' +
          cols.map((c) => key(c) || show(c)).join(', '),
        ['symbol:' + cls],
      )
      for (const c of cols) {
        const column = key(c)
        record(c, 'column', column && model + '.' + column, show(c, 220))
      }
      for (const h of prop(options, 'hooks')?.properties || []) {
        emit(h, 'hook ' + key(h) + ' L' + span(h), ['symbol:' + key(h)])
      }
    }
    if (n.type === 'ClassProperty' && n.static) {
      const k = key(n)
      if (k === 'fields') {
        const fields = resolve(n.value)?.elements || []
        emit(n, 'fields ' + (fields.map((f) => field(f, 'key') || show(f, 45)).join(', ') || show(n.value)))
        for (const f of fields) {
          if (!f) continue
          const table = field(prop(f, 'options'), 'table')
          record(
            f,
            'field',
            field(f, 'key') && model + '.' + field(f, 'key'),
            show(f, 200),
            table ? ['model:' + table] : [],
          )
        }
      } else if (k === 'accessMap') {
        emit(n, show(n, 300))
        for (const rule of resolve(n.value)?.elements || []) {
          if (!rule) continue
          const right = field(rule, 'right'),
            table = field(rule, 'table')
          if (right || prop(rule, 'right')) record(rule, 'access', right, 'accessMap ' + show(rule))
          if (table) emit(rule, 'accessMap ' + show(rule), ['model:' + table])
        }
      } else if (['autoTable', 'publicTable', 'cache'].includes(k)) {
        if (k === 'autoTable' && modelFile) {
          const config = resolve(n.value)
          const mode =
            config?.type === 'ObjectExpression'
              ? 'configured'
              : config?.type === 'BooleanLiteral'
                ? String(config.value)
                : 'dynamic'
          add('autoTable', model, line(n), mode, ['model:' + model])
        }
        const tables = ['foreignTables', 'parentTables'].flatMap((rel) =>
          (prop(n.value, rel)?.elements || []).map((t) => field(t, 'table')).filter(Boolean),
        )
        emit(
          n,
          show(n, 260),
          tables.map((t) => 'model:' + t),
        )
      }
    }
    if (n.type === 'AssignmentExpression' && name(n.left) === 'cache') emit(n, show(n))
    if (!call(n)) return
    const op = name(n.callee)
    if (['belongsTo', 'hasOne', 'hasMany', 'belongsToMany'].includes(op)) {
      const target = name(n.arguments[0])
      emit(n, 'association ' + show(n, 250), target ? ['model:' + target] : [])
    }
    if (op === 'addHook' || name(n.callee.object) === 'cache') emit(n, show(n))
  }

  // Follow inline rows and the common const rows.map(...) / Promise.all(...)
  // forms. A row is evidence for a seed input, not a simulated migration.
  const seedKinds = new Map([
    ['user_right', ['access', 'name']],
    ['role_right_matching', ['access', 'userRightName']],
    ['setting', ['setting', 'key']],
    ['nav_element', ['nav', 'path']],
    ['nav_group', ['nav', 'name']],
    ['workflow', ['workflow', 'name']],
    ['workflow_step', ['workflow', 'name']],
    ['user_role', ['role', 'name']],
  ])
  function seedProperties(n, fields = new Map()) {
    for (const p of n?.properties || []) {
      if (p.type === 'SpreadElement') {
        const source = resolve(p.argument)
        if (source?.type === 'ObjectExpression') seedProperties(source, fields)
        else fields.clear() // Unknown spread may override any preceding key.
      } else if (key(p) == null) fields.clear()
      else fields.set(key(p), p)
    }
    return [...fields.values()]
  }
  function seeds(node, table, direction, seen = new Set()) {
    const n = resolve(node)
    if (!n || seen.has(n) || !seedKinds.has(table)) return
    seen.add(n)
    const visit = (x) => seeds(x, table, direction, seen)
    if (n.type === 'AwaitExpression') return visit(n.argument)
    if (n.type === 'ArrayExpression') return n.elements.forEach(visit)
    if (n.type === 'SpreadElement') return visit(n.argument)
    if (call(n) && name(n.callee) === 'all') return visit(n.arguments[0])
    if (call(n) && name(n.callee) === 'map') {
      const source = resolve(n.callee.object)
      if (
        source?.type === 'ArrayExpression' &&
        source.elements.some((e) => resolve(e)?.type === 'ObjectExpression')
      )
        return visit(source)
      return visit(n.arguments[0]?.body)
    }
    if (n.type !== 'ObjectExpression') return
    const [kind, identifier] = seedKinds.get(table)
    const row = { properties: seedProperties(n) }
    const value = field(row, identifier) || (table === 'nav_element' && field(row, 'name'))
    if (!value) {
      if (prop(row, identifier)) record(n, 'warning', 'seed', direction + ' dynamic ' + table + ' ' + show(n))
      return
    }
    const details = row.properties.filter((p) =>
      [
        'name',
        'role',
        'path',
        'component',
        'groupId',
        'admin',
        'type',
        'onlyAdmin',
        'allowUserOverride',
        'stepType',
        'sourceName',
        'displayName',
        'showInWizard',
        'displayGroup',
        'requiredInWizard',
        'wizardOrder',
      ].includes(key(p)),
    )
    record(
      n,
      kind,
      value,
      direction + ' seed input ' + table + ' ' + value + ' ' + details.map((p) => show(p, 75)).join(' '),
      ['model:' + table],
    )
    if (table === 'workflow') {
      const source = field(row, 'sourceName')
      if (source) record(n, 'workflow', value, direction + ' source ' + source, ['workflow:' + source])
      for (const step of prop(row, 'steps')?.elements || []) {
        if (step)
          record(step, 'workflow', value, direction + ' step ' + show(step, 210), ['model:workflow_step'])
      }
    }
  }
  function migrationOp(n) {
    const op = name(n.callee),
      args = n.arguments
    const receiver = name(n.callee.object)
    if (receiver !== 'queryInterface' && !(receiver === 'sequelize' && op === 'query')) return
    const direction = context(n)
    if (op === 'query') {
      record(n, 'migration', stem, 'SQL ' + show(args[0], 200))
      if (!literal(args[0])) record(n, 'warning', 'SQL', 'dynamic SQL ' + show(args[0], 90))
      return
    }
    const target = args[op === 'select' ? 1 : 0],
      table = literal(target)
    const detail =
      op === 'createTable'
        ? 'columns ' + (args[1]?.properties || []).map(key).join(', ')
        : args
            .slice(op === 'select' ? 2 : 1)
            .map((a) => show(a, 95))
            .join(' ')
    record(n, 'migration', stem, op + ' ' + show(target) + ' ' + detail, table ? ['model:' + table] : [])
    if (!table) record(n, 'warning', 'migration', 'dynamic table ' + show(n))
    if (op === 'bulkInsert') seeds(args[1], table, direction)
  }

  // Describe the syntax at the call site. Passing options alone is weaker
  // evidence than an explicit transaction property.
  function forwarding(args) {
    const hints = []
    for (const arg of args) {
      if (['transaction', 'options', 'tx'].includes(name(arg))) hints.push(show(arg, 60))
      for (const p of arg?.properties || []) {
        if (key(p) === 'transaction' || (p.type === 'SpreadElement' && name(p.argument) === 'options')) {
          hints.push(show(p, 80))
        }
      }
    }
    return hints.join(', ')
  }

  function registryReference(n) {
    const registry = name(n.object)
    if (registry === 'settings' && n.computed) record(n, 'setting', name(n), show(n))
    if (registry === 'rights' && n.computed) record(n, 'access', name(n), show(n))
    if (!['models', 'services', 'rpcs'].includes(registry)) return
    const kind = registry === 'models' ? 'model' : registry === 'services' ? 'service' : 'rpcClass'
    const parent = parents.get(n),
      grandparent = parents.get(parent)
    const invocation = member(parent) && call(grandparent) && grandparent.callee === parent
    const op = invocation && name(parent)
    const links = op ? ['symbol:' + op] : []
    const target = invocation ? grandparent : n
    const hint = invocation && forwarding(target.arguments)
    record(n, kind, name(n), show(target) + (hint ? ' passes ' + hint : ''), links)
    if (name(n) === 'setting' && ['get', 'set'].includes(op)) {
      const vals = literals(target.arguments[0])
      if (vals.values.length) {
        for (const v of vals.values) record(n, 'setting', v, show(target), ['model:setting'])
      } else {
        record(n, 'setting', null, show(target), ['model:setting'])
      }
    }
  }

  function service(n) {
    const links = ['service:' + cls]
    if (n.type === 'ObjectProperty' && ['cmdTypes', 'resTypes'].includes(key(n))) {
      const kind = key(n) === 'cmdTypes' ? 'command' : 'response'
      for (const item of resolve(n.value)?.elements || []) {
        if (item) record(item, kind, literal(item), cls + ' ' + key(n) + ' ' + show(item), links)
      }
    }
    if (n.type === 'SwitchCase' && name(parents.get(n)?.discriminant) === 'command' && n.test) {
      record(n, 'command', literal(n.test), cls + ' L' + span(n) + ' ' + show(n), links)
    }
    if (n.type === 'BinaryExpression' && ['==', '==='].includes(n.operator) && name(n.left) === 'command') {
      record(n, 'command', literal(n.right), cls + ' ' + show(n), links)
    }
    if (n.type === 'VariableDeclarator' && n.id.name === 'handlers' && context(n) === 'command') {
      for (const h of n.init?.properties || []) record(h, 'command', key(h), cls + ' ' + show(h), links)
    }
  }

  function callSite(n) {
    const op = name(n.callee),
      receiver = n.callee.object,
      obj = name(receiver)
    const args = n.arguments,
      first = literal(args[0])
    if (rpcFile && ['emit', 'request', 'on'].includes(op)) {
      record(n, 'rpc', first, cls + ' ' + show(n), ['rpcClass:' + cls])
    } else if (op === 'emit' || op === 'emitDoc' || (op === 'on' && ['io', 'socket'].includes(obj))) {
      record(n, 'event', op === 'emitDoc' ? literal(args[1]) : first, show(n))
    }
    if (
      ['router', 'app'].includes(obj) &&
      ['get', 'post', 'put', 'patch', 'delete', 'all', 'use'].includes(op)
    ) {
      if (op !== 'use' || first) record(n, 'route', first, op.toUpperCase() + ' L' + span(n) + ' ' + show(n))
    }
    if (op === 'hasAccess' || op === 'hasAccessByUserRoles') {
      const rightArg = op === 'hasAccess' ? args[0] : args[1]
      const vals = literals(rightArg)
      if (vals.values.length) {
        for (const v of vals.values) record(n, 'access', v, show(n))
      } else {
        record(n, 'access', null, show(n))
      }
    } else if (
      /^(isAdmin|isAdminInUserRoles|(?:has|check|assert|validate|filter|ensure)\w*(?:Access|Permission|AccessMap|Right))$/.test(
        op,
      )
    ) {
      record(n, 'access', op, show(n))
    }
    const directModel = member(receiver) && name(receiver.object) === 'models'
    const selfModel =
      modelFile && (obj === cls || receiver?.type === 'Super' || receiver?.type === 'ThisExpression')
    const links = []
    if (directModel && obj) links.push('model:' + obj)
    if (op) links.push('symbol:' + op)
    if (['transaction', 'afterCommit', 'commit', 'rollback', 'broadcastTransactionChanges'].includes(op)) {
      record(n, 'tx', op, 'L' + span(n) + ' ' + show(n), links)
    } else {
      const hint = forwarding(args)
      if (hint && (directModel || selfModel || hint !== 'options' || receiver?.type === 'ThisExpression')) {
        record(n, 'tx', op, 'passes ' + hint + ' to ' + show(n), links)
      }
    }
    if (
      selfModel &&
      op &&
      !['init', 'belongsTo', 'hasOne', 'hasMany', 'belongsToMany', 'addHook'].includes(op)
    ) {
      record(n, 'model', model, show(n), links)
    }
  }

  for (const n of nodes) {
    if (migration && n.type === 'ForOfStatement') {
      for (const row of resolve(n.right)?.elements || []) {
        if (field(row, 'sourceName') && field(row, 'name')) seeds(row, 'workflow', context(n))
      }
    }
    if (modelFile) schema(n)
    if (serviceFile) service(n)
    if (n.type === 'ClassDeclaration' || n.type === 'ClassExpression') {
      if (serviceFile || rpcFile)
        record(
          n,
          serviceFile ? 'service' : 'rpcClass',
          n.id?.name || stem,
          'class ' + (n.id?.name || stem) + ' L' + span(n),
        )
    }
    if (member(n)) registryReference(n)
    if (call(n)) {
      if (migration) migrationOp(n)
      callSite(n)
    }
  }
}
