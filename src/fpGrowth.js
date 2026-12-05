const MIN_COMBINATION_SUPPORT = 2
const MAX_COMBINATION_SIZE = 3

function buildTree(paths, minSupport) {
  const support = new Map()
  for (const { items, count } of paths) {
    for (const item of items) {
      support.set(item, (support.get(item) ?? 0) + count)
    }
  }

  const headers = new Map()
  for (const [item, count] of support) {
    if (count >= minSupport) headers.set(item, { count, nodes: [] })
  }

  const root = { parent: null, children: new Map() }
  const compare = (a, b) => support.get(b) - support.get(a) || (a < b ? -1 : a > b ? 1 : 0)
  for (const { items, count } of paths) {
    let parent = root
    for (const item of items.filter(item => headers.has(item)).sort(compare)) {
      let node = parent.children.get(item)
      if (!node) {
        node = { item, count: 0, parent, children: new Map() }
        parent.children.set(item, node)
        headers.get(item).nodes.push(node)
      }
      node.count += count
      parent = node
    }
  }

  return { headers, support }
}

export function mineOrderPatterns(transactions) {
  const paths = Array.from(transactions, items => ({ items: [...new Set(items)], count: 1 }))
  const { headers, support } = buildTree(paths, MIN_COMBINATION_SUPPORT)
  const combinations = []

  function mine(treeHeaders, suffix) {
    for (const [item, { count, nodes }] of treeHeaders) {
      const pattern = [...suffix, item]
      if (pattern.length > 1) combinations.push({ items: pattern.sort(), count })
      if (pattern.length === MAX_COMBINATION_SIZE) continue

      const conditionalPaths = []
      for (const node of nodes) {
        const prefix = []
        for (let parent = node.parent; parent.parent; parent = parent.parent) {
          prefix.push(parent.item)
        }
        if (prefix.length) conditionalPaths.push({ items: prefix, count: node.count })
      }
      mine(buildTree(conditionalPaths, MIN_COMBINATION_SUPPORT).headers, pattern)
    }
  }

  mine(headers, [])
  return { support, combinations }
}
