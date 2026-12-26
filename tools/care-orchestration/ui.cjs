'use strict'

const pathPosix = require('node:path').posix
const { parse: parseSFC } = require('@vue/compiler-sfc')
const babel = require('@babel/parser')

const line = (n) => n?.loc?.start.line || 1
const name = (p) => p?.key?.name ?? p?.key?.value
const fields = (obj) => (obj?.properties || []).filter((p) => name(p) != null)
const get = (obj, key) => fields(obj).find((p) => name(p) === key)?.value
const compact = (str, max = 180) => str.replace(/\s+/g, ' ').trim().slice(0, max)
const member = (n) => n?.type === 'MemberExpression' || n?.type === 'OptionalMemberExpression'
const literal = (n) =>
  n?.type === 'StringLiteral'
    ? n.value
    : n?.type === 'TemplateLiteral' && !n.expressions.length
      ? n.quasis[0].value.cooked
      : null
const camel = (str) => str.replace(/-([a-z])/g, (_, c) => c.toUpperCase())

module.exports = ({ file, src, ast, walk, add, sfc: descriptor, resolver }) => {
  file = file.replaceAll('\\', '/')
  const vue = file.endsWith('.vue')
  const base = file.split('/').pop().split('.')[0]
  const sfc = vue && (descriptor || parseSFC(src, { filename: file }).descriptor)
  const script = sfc?.script || sfc?.scriptSetup
  const code = script?.content ?? src
  const raw = (n) => (n ? compact(code.slice(n.start, n.end)) : '')
  const exported = ast?.program.body.find((n) => n.type === 'ExportDefaultDeclaration')?.declaration
  const options = exported?.type === 'CallExpression' ? exported.arguments[0] : exported
  const owner = literal(get(options, 'name')) || base
  const component = 'component:' + owner
  const aliases = new Map()
  const refs = new Map()
  for (const n of ast?.program.body || []) {
    if (n.type !== 'ImportDeclaration') continue
    for (const spec of n.specifiers) aliases.set(spec.local.name, n.source.value)
  }
  for (const p of fields(get(options, 'components'))) {
    const target = p.value?.name
    if (target) aliases.set(name(p), aliases.get(target) || target)
  }

  const genericCss =
    /^(?:(?:btn|row|col|card|badge|alert|modal|form|input|label|nav|tab|list|item|icon|text|bg|border|shadow|rounded|flex|grid|gap|container|wrapper|content|header|footer|body|title|active|disabled|hidden|show|open|close|fade|small|large|sm|md|lg|xl|xs|primary|secondary|light|dark|white|black|none|auto|wrap|nowrap|bi)$|(?:d-|m[tblrxy]?-|p[tblrxy]?-|w-|h-|fs-|fw-|g[xy]?-|col-|row-|align-|justify-|position-|top-|bottom-|start-|end-|ms-|me-|mt-|mb-|ps-|pe-|pt-|pb-|bi-))/
  const layoutProp =
    /^(?:height|max-height|min-height|width|max-width|min-width|overflow|overflow-x|overflow-y|position|z-index|display|flex|flex-direction|flex-grow|flex-shrink|grid|background|background-color|color|visibility|opacity|padding|margin|gap|top|bottom|left|right)$/i
  const semanticClass =
    /^(?:bg-(?:success|danger|warning|info|secondary|primary)|text-(?:success|danger|warning|info|secondary|muted)|is-[\w-]+|has-[\w-]+)$/

  function css(content, first) {
    const clean = content.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    const lines = clean.split('\n')
    lines.forEach((text, i) => {
      for (const m of text.matchAll(/--[\w-]+(?=\s*:)|(?<=var\(\s*)--[\w-]+/g)) {
        add('css', m[0], first + i, compact(text))
      }
    })
    // Extract meaningful component CSS class rules with accurate selector start/end lines.
    const ruleRe = /([^{}@;]+)\{([^{}]+)\}/g
    let match
    while ((match = ruleRe.exec(clean))) {
      const lead = match[1].search(/\S/)
      if (lead < 0) continue
      const sel = match[1].trim()
      const body = match[2]
      if (!sel || sel.startsWith('@')) continue
      const classes = [...sel.matchAll(/\.([a-zA-Z][\w-]{2,48})/g)]
        .map((m) => m[1])
        .filter((c) => !genericCss.test(c))
      if (!classes.length) continue
      const props = []
      for (const decl of body.split(';')) {
        const idx = decl.indexOf(':')
        if (idx < 1) continue
        const p = decl.slice(0, idx).trim()
        const v = decl.slice(idx + 1).trim()
        if (layoutProp.test(p) && v) props.push(p + ': ' + v.slice(0, 40))
      }
      if (!props.length) continue
      const selOffset = match.index + lead
      const endOffset = match.index + match[0].length - 1
      const ln = first + (clean.slice(0, selOffset).match(/\n/g)?.length || 0)
      const endLn = first + (clean.slice(0, endOffset).match(/\n/g)?.length || 0)
      const summary = compact(
        'L' + ln + '-' + endLn + ' ' + sel + ' { ' + props.slice(0, 6).join('; ') + ' }',
        200,
      )
      for (const cls of [...new Set(classes)].slice(0, 3)) {
        add('style', cls, ln, owner + ' ' + summary, vue ? [component] : [])
      }
    }
  }
  if (file.endsWith('.css')) return css(src, 1)
  for (const style of sfc?.styles || []) css(style.content, line(style))

  function contract(kind, obj) {
    const entries = obj?.elements || fields(obj)
    for (const p of entries) {
      const key = name(p) || literal(p)
      if (key) add(kind, key, line(p), owner + ' ' + kind + ' ' + raw(p), [component])
    }
  }
  const stateKeys = new Set()
  if (vue) {
    add(
      'component',
      owner,
      line(options || script),
      (file.includes('/basic/') ? 'Shared ' : '') + 'Vue component ' + owner + ' ' + base,
      owner === base ? [] : ['component:' + base],
    )
    for (const type of ['props', 'emits', 'inject']) contract(type, get(options, type))
    // Extract Vue provide() keys to connect provide/inject controller hierarchies.
    const provideOpt = fields(options).find((p) => name(p) === 'provide')
    const provideBody =
      provideOpt?.type === 'ObjectMethod'
        ? provideOpt.body
        : provideOpt?.value?.type === 'ObjectExpression'
          ? provideOpt.value
          : provideOpt?.value?.body
    if (provideBody) {
      const ret =
        provideBody.type === 'ObjectExpression'
          ? provideBody
          : (provideBody.body || []).find((s) => s.type === 'ReturnStatement')?.argument
      for (const p of fields(ret)) {
        const k = name(p)
        if (k) add('provide', k, line(p), owner + ' provide ' + k, [component])
      }
    }
    // Extract Vue data() keys and watch keys for state-flow and sibling method analysis.
    const dataOpt = fields(options).find((p) => name(p) === 'data')
    const dataBody = dataOpt?.type === 'ObjectMethod' ? dataOpt.body : dataOpt?.value?.body
    if (dataBody) {
      const ret =
        dataBody.type === 'ObjectExpression'
          ? dataBody
          : (dataBody.body || []).find((s) => s.type === 'ReturnStatement')?.argument
      for (const p of fields(ret)) {
        const k = name(p)
        if (k) {
          stateKeys.add(k)
          add('state', k, line(p), owner + ' data ' + k + ' = ' + compact(raw(p.value), 60), [component])
        }
      }
    }
    for (const p of fields(get(options, 'watch'))) {
      const k = name(p)
      if (k)
        add('watch', k, line(p), owner + ' watch ' + k, [
          component,
          ...(stateKeys.has(k) ? ['state:' + k] : []),
        ])
    }
  }

  // Keep the expression for a dynamic lookup, without equating a variable with a literal event.
  // When static const / lookup-table / ternary resolution yields concrete string values, emit them cleanly!
  function analyze(tree, text, context) {
    const show = (n) => (n ? compact(text.slice(n.start, n.end)) : '')
    const keys = (n) => {
      const lit = literal(n)
      if (lit != null) return [lit]
      if (resolver && n) {
        const res = resolver.resolveValues(n)
        if (res.values.length) {
          return res.exact ? res.values : [...res.values, '?' + show(n)]
        }
      }
      return ['?' + show(n)]
    }
    const key = (n) => keys(n)[0]
    const prop = (n) => (n.computed ? key(n.property) : n.property.name)
    const propValues = (n) => (n.computed ? keys(n.property) : [n.property.name])
    const scope = new WeakMap()
    walk(tree, (n, parent) => {
      const method =
        n.type === 'ObjectMethod' ||
        n.type === 'FunctionDeclaration' ||
        (n.type === 'ObjectProperty' && /Function/.test(n.value.type))
      const where = (method && (name(n) || n.id?.name)) || scope.get(parent) || context
      scope.set(n, where)
      function record(kind, id, summary, links = []) {
        if (id) add(kind, id, line(n), compact(owner + ' ' + where + ' ' + summary, 240), links)
      }
      function recordAll(kind, nodeOrVals, summary, links = []) {
        const vals = Array.isArray(nodeOrVals) ? nodeOrVals : keys(nodeOrVals)
        for (const id of vals) record(kind, id, summary, links)
      }
      if (member(n)) {
        const obj = n.object
        if (member(obj) && prop(obj) === 'getters') {
          const id = prop(n)
          const table = id.match(/^table\/([^/]+)\/(.+)$/)
          record('store', id, 'getter ' + id, table ? ['subs:' + table[1], 'store:table/*/' + table[2]] : [])
          if (['auth/isAdmin', 'auth/isAuthenticated'].includes(id))
            record('access', id.slice(5), show(n), ['store:' + id])
          const arg = parent?.callee === n && parent.arguments[0]
          if (arg && (id === 'auth/checkRight' || /^settings\/getValue/.test(id))) {
            recordAll(id.startsWith('auth/') ? 'access' : 'setting', arg, show(parent), ['store:' + id])
          }
        }
        const objectName = obj.name || (member(obj) && prop(obj))
        if (objectName === 'settings' && n.computed) recordAll('setting', propValues(n), show(n))
        if (objectName === '$refs') {
          const ref = prop(n)
          const target = refs.get(ref)
          const use = member(parent) ? parent : n
          record('ref', ref, (target || '') + ' ' + show(use), target ? ['component:' + target] : [])
        }
        if (objectName === 'state' && /\$?store\.state$/.test(show(obj)))
          record('store', prop(n), show(parent || n))
        if (objectName === 'globalProperties' && parent?.left === n) record('plugin', prop(n), show(parent))
        if (
          obj.type === 'ThisExpression' &&
          !n.computed &&
          stateKeys.has(n.property.name) &&
          where &&
          where !== 'data'
        ) {
          const k = n.property.name
          const mut =
            (parent?.type === 'AssignmentExpression' && parent.left === n) ||
            (parent?.type === 'UpdateExpression' && parent.argument === n) ||
            (member(parent) &&
              parent.object === n &&
              /^(?:add|delete|clear|set|push|pop|shift|unshift|splice)$/.test(prop(parent) || '') &&
              /\b(?:add|delete|clear|set|push|pop|shift|unshift|splice)\s*\(/.test(show(parent)) === false &&
              code
                .slice(parent.end, parent.end + 8)
                .trimStart()
                .startsWith('('))
          if (mut)
            add('write', k, line(n), owner + ' ' + where + ' mutates ' + k, ['state:' + k, 'symbol:' + where])
        }
        // Also catch indexed/nested mutations like `this.items[0] = v` or `this.obj.flag = true`
        if (
          parent?.type === 'AssignmentExpression' &&
          parent.left === n &&
          member(n.object) &&
          n.object.object?.type === 'ThisExpression' &&
          !n.object.computed &&
          stateKeys.has(n.object.property.name) &&
          where &&
          where !== 'data'
        ) {
          const k = n.object.property.name
          add('write', k, line(n), owner + ' ' + where + ' mutates ' + k, ['state:' + k, 'symbol:' + where])
        }
      }
      if (n.type === 'ObjectProperty') {
        const field = name(n)
        if (field === 'socketEvent' && parent?.type === 'ObjectExpression')
          recordAll('event', n.value, 'socketEvent ' + show(parent))
        // Index table column descriptors `{ name: ..., key: "columnKey" }` in Vue components.
        if (
          vue &&
          field === 'key' &&
          parent?.type === 'ObjectExpression' &&
          get(parent, 'name') &&
          literal(n.value) &&
          /columns?/i.test(where)
        ) {
          const colKey = literal(n.value)
          add('ui', 'column:' + colKey, line(n), compact(owner + ' ' + where + ' column ' + show(parent), 180), [
            component,
          ])
        }
        if (field === 'subscribeTable') {
          for (const entry of n.value.elements || [n.value]) {
            if (!entry) continue
            const table = key(get(entry, 'table') || entry)
            add('subs', table, line(entry), owner + ' subscribeTable ' + show(entry), [
              'event:subscribeAppData',
              'event:unsubscribeAppData',
              'plugin:subscribeTable',
              'event:' + table + 'Refresh',
            ])
          }
        }
        if (field === 'sockets') {
          for (const p of fields(n.value))
            add('event', name(p), line(p), owner + ' sockets listen ' + name(p))
        }
        if (field === 'path' && /\/router\.js$/.test(file)) {
          const route = literal(n.value)
          if (route) {
            const target = show(get(parent, 'component')).match(/([\w-]+)\.vue/)
            const routeName = literal(get(parent, 'name'))
            const links = target ? ['component:' + target[1]] : []
            if (routeName) links.push('route:' + routeName)
            record('route', route, show(parent), links)
          }
        }
        if (field === 'rules' && file.endsWith('eslint.config.js')) {
          for (const p of fields(n.value))
            add(
              'rule',
              name(p).replace(/^local\//, ''),
              line(p),
              'ESLint ' + raw(p) + ' ' + (raw(get(parent, 'files')) || 'global'),
            )
        }
        if (field === 'messages' && file.includes('/eslint-rules/')) {
          for (const p of fields(n.value))
            add(
              'rule',
              base,
              line(p),
              base + ' ' + raw(p),
              [...raw(p).matchAll(/\bBasic\w+/g)].map((m) => 'component:' + m[0]),
            )
        }
        if (['getters', 'actions', 'mutations'].includes(field) && file.includes('/store/')) {
          for (const p of n.value.properties || []) {
            if (!p.key) continue
            const id = (base === 'utils' ? 'table/*' : base) + '/' + (p.computed ? raw(p.key) : name(p))
            add('store', id, line(p), field + ' ' + id + ' ' + raw(p))
            if (/^SOCKET_/.test(name(p)))
              add('event', name(p).slice(7), line(p), 'Vuex listen ' + id, ['store:' + id])
          }
        }
      }
      if (!['CallExpression', 'OptionalCallExpression'].includes(n.type)) return
      const callee = n.callee
      const fn = member(callee) ? prop(callee) : callee.name
      const receiver = member(callee) ? show(callee.object) : ''
      const arg = n.arguments[0]
      if (['defineProps', 'defineEmits'].includes(fn)) contract(fn === 'defineProps' ? 'props' : 'emits', arg)
      if (!arg) return
      if (['emit', 'emitWithAck', 'on', 'once', 'off', 'subscribe', 'unsubscribe'].includes(fn)) {
        if (/(^|\.)\$?sockets?$/.test(receiver)) recordAll('event', arg, 'socket ' + fn + ' ' + show(n))
        if (/(^|\.)eventBus$/.test(receiver)) recordAll('bus', arg, show(n))
      }
      if (fn === '$emit') recordAll('emits', arg, show(n), [component])
      if (
        ['$t', '$te', '$tc', 'translateMaybeKey'].includes(fn) ||
        (['t', 'te'].includes(fn) && (!receiver || receiver.endsWith('i18n.global')))
      )
        recordAll('i18n', arg, show(n))
      if (['commit', 'dispatch', 'registerModule'].includes(fn) && receiver.endsWith('store'))
        recordAll('store', arg, show(n))
      if (['push', 'replace'].includes(fn) && receiver.endsWith('router'))
        recordAll('route', get(arg, 'name') || get(arg, 'path') || arg, show(n))
      if (receiver === 'app' && ['use', 'component', 'directive', 'mixin'].includes(fn)) {
        record('plugin', arg.name || literal(arg) || base, show(n) + ' ' + (aliases.get(arg.name) || ''))
      }
      if (
        ['setProperty', 'getPropertyValue', 'removeProperty'].includes(fn) &&
        literal(arg)?.startsWith('--')
      )
        record('css', literal(arg), show(n))
      if (['dashboardRowButton', 'dashboardRowAction'].includes(fn))
        recordAll('action', arg, show(n), ['rule:dashboard-row-buttons'])
    })
  }

  function expression(exp, tag) {
    const text = exp?.content
    if (!text || !/\$|eventBus|settings|\bt\(|translateMaybeKey/.test(text)) return
    let tree
    const opts = { startLine: line(exp) }
    try {
      tree = babel.parseExpression(text, opts)
    } catch {
      try {
        tree = babel.parse(text, opts)
      } catch {
        return
      } // Vue-specific directive syntax (e.g. destructured v-for).
    }
    analyze(tree, text, '<' + tag + '>')
  }
  function template(node, container = owner) {
    if (node.type === 5) expression(node.content, container)
    if (node.type === 1) {
      const tag = node.tag
      const attr = (key) =>
        node.props.find((p) => p.name === key || (p.name === 'bind' && p.arg?.content === key))
      const value = (p) => p?.value?.content ?? p?.exp?.content
      if (tag === 'slot') {
        const slot = value(attr('name')) || 'default'
        add('slot', slot, line(node), owner + ' exposes slot ' + slot, [component])
      } else if (node.tagType === 1) {
        const target =
          tag === 'component' ? '?' + value(attr('is')) : camel(tag).replace(/^./, (c) => c.toUpperCase())
        const source = aliases.get(target) || ''
        const resolvedFile = source.startsWith('@/')
          ? pathPosix.join('frontend/src', source.slice(2))
          : source.startsWith('.')
            ? pathPosix.join(pathPosix.dirname(file), source)
            : null
        const summary =
          owner + ' renders ' + target + ' ' + source + ' ' + node.props.map((p) => p.loc.source).join(' ')
        add('component', target, line(node), compact(summary, 300), [
          component,
          ...(resolvedFile ? ['file:' + resolvedFile] : []),
        ])
        container = target
      }
      const ref = value(attr('ref'))
      if (ref) {
        refs.set(ref, tag)
        add('ref', ref, line(attr('ref')), owner + ' ref ' + ref + ' <' + tag + '>', ['component:' + tag])
      }
      // Capture static icons (icon-name="funnel") and quoted string literals inside bound expressions
      // (:icon-name="cond ? 'funnel-fill' : 'funnel'"), never bare JS variable identifiers like :icon-name="sortIcon".
      const iconProp = attr('icon-name') || attr('iconName') || attr('icon')
      const iconRaw = value(iconProp)
      if (iconProp && iconRaw) {
        const iconNames =
          iconProp.name !== 'bind'
            ? /^[\w-]{2,40}$/.test(iconRaw)
              ? [iconRaw]
              : []
            : [...iconRaw.matchAll(/['"]([a-z][\w-]{2,32})['"]/g)].map((m) => m[1])
        for (const ic of [...new Set(iconNames)].slice(0, 4)) {
          add('ui', 'icon:' + ic, line(iconProp || node), owner + ' icon ' + ic + ' <' + tag + '>', [
            component,
          ])
        }
      }
      if (/^(?:form|table|select|textarea|dialog|canvas)$/.test(tag) && node.props.length) {
        const summary = node.props
          .slice(0, 4)
          .map((p) => p.loc.source)
          .join(' ')
        add('ui', '<' + tag + '>', line(node), compact(owner + ' <' + tag + '> ' + summary, 160), [component])
      }
      for (const p of node.props) {
        if (p.name === 'class' && p.value?.content) {
          for (const cls of p.value.content.split(/\s+/)) {
            if (!cls || cls.length < 3 || cls.length > 48) continue
            if (/^bi-([a-z][\w-]+)$/.test(cls)) {
              const icon = cls.slice(3)
              add('ui', 'icon:' + icon, line(p), owner + ' icon ' + icon + ' <' + tag + '>', [component])
            } else if (semanticClass.test(cls) || !genericCss.test(cls)) {
              add('ui', cls, line(p), owner + ' <' + tag + '> .' + cls, [component])
            }
          }
        }
        if (p.name === 'bind' && p.arg?.content === 'class' && p.exp?.content) {
          for (const m of p.exp.content.matchAll(/['"]([\w-]{3,48})['"]/g)) {
            const cls = m[1]
            if (semanticClass.test(cls) || !genericCss.test(cls)) {
              add('ui', cls, line(p), owner + ' <' + tag + '> :class ' + cls, [component])
            }
          }
        }
        if (p.name === 'slot') {
          const id = p.arg?.content || 'default'
          add('slot', id, line(p), owner + ' fills ' + container + ' slot ' + id, ['component:' + container])
        }
        if (p.name === 'on' && p.arg)
          add('handler', p.arg.content, line(p), owner + ' <' + tag + '> ' + compact(p.loc.source), [
            'component:' + container,
          ])
        expression(p.exp, tag)
      }
    }
    for (const child of node.children || []) template(child, container)
  }
  if (sfc?.template?.ast) template(sfc.template.ast)
  if (ast) analyze(ast, code, '')
}
