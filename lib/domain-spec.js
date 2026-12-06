/**
 * 官方存储的 schema。单独一个文件：zod 只在真正要开 domain 时才被 import，
 * 这样单元测试不必为了一个 schema 去装 zod。
 */
import { z } from 'zod'

export const DOMAIN_NAME = 'tree_talk'
export const DOMAIN_VERSION = 1
export const TABLE = 'sessions'

/**
 * 只校验外层形状：节点内部字段随功能演进而增删，
 * 在这里写死会把「加一个字段」变成一次 schema 迁移。
 */
export function domainSpec() {
  const docSchema = z.object({
    version: z.number(),
    sessionId: z.string(),
    nodes: z.array(z.unknown()),
  }).catchall(z.unknown())

  return {
    name: DOMAIN_NAME,
    version: DOMAIN_VERSION,
    tables: { [TABLE]: { valueSchema: docSchema } },
  }
}
