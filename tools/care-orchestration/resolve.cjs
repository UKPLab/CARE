'use strict'

const MAX_VALUES = 32
const MAX_DEPTH = 10

const member = (n) => n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression'
const call = (n) => n?.type === 'CallExpression' || n?.type === 'OptionalCallExpression'

function staticKey(p) {
  if (!p) return null
  if (p.computed) {
    if (p.key?.type === 'StringLiteral') return p.key.value
    if (p.key?.type === 'TemplateLiteral' && !p.key.expressions.length) return p.key.quasis[0].value.cooked
    return null
  }
  return p.key?.name ?? p.key?.value ?? null
}

function propValue(obj, key) {
  if (obj?.type !== 'ObjectExpression') return null
  for (let i = obj.properties.length - 1; i >= 0; i--) {
    const p = obj.properties[i]
    if (p.type === 'ObjectProperty' && staticKey(p) === key) return p.value
  }
  return null
}

function unwrap(n) {
  while (
    n &&
    (n.type === 'TSAsExpression' ||
      n.type === 'TSSatisfiesExpression' ||
      n.type === 'ParenthesizedExpression' ||
      n.type === 'TypeCastExpression')
  ) {
    n = n.expression
  }
  return n
}

function returnedExpression(fn) {
  if (!fn) return null
  const body = fn.body || fn.value?.body
  if (!body) return null
  if (body.type !== 'BlockStatement') return unwrap(body)
  const returns = body.body.filter((s) => s.type === 'ReturnStatement' && s.argument)
  if (returns.length === 1) return unwrap(returns[0].argument)
  return null
}

/**
 * Extract top-level exported const/literal AST bindings from a module AST.
 * Pure AST inspection — never evaluates project code.
 */
function extractModuleExports(ast) {
  const locals = new Map()
  const exported = new Map()
  if (!ast?.program?.body) return exported

  for (const stmt of ast.program.body) {
    if (stmt.type === 'VariableDeclaration' && stmt.kind === 'const') {
      for (const d of stmt.declarations) {
        if (d.id?.type === 'Identifier' && d.init) locals.set(d.id.name, unwrap(d.init))
      }
    } else if (stmt.type === 'ExportNamedDeclaration') {
      if (stmt.declaration?.type === 'VariableDeclaration' && stmt.declaration.kind === 'const') {
        for (const d of stmt.declaration.declarations) {
          if (d.id?.type === 'Identifier' && d.init) {
            const init = unwrap(d.init)
            locals.set(d.id.name, init)
            exported.set(d.id.name, init)
          }
        }
      }
      for (const spec of stmt.specifiers || []) {
        const localName = spec.local?.name
        const expName = spec.exported?.name ?? spec.exported?.value
        if (localName && expName && locals.has(localName)) exported.set(expName, locals.get(localName))
      }
    } else if (stmt.type === 'ExpressionStatement' && stmt.expression?.type === 'AssignmentExpression') {
      const { left, right } = stmt.expression
      if (member(left) && !left.computed) {
        if (left.object?.name === 'module' && left.property?.name === 'exports') {
          const rhs = unwrap(right)
          if (rhs?.type === 'ObjectExpression') {
            for (const p of rhs.properties) {
              if (p.type !== 'ObjectProperty') continue
              const k = staticKey(p)
              if (!k) continue
              const val = unwrap(p.value)
              exported.set(k, val?.type === 'Identifier' && locals.has(val.name) ? locals.get(val.name) : val)
            }
          }
        } else if (
          left.object?.name === 'exports' ||
          (member(left.object) &&
            left.object.object?.name === 'module' &&
            left.object.property?.name === 'exports')
        ) {
          const k = left.property?.name
          const val = unwrap(right)
          if (k) exported.set(k, val?.type === 'Identifier' && locals.has(val.name) ? locals.get(val.name) : val)
        }
      }
    }
  }
  return exported
}

/**
 * Pure, zero-eval static value resolver for an AST.
 * Resolves local consts, lookup tables, ternaries, template literals, Vue data/computed objects,
 * array.map/forEach callbacks, and single-hop imported const literals/objects.
 */
function createResolver(ast, { walk, loadExport } = {}) {
  const parents = new Map()
  const declarations = new Map() // name -> [VariableDeclarator, ...]
  const nonConstNames = new Set()
  const imports = new Map() // localName -> { spec, imported }
  const vueData = new Map() // propName -> AST init
  const vueComputed = new Map() // propName -> AST returned expr
  const localCalls = new Map() // methodName -> [CallExpression, ...]

  if (ast && walk) {
    walk(ast, (n, p) => {
      parents.set(n, p)
      if (call(n)) {
        const fnName =
          member(n.callee) && !n.callee.computed && n.callee.object?.type === 'ThisExpression'
            ? n.callee.property?.name
            : n.callee?.type === 'Identifier'
              ? n.callee.name
              : null
        if (fnName) {
          if (!localCalls.has(fnName)) localCalls.set(fnName, [])
          localCalls.get(fnName).push(n)
        }
      }
      if (n.type === 'VariableDeclarator' && n.id?.type === 'Identifier') {
        if (p?.type === 'VariableDeclaration' && p.kind === 'const') {
          if (!declarations.has(n.id.name)) declarations.set(n.id.name, [])
          declarations.get(n.id.name).push(n)
        } else {
          nonConstNames.add(n.id.name)
        }
      }
      if (n.type === 'VariableDeclarator' && n.id?.type === 'ObjectPattern' && call(n.init) && n.init.callee?.name === 'require') {
        const spec = n.init.arguments?.[0]?.type === 'StringLiteral' ? n.init.arguments[0].value : null
        if (spec) {
          for (const prop of n.id.properties || []) {
            if (prop.type === 'ObjectProperty' && prop.value?.type === 'Identifier') {
              const imported = staticKey(prop)
              if (imported) imports.set(prop.value.name, { spec, imported })
            }
          }
        }
      }
      if (n.type === 'ImportDeclaration' && n.source?.type === 'StringLiteral') {
        for (const s of n.specifiers || []) {
          if (s.type === 'ImportSpecifier') {
            const imported = s.imported?.name ?? s.imported?.value
            if (imported && s.local?.name) imports.set(s.local.name, { spec: n.source.value, imported })
          }
        }
      }
    })

    // Collect Vue Options API data() & computed properties for `this.<prop>` resolution.
    const exported = ast.program?.body?.find((n) => n.type === 'ExportDefaultDeclaration')?.declaration
    const options = unwrap(exported?.type === 'CallExpression' ? exported.arguments?.[0] : exported)
    if (options?.type === 'ObjectExpression') {
      const dataProp = options.properties.find((p) => staticKey(p) === 'data')
      const dataRet = returnedExpression(dataProp)
      if (dataRet?.type === 'ObjectExpression') {
        for (const p of dataRet.properties) {
          if (p.type === 'ObjectProperty') {
            const k = staticKey(p)
            if (k) vueData.set(k, unwrap(p.value))
          }
        }
      }
      const compObj = propValue(options, 'computed')
      if (compObj?.type === 'ObjectExpression') {
        for (const p of compObj.properties) {
          const k = staticKey(p)
          if (!k) continue
          const ret = returnedExpression(p)
          if (ret) vueComputed.set(k, ret)
        }
      }
    }
  }

  function findLexicalConst(ident) {
    const name = ident.name
    const list = declarations.get(name)
    if (list?.length) {
      // Find the innermost enclosing block/program containing a matching const declaration declared before ident.
      for (let scope = parents.get(ident); scope; scope = parents.get(scope)) {
        if (scope.params?.some((arg) => arg.type === 'Identifier' && arg.name === name)) return null
        if (scope.type === 'BlockStatement' || scope.type === 'Program') {
          const hit = list.find((d) => {
            const decl = parents.get(d)
            const container = parents.get(decl)
            const owner = container?.type === 'ExportNamedDeclaration' ? parents.get(container) : container
            return owner === scope && d.end < ident.start
          })
          if (hit) return unwrap(hit.init)
        }
      }
      // Fallback: unique module-level const (works for Vue template expressions parsed separately!).
      if (list.length === 1 && !nonConstNames.has(name)) {
        const d = list[0]
        const decl = parents.get(d)
        const container = parents.get(decl)
        const owner = container?.type === 'ExportNamedDeclaration' ? parents.get(container) : container
        if (owner?.type === 'Program') return unwrap(d.init)
      }
    }
    if (imports.has(name) && typeof loadExport === 'function') {
      const { spec, imported } = imports.get(name)
      return unwrap(loadExport(spec, imported))
    }
    return null
  }

  // Check if an identifier is the loop variable of `for (const x of STATIC_ARRAY)`
  function findForOfRight(ident) {
    const name = ident.name
    for (let cur = parents.get(ident); cur; cur = parents.get(cur)) {
      if (cur.type === 'ForOfStatement') {
        const left = cur.left
        if (
          left?.type === 'VariableDeclaration' &&
          left.declarations?.[0]?.id?.type === 'Identifier' &&
          left.declarations[0].id.name === name
        ) {
          return cur.right
        }
      }
    }
    return null
  }

  // Check if an identifier is parameter `i` of a local method/function called within the same file.
  function findParamCallArgs(ident) {
    const name = ident.name
    for (let cur = parents.get(ident); cur; cur = parents.get(cur)) {
      if (
        cur.type === 'ObjectMethod' ||
        cur.type === 'ClassMethod' ||
        cur.type === 'FunctionDeclaration' ||
        cur.type === 'FunctionExpression' ||
        cur.type === 'ArrowFunctionExpression'
      ) {
        const idx = (cur.params || []).findIndex((p) => p.type === 'Identifier' && p.name === name)
        if (idx < 0) continue
        const p = parents.get(cur)
        const fnName =
          cur.type === 'ObjectMethod' || cur.type === 'ClassMethod'
            ? staticKey(cur)
            : cur.type === 'FunctionDeclaration'
              ? cur.id?.name
              : p?.type === 'ObjectProperty'
                ? staticKey(p)
                : p?.type === 'VariableDeclarator'
                  ? p.id?.name
                  : null
        if (!fnName) return null
        const calls = localCalls.get(fnName)
        if (!calls?.length) return null
        return calls.map((c) => c.arguments?.[idx]).filter(Boolean)
      }
    }
    return null
  }

  // Check if an identifier is the first parameter of `arr.map((x) => ...)` / `forEach` / `flatMap` / `filter` / `find`.
  function findCallbackArray(ident) {
    const name = ident.name
    for (let cur = parents.get(ident); cur; cur = parents.get(cur)) {
      if (
        (cur.type === 'ArrowFunctionExpression' || cur.type === 'FunctionExpression') &&
        cur.params?.[0]?.type === 'Identifier' &&
        cur.params[0].name === name
      ) {
        const callNode = parents.get(cur)
        if (
          call(callNode) &&
          callNode.arguments?.[0] === cur &&
          member(callNode.callee) &&
          !callNode.callee.computed &&
          ['map', 'forEach', 'flatMap', 'filter', 'find', 'some', 'every'].includes(callNode.callee.property?.name)
        ) {
          return callNode.callee.object
        }
        return null
      }
    }
    return null
  }

  // Resolve a node to candidate container AST nodes (ObjectExpression / ArrayExpression / helper call objects).
  function resolveNodes(node, depth = 0, seen = new Set()) {
    const n = unwrap(node)
    if (!n || depth > MAX_DEPTH || seen.has(n)) return { nodes: [], exact: false }
    seen.add(n)

    if (n.type === 'ObjectExpression' || n.type === 'ArrayExpression') {
      return { nodes: [n], exact: true }
    }
    if (n.type === 'Identifier') {
      const init = findLexicalConst(n)
      if (init) return resolveNodes(init, depth + 1, seen)
      const arrExpr = findCallbackArray(n) || findForOfRight(n)
      if (arrExpr) return resolveElements(arrExpr, depth + 1, seen)
      const paramArgs = findParamCallArgs(n)
      if (paramArgs?.length) {
        const out = []
        let exact = true
        for (const arg of paramArgs) {
          const r = resolveNodes(arg, depth + 1, new Set(seen))
          if (!r.exact || !r.nodes.length) exact = false
          out.push(...r.nodes)
        }
        return { nodes: out.slice(0, MAX_VALUES), exact: exact && out.length > 0 }
      }
      return { nodes: [], exact: false }
    }
    if (member(n)) {
      // `this.<dataOrComputed>` in Vue components
      if (n.object?.type === 'ThisExpression' && !n.computed) {
        const propName = n.property?.name
        if (propName && vueComputed.has(propName)) return resolveNodes(vueComputed.get(propName), depth + 1, seen)
        if (propName && vueData.has(propName)) return resolveNodes(vueData.get(propName), depth + 1, seen)
      }
      const base = resolveNodes(n.object, depth + 1, new Set(seen))
      if (!base.nodes.length) return { nodes: [], exact: false }
      const out = []
      let allResolved = base.exact
      if (!n.computed) {
        const key = n.property?.name
        for (const obj of base.nodes) {
          if (obj.type === 'ObjectExpression') {
            const v = propValue(obj, key)
            if (v) out.push(unwrap(v))
          } else {
            allResolved = false
          }
        }
        return { nodes: out, exact: allResolved && out.length > 0 }
      }
      // Computed property access: `MAP[key]` or `ARR[i]`
      const keyRes = resolveValues(n.property, depth + 1, new Set(seen))
      for (const obj of base.nodes) {
        if (obj.type === 'ObjectExpression') {
          const expandProps = (o, d = 0) => {
            const props = []
            let ok = true
            for (const p of o.properties || []) {
              if (p.type === 'ObjectProperty') props.push(p)
              else if (p.type === 'SpreadElement' && d < 3) {
                const sp = resolveNodes(p.argument, depth + 1, new Set(seen))
                if (sp.exact && sp.nodes.every((x) => x.type === 'ObjectExpression')) {
                  for (const x of sp.nodes) {
                    const inner = expandProps(x, d + 1)
                    props.push(...inner.props)
                    if (!inner.ok) ok = false
                  }
                } else ok = false
              } else ok = false
            }
            return { props, ok }
          }
          const { props, ok } = expandProps(obj)
          if (!ok) allResolved = false
          if (keyRes.exact && keyRes.values.length) {
            for (const k of keyRes.values) {
              const match = props.findLast((p) => staticKey(p) === k)
              if (match) out.push(unwrap(match.value))
            }
          } else {
            for (const p of props) out.push(unwrap(p.value))
          }
        } else if (obj.type === 'ArrayExpression') {
          for (const el of obj.elements) {
            if (el) out.push(unwrap(el))
          }
        } else if (obj.type === '__MapValues') {
          for (const el of obj.elements) {
            if (el) out.push(unwrap(el))
          }
        } else {
          allResolved = false
        }
      }
      return { nodes: out.slice(0, MAX_VALUES), exact: allResolved && out.length > 0 }
    }
    // `Object.fromEntries(this.manageActions.map((a) => [a.action, a]))`
    if (
      call(n) &&
      member(n.callee) &&
      n.callee.object?.name === 'Object' &&
      n.callee.property?.name === 'fromEntries' &&
      n.arguments?.[0]
    ) {
      const arg = n.arguments[0]
      if (
        call(arg) &&
        member(arg.callee) &&
        arg.callee.property?.name === 'map' &&
        arg.callee.object
      ) {
        const els = resolveElements(arg.callee.object, depth + 1, seen)
        return { nodes: els.nodes.length ? [{ type: '__MapValues', elements: els.nodes }] : [], exact: els.exact }
      }
    }
    // `dashboardRowAction("delete", { ..., socketEvent: "triggerDelete" })` -> second arg is config object
    if (call(n)) {
      const fnName = member(n.callee) ? n.callee.property?.name : n.callee?.name
      if (fnName === 'dashboardRowAction' || fnName === 'dashboardRowButton') {
        const cfg = n.arguments?.[1]
        if (cfg) return resolveNodes(cfg, depth + 1, seen)
      }
      if (member(n.callee) && ['find', 'filter'].includes(n.callee.property?.name)) {
        return resolveElements(n.callee.object, depth + 1, seen)
      }
      if (member(n.callee) && n.callee.property?.name === 'map') {
        const ret = returnedExpression(n.arguments?.[0])
        if (ret) return resolveNodes(ret, depth + 1, seen)
      }
    }
    if (n.type === 'ConditionalExpression') {
      const a = resolveNodes(n.consequent, depth + 1, new Set(seen))
      const b = resolveNodes(n.alternate, depth + 1, new Set(seen))
      return { nodes: [...a.nodes, ...b.nodes].slice(0, MAX_VALUES), exact: a.exact && b.exact }
    }
    if (n.type === 'LogicalExpression' && (n.operator === '||' || n.operator === '??')) {
      const a = resolveNodes(n.left, depth + 1, new Set(seen))
      const b = resolveNodes(n.right, depth + 1, new Set(seen))
      return { nodes: [...a.nodes, ...b.nodes].slice(0, MAX_VALUES), exact: a.exact && b.exact }
    }
    return { nodes: [], exact: false }
  }

  function resolveElements(arrExpr, depth = 0, seen = new Set()) {
    const base = resolveNodes(arrExpr, depth + 1, seen)
    const els = []
    let exact = base.exact
    for (const node of base.nodes) {
      if (node.type === 'ArrayExpression') {
        for (const el of node.elements) {
          if (!el) continue
          if (el.type === 'SpreadElement') {
            const sp = resolveElements(el.argument, depth + 1, new Set(seen))
            els.push(...sp.nodes)
            if (!sp.exact) exact = false
          } else {
            const resolved = resolveNodes(el, depth + 1, new Set(seen))
            if (resolved.nodes.length) els.push(...resolved.nodes)
            else els.push(unwrap(el))
          }
        }
      } else if (node.type === 'ObjectExpression') {
        // From `Object.fromEntries(...)`, already flattened element objects!
        els.push(node)
      } else {
        exact = false
      }
    }
    return { nodes: els.slice(0, MAX_VALUES), exact: exact && els.length > 0 }
  }

  function combine(partsList) {
    let acc = ['']
    for (const part of partsList) {
      if (!part.length) return null
      const next = []
      for (const prefix of acc) {
        for (const piece of part) {
          next.push(prefix + piece)
          if (next.length > MAX_VALUES) return null
        }
      }
      acc = next
    }
    return [...new Set(acc)]
  }

  function resolveValues(node, depth = 0, seen = new Set()) {
    const n = unwrap(node)
    if (!n || depth > MAX_DEPTH || seen.has(n)) return { values: [], exact: false }
    seen.add(n)

    if (n.type === 'StringLiteral') return { values: [n.value], exact: true }
    if (n.type === 'TemplateLiteral') {
      if (!n.expressions.length) return { values: [n.quasis[0].value.cooked], exact: true }
      const parts = []
      for (let i = 0; i < n.quasis.length; i++) {
        parts.push([n.quasis[i].value.cooked])
        if (i < n.expressions.length) {
          const r = resolveValues(n.expressions[i], depth + 1, new Set(seen))
          if (!r.exact || !r.values.length) return { values: [], exact: false }
          parts.push(r.values)
        }
      }
      const combined = combine(parts)
      return combined ? { values: combined, exact: true } : { values: [], exact: false }
    }
    if (n.type === 'BinaryExpression' && n.operator === '+') {
      const l = resolveValues(n.left, depth + 1, new Set(seen))
      const r = resolveValues(n.right, depth + 1, new Set(seen))
      if (!l.exact || !r.exact || !l.values.length || !r.values.length) return { values: [], exact: false }
      const combined = combine([l.values, r.values])
      return combined ? { values: combined, exact: true } : { values: [], exact: false }
    }
    if (n.type === 'ConditionalExpression') {
      const a = resolveValues(n.consequent, depth + 1, new Set(seen))
      const b = resolveValues(n.alternate, depth + 1, new Set(seen))
      const values = [...new Set([...a.values, ...b.values])].slice(0, MAX_VALUES)
      return { values, exact: a.exact && b.exact && values.length > 0 }
    }
    if (n.type === 'LogicalExpression' && (n.operator === '||' || n.operator === '??')) {
      const a = resolveValues(n.left, depth + 1, new Set(seen))
      const b = resolveValues(n.right, depth + 1, new Set(seen))
      const values = [...new Set([...a.values, ...b.values])].slice(0, MAX_VALUES)
      return { values, exact: a.exact && b.exact && values.length > 0 }
    }
    if (n.type === 'Identifier') {
      const init = findLexicalConst(n)
      if (init) return resolveValues(init, depth + 1, seen)
      const arrExpr = findCallbackArray(n) || findForOfRight(n)
      if (arrExpr) {
        const els = resolveElements(arrExpr, depth + 1, seen)
        if (!els.nodes.length) return { values: [], exact: false }
        const vals = []
        let exact = els.exact
        for (const el of els.nodes) {
          const r = resolveValues(el, depth + 1, new Set(seen))
          if (!r.exact) exact = false
          vals.push(...r.values)
        }
        const uniq = [...new Set(vals)].slice(0, MAX_VALUES)
        return { values: uniq, exact: exact && uniq.length > 0 }
      }
      const paramArgs = findParamCallArgs(n)
      if (paramArgs?.length) {
        const vals = []
        let exact = true
        for (const arg of paramArgs) {
          const r = resolveValues(arg, depth + 1, new Set(seen))
          if (!r.exact || !r.values.length) exact = false
          vals.push(...r.values)
        }
        const uniq = [...new Set(vals)].slice(0, MAX_VALUES)
        return { values: uniq, exact: exact && uniq.length > 0 }
      }
      return { values: [], exact: false }
    }
    if (member(n)) {
      // Handle `this.<dataOrComputed>` directly if it holds a string literal
      if (n.object?.type === 'ThisExpression' && !n.computed) {
        const propName = n.property?.name
        if (propName && vueComputed.has(propName)) return resolveValues(vueComputed.get(propName), depth + 1, seen)
        if (propName && vueData.has(propName)) return resolveValues(vueData.get(propName), depth + 1, seen)
      }
      const subSeen = new Set(seen)
      subSeen.delete(n)
      const res = resolveNodes(n, depth + 1, subSeen)
      if (!res.nodes.length) return { values: [], exact: false }
      const vals = []
      let exact = res.exact
      for (const candidate of res.nodes) {
        const r = resolveValues(candidate, depth + 1, new Set(seen))
        if (!r.exact) exact = false
        vals.push(...r.values)
      }
      const uniq = [...new Set(vals)].slice(0, MAX_VALUES)
      return { values: uniq, exact: exact && uniq.length > 0 }
    }
    return { values: [], exact: false }
  }

  return { resolveValues, resolveNodes, resolveElements }
}

module.exports = { createResolver, extractModuleExports }
