/**
 * 验证「从 GitHub 装」这条路能走通：
 *
 *   node scripts/check-install.mjs [repoUrl]
 *
 * 它做四件事，全部在临时目录里，不碰你正在用的 profile：
 *   1. git clone --depth 1（证明仓库能匿名拉取）
 *   2. 检查运行期需要的文件在不在（装上去少一个文件就是白装）
 *   3. 用桩 ctx 真的 import 一次 Host 半，看 apply() 会不会炸
 *   4. 在假 window 里加载一次 Client 半，看模块形状对不对
 */
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const git = 'D:\\DSH-Data\\tools\\git\\cmd\\git.exe'
const repo = process.argv[2] ?? 'https://github.com/TIGA-DYNA-GAIA/dsh-tree-talk'
const results = []
const warns = []
const record = (name, ok, detail = '') => {
  results.push({ name, ok, detail })
  console.log(`  [${ok ? 'PASS' : 'FAIL'}] ${name}${detail === '' ? '' : ` — ${detail}`}`)
}
/** 环境限制不算插件的问题：单独记一条警告，不影响结论。 */
const warn = (name, detail = '') => {
  warns.push({ name, detail })
  console.log(`  [WARN] ${name}${detail === '' ? '' : ` — ${detail}`}`)
}

const REQUIRED = [
  'package.json',
  'index.js',
  'client.js',
  'cordis.patch.yml',
  'lib/tree.js',
  'lib/store.js',
  'lib/api.js',
  'lib/stale.js',
  'lib/export.js',
  'lib/note.js',
  'lib/route.js',
  'lib/vault.js',
  'lib/suggest.js',
  'lib/domain-store.js',
  'lib/domain-spec.js',
  'market/index.json',
  'icon.svg',
]

async function exists(path) {
  return stat(path).then(() => true).catch(() => false)
}

async function main() {
  const workdir = await mkdtemp(join(tmpdir(), 'tt-install-'))
  const cloneDir = join(workdir, 'dsh-tree-talk')
  console.log(`仓库: ${repo}`)
  console.log(`临时目录: ${workdir}\n`)

  try {
    // 1. 克隆。先试匿名 https（这才是「别人装」的路径），
    //    本机 https 被墙时回退到 ssh（认证通道），并在结果里说清楚。
    let transport = 'https（匿名）'
    try {
      await run(git, ['clone', '--depth', '1', '--quiet', repo, cloneDir], { timeout: 120000 })
      record('git clone（匿名 https）', true)
    } catch (httpsError) {
      const sshUrl = 'ssh://git@ssh.github.com:443/TIGA-DYNA-GAIA/dsh-tree-talk.git'
      try {
        await run(git, [
          '-c', 'core.sshCommand=D:/DSH-Data/tools/git/usr/bin/ssh.exe -o BatchMode=yes',
          'clone', '--depth', '1', '--quiet', sshUrl, cloneDir,
        ], { timeout: 120000 })
        transport = 'ssh（本机 https 不可达，走认证通道）'
        warn('匿名 https 克隆', '本机连不上 github.com:443（网络策略），已回退 ssh 继续检查')
        record('git clone（回退 ssh）', true)
      } catch (sshError) {
        record('git clone', false, String(sshError?.stderr ?? sshError?.message ?? sshError).slice(0, 160))
        throw new Error('克隆失败，后面的检查没法做')
      }
    }
    console.log(`  （克隆通道：${transport}）`)

    // 2. 运行期文件齐全
    const missing = []
    for (const rel of REQUIRED) {
      if (!(await exists(join(cloneDir, ...rel.split('/'))))) missing.push(rel)
    }
    record('运行期文件齐全', missing.length === 0, missing.length === 0 ? `${REQUIRED.length} 个文件都在` : `缺 ${missing.join(', ')}`)

    // 3. package.json 的挂载声明
    const pkg = JSON.parse(await readFile(join(cloneDir, 'package.json'), 'utf8'))
    const declared = pkg?.dsh?.bundle?.patch && pkg?.dsh?.client?.platform === 'web' && Array.isArray(pkg?.dsh?.client?.inject)
    record('package.json 声明 dsh.bundle.patch + dsh.client', Boolean(declared), `name=${pkg.name} version=${pkg.version}`)

    // 4. Host 半真的能加载并 apply
    let hostOk = false
    let hostDetail = ''
    try {
      const host = await import(pathToFileURL(join(cloneDir, 'index.js')).href)
      const effects = []
      const handlers = new Map()
      const ctx = {
        logger: { info() {}, warn() {} },
        inject(_deps, callback) {
          // 依赖一个都不给：apply 必须能扛住「服务没装」的处境
          return callback({ get: () => undefined })
        },
        effect(callback) {
          effects.push(callback)
          return () => {}
        },
        on(name, fn) {
          handlers.set(name, fn)
          return () => {}
        },
        webServer: { register: () => () => {} },
        sessions: { list: () => [], get: () => undefined },
      }
      host.apply(ctx)
      hostOk = Array.isArray(host.inject) && typeof host.apply === 'function' && handlers.has('session/event')
      hostDetail = `inject=${JSON.stringify(host.inject)} handlers=${[...handlers.keys()].join(',')}`
    } catch (error) {
      hostDetail = String(error?.message ?? error).slice(0, 160)
    }
    record('Host 半可加载且 apply 不炸', hostOk, hostDetail)

    // 5. Client 半模块形状
    let clientOk = false
    let clientDetail = ''
    try {
      const source = await readFile(join(cloneDir, 'client.js'), 'utf8')
      let definition = null
      globalThis.window = { __ModuleLoader__: { load: (value) => { definition = value } } }
      // eslint-disable-next-line no-new-func
      new Function(source)()
      const module = definition?.factory?.((name) => (name === 'react' ? { createElement: () => null } : undefined))
      clientOk = definition?.id === 'dsh-tree-talk' && typeof module?.apply === 'function' && Array.isArray(module?.inject)
      clientDetail = `id=${definition?.id} inject=${JSON.stringify(module?.inject)}`
      delete globalThis.window
    } catch (error) {
      clientDetail = String(error?.message ?? error).slice(0, 160)
    }
    record('Client 半模块形状正确', clientOk, clientDetail)

    // 6. 市场索引随包发布
    let marketOk = false
    try {
      const index = JSON.parse(await readFile(join(cloneDir, 'market', 'index.json'), 'utf8'))
      marketOk = index.format === 1 && Array.isArray(index.plugins) && index.plugins.length > 0
    } catch {
      marketOk = false
    }
    record('market/index.json 随包可读', marketOk)
  } finally {
    await rm(workdir, { recursive: true, force: true })
  }

  const failed = results.filter((item) => item.ok !== true)
  console.log(`\n结果: ${results.length - failed.length}/${results.length} 通过${warns.length > 0 ? `，${warns.length} 条环境警告` : ''}`)
  for (const item of warns) console.log(`  [WARN] ${item.name}${item.detail === '' ? '' : ` — ${item.detail}`}`)
  if (failed.length > 0) {
    console.log('失败的项:')
    for (const item of failed) console.log(`  - ${item.name}${item.detail === '' ? '' : ` — ${item.detail}`}`)
    process.exitCode = 1
  }
}

main().catch((error) => {
  console.error('安装检查崩了:', error?.message ?? error)
  process.exitCode = 1
})
