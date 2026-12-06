/** 追加到已有笔记：段落生成、合并、路径安全、目录清单。 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mergeAppend, renderAppendSection } from '../lib/note.js'
import { listNotes, readNote, resolveInsideVault } from '../lib/vault.js'

test('追加段只放这次的内容，带日期小标题', () => {
  const section = renderAppendSection({
    title: '第二轮',
    tree: [{ title: '问一', brief: '', children: [] }],
    briefs: [{ title: '答一', text: '答一正文' }],
    date: '2026-12-06',
  })
  assert.match(section, /## 追加 · 2026-12-06/)
  assert.match(section, /\*\*第二轮\*\*/)
  assert.match(section, /- \*\*问一\*\*/)
  assert.match(section, /- \*\*答一\*\*：答一正文/)
})

test('合并时原内容一个字节都不动', () => {
  const original = '# 已有笔记\n\n旧内容'
  const merged = mergeAppend(original, renderAppendSection({ date: '2026-12-06', tree: [] }))
  assert.ok(merged.startsWith(original), '原文必须在最前面原样保留')
  assert.match(merged, /## 追加 · 2026-12-06/)
})

test('原文件为空时就是新段落本身', () => {
  const section = renderAppendSection({ date: '2026-12-06', tree: [] })
  assert.equal(mergeAppend('', section), section)
})

test('路径不许跑出库外', () => {
  const root = 'D:\\vault'
  assert.throws(() => resolveInsideVault('../../etc/passwd', root), /path-escapes-vault/)
  assert.ok(resolveInsideVault('a/b.md', root).endsWith('b.md'))
  assert.ok(resolveInsideVault('a/b.md', root).startsWith('D:\\vault'))
})

test('listNotes 只列 .md，readNote 读得到内容', async () => {
  const home = await mkdtemp(join(tmpdir(), 'tt-vault-'))
  await mkdir(join(home, '分类'), { recursive: true })
  await writeFile(join(home, '分类', 'a.md'), 'A', 'utf8')
  await writeFile(join(home, '分类', 'b.txt'), 'B', 'utf8')
  assert.deepEqual(await listNotes('分类', home), ['a.md'])
  assert.equal(await readNote('分类/a.md', home), 'A')
})
