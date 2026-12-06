/**
 * 树数据在官方 storageDomain 上的镜像。
 *
 * 迁移策略是「双写」而不是「搬家」：
 *   1. JSON 文件仍是权威读源，出问题随时能退回去；
 *   2. 每次写盘顺带往 domain 写一份；
 *   3. 已有的 JSON 在 domain 打开时回灌一次，缺哪补哪。
 *
 * 读路径切换到 domain 是后面单独一轮的事。
 */

/**
 * 打开 domain 镜像。
 * @param storageDomain ctx.storageDomain
 * @param options.spec 可注入的 schema（测试用，避免依赖 zod）
 * @returns 镜像对象；环境不支持时返回 null
 */
export async function openDomainStore(storageDomain, options = {}) {
  if (storageDomain === undefined || storageDomain === null || typeof storageDomain.open !== 'function') return null
  const spec = options.spec ?? await import('./domain-spec.js').then((module) => module.domainSpec())
  const domain = await storageDomain.open(spec)
  const table = domain.table('sessions')

  return {
    name: spec.name,
    /** 读一份；没有就是 null。 */
    async read(sessionId) {
      const value = table.get(sessionId)
      return value === undefined ? null : value
    },
    /** 写一份；形状不对的直接拒掉，别污染 domain。 */
    async write(doc) {
      if (doc === null || typeof doc !== 'object' || typeof doc.sessionId !== 'string' || !Array.isArray(doc.nodes)) return false
      await table.put(doc.sessionId, doc)
      return true
    },
    async keys() {
      return [...table.keys()]
    },
    async close() {
      if (typeof domain.close === 'function') await domain.close()
    },
  }
}

/**
 * 把磁盘上已有的树灌进 domain：只补缺，不覆盖（domain 里可能已经有更新的版本）。
 * @returns 补进去的条数
 */
export async function importMissing(store, docs) {
  if (store === null) return 0
  let imported = 0
  for (const doc of docs ?? []) {
    if (typeof doc?.sessionId !== 'string') continue
    const existing = await store.read(doc.sessionId)
    if (existing !== null) continue
    if (await store.write(doc)) imported += 1
  }
  return imported
}
