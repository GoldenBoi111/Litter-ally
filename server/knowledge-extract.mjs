/** Merges batch-level proposition & chain extractions while preventing ID collisions across batches. */
export function mergeKnowledgeBatches(batches) {
  const propositions = new Map()
  const canonicalToMergedId = new Map()
  const usedIds = new Set()
  const chains = new Map()
  let uniqueSeq = 0

  for (let batchIndex = 0; batchIndex < batches.length; batchIndex++) {
    const part = batches[batchIndex] || {}
    const batchItems = Array.isArray(part.propositions) ? part.propositions : []
    const batchRawIds = new Set(batchItems.map(item => item.id))
    const localIdMap = new Map()

    for (const p of batchItems) {
      const canonicalKey = p.existingId ? `existing:${p.existingId}` : `name:${p.name.trim().toLowerCase()}`
      let mergedId = canonicalToMergedId.get(canonicalKey)
      if (!mergedId) {
        let candidate = p.existingId || p.id
        while (usedIds.has(candidate) || (candidate !== p.id && batchRawIds.has(candidate))) {
          candidate = `${p.id}__b${batchIndex + 1}_${++uniqueSeq}`
        }
        mergedId = candidate
        usedIds.add(mergedId)
        canonicalToMergedId.set(canonicalKey, mergedId)
      }
      localIdMap.set(p.id, mergedId)
      const existing = propositions.get(mergedId)
      if (existing) {
        existing.sourcePages = [...new Set([...existing.sourcePages, ...(p.sourcePages || [])])]
        existing.aliases = [...new Set([...existing.aliases, ...(p.aliases || [])])].slice(0, 8)
      } else {
        propositions.set(mergedId, {
          ...p,
          id: mergedId,
          sourcePages: [...(p.sourcePages || [])],
          aliases: [...(p.aliases || [])],
        })
      }
    }

    for (const c of part.chains || []) {
      const premises = (c.premises || []).map(id => localIdMap.get(id) || id)
      const conclusion = localIdMap.get(c.conclusion) || c.conclusion
      const key = `${premises.join('|')}=>${conclusion}`
      const existing = chains.get(key)
      if (existing) existing.sourcePages = [...new Set([...existing.sourcePages, ...(c.sourcePages || [])])]
      else chains.set(key, { ...c, premises, conclusion, sourcePages: [...(c.sourcePages || [])] })
    }
  }

  return { propositions: [...propositions.values()], chains: [...chains.values()] }
}
