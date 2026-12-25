'use strict'

// Join the current facts at read time. A changed declaration can affect consumers
// in otherwise unchanged files. These observations never grant access or prove
// that an operation is safe to run without a transaction.
function patterns(db, key, files, put) {
  const scoped = /^(model|subs|event):/.test(key)
  const targets = new Set(scoped ? [] : files)
  const subject = key.replace(/^(model|subs|event|file):/, '')
  const byName = (rows, prefix) => rows.map((row) => ({ ...row, name: row.ref.slice(prefix.length) }))
  const facts = (prefix) =>
    byName(
      db
        .prepare('SELECT file,line,ref,txt FROM fact WHERE ref LIKE ? ORDER BY file,line,ref')
        .all(prefix + '%'),
      prefix,
    )

  const models = facts('autoTable:')
  const consumers = facts('subs:').filter(
    (r) => r.file.startsWith('frontend/src/') && !r.name.startsWith('?'),
  )
  const tables = new Set(key.startsWith('event:') ? [] : [subject])
  for (const row of models) if (targets.has(row.file)) tables.add(row.name)
  for (const row of consumers) if (targets.has(row.file)) tables.add(row.name)

  for (const name of tables) {
    const uses = consumers.filter((r) => r.name === name)
    if (!uses.length) continue
    const declarations = models.filter((r) => r.name === name)
    const model = declarations[0]
    const consumer = uses.find((r) => targets.has(r.file)) || uses[0]
    if (declarations.length !== 1 || !['true', 'configured'].includes(model.txt)) {
      const reason = !model ? 'no declaration' : declarations.length > 1 ? 'ambiguous' : model.txt
      put(0, consumer, 'subscribeTable ' + name + ' / check autoTable (' + reason + ')')
      continue
    }
    const count = new Set(uses.map((r) => r.file)).size
    const fromModel = targets.has(model.file) || key.startsWith('model:')
    const other = fromModel ? model : consumer
    put(
      1,
      fromModel ? consumer : model,
      name +
        ' autoTable ' +
        model.txt +
        ' / subscribeTable in ' +
        count +
        (count === 1 ? ' file' : ' files') +
        ' / ' +
        other.file +
        ':' +
        other.line,
    )
  }

  // Compare registrations only within the same operation family. Keep omitted
  // and computed flags separate from explicit booleans.
  const events = facts('registration:')
  const family = (name) => name.match(/(?:Add|Create|Update|Delete|Remove|Get|List|Save)$/)?.[0]
  for (const event of events) {
    if (/^(model|subs):/.test(key)) continue
    if (subject !== event.name && !targets.has(event.file)) continue
    const verb = family(event.name)
    const peers = verb ? events.filter((r) => family(r.name) === verb && r.name !== event.name) : []
    const similar = peers.filter((r) => r.txt === event.txt)
    const example = similar.find((r) => r.file !== event.file)
    const evidence =
      example && ['true', 'false'].includes(event.txt)
        ? ' / ' +
          similar.length +
          '/' +
          peers.length +
          ' other *' +
          verb +
          ' registrations match, e.g. ' +
          example.name
        : ''
    put(subject === event.name ? 0 : 2, event, event.name + ' useTransaction=' + event.txt + evidence)
  }
}

module.exports = { patterns }
