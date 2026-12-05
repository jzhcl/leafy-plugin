/**
 * 部署脚本
 * ------------------------------------------------------------------
 * 把 dist/<id>-<version>/ 复制到宿主的插件目录。
 *
 * 用法：
 *   node deploy.js                       # 部署当前版本
 *   node deploy.js --version 0.0.5       # 部署历史版本（历史版本必须已存在；不会重新 build）
 *   node deploy.js --watch               # 监听 src/** + plugin.json，自动重新 build + 部署（仅当前版本）
 *   node deploy.js --target DIR          # 部署到自定义目录
 *   node deploy.js --uninstall           # 删除当前版本的部署
 *
 * build 时机（当前版本）：
 *   - 产物目录 dist/<id>-<version>/ 不存在 → 自动 build
 *   - 产物目录已存在                        → 删除旧产物 + 重新 build（保证最新代码）
 *
 * 历史版本（--version）：
 *   - 只复制已存在的产物，不会重新 build
 *
 * 平台默认目标：
 *   Windows : %APPDATA%/light-player/plugins/<id>-<version>/
 *   macOS   : ~/Library/Application Support/light-player/plugins/<id>-<version>/
 *   Linux   : ~/.config/light-player/plugins/<id>-<version>/
 *
 * 仅本地文件操作，不依赖宿主进程是否运行 —— 复制完重启宿主即可生效。
 */

const path = require('path')
const fs = require('fs')
const os = require('os')
const { execSync } = require('child_process')

const ROOT = __dirname
const SRC = path.join(ROOT, 'src')
const DIST = path.join(ROOT, 'dist')
const MANIFEST_PATH = path.join(ROOT, 'plugin.json')

const args = parseArgs(process.argv.slice(2))
const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf-8'))
const pluginId = manifest.id
const currentVersion = manifest.version
const version = args.version || currentVersion
const isCurrent = version === currentVersion

const artifactDir = path.join(DIST, `${pluginId}-${version}`)
const defaultTarget = path.join(defaultPluginDir(), `${pluginId}-${version}`)
const target = args.target || defaultTarget

if (args.uninstall) {
    uninstall(target)
} else if (args.watch) {
    if (!isCurrent) {
        console.error('✗ --watch 只支持当前版本（plugin.json 的 version）')
        process.exit(1)
    }
    watch()
} else {
    if (isCurrent) {
        // 当前版本：确保 dist/<id>-<version>/ 是最新构建
        ensureBuiltCurrentVersion()
    } else {
        // 历史版本：必须已存在
        if (!fs.existsSync(artifactDir)) {
            console.error(`✗ ${artifactDir} 不存在；历史版本只能部署已存在的产物`)
            console.error(`  请先用对应版本的源码 npm run build，或用当前版本号`)
            process.exit(1)
        }
    }
    copyArtifact(artifactDir, target)
    console.log(`✔ deployed v${version} → ${target}`)
}

// ============================================================================
// 命令
// ============================================================================

function build() {
    console.log('› building …')
    execSync('node build.cjs', { stdio: 'inherit', cwd: ROOT })
}

function ensureBuiltCurrentVersion() {
    if (fs.existsSync(artifactDir)) {
        console.log(`· 删除旧产物 ${path.relative(ROOT, artifactDir)}/，重新构建`)
        fs.rmSync(artifactDir, { recursive: true, force: true })
        build()
    } else {
        console.log(`· ${path.relative(ROOT, artifactDir)}/ 不存在，自动构建`)
        build()
    }
}

function copyArtifact(src, dst) {
    if (!fs.existsSync(src)) {
        console.error(`✗ ${src} 不存在`)
        process.exit(1)
    }
    fs.mkdirSync(dst, { recursive: true })
    copyDir(src, dst)
}

function uninstall(dir) {
    if (!fs.existsSync(dir)) {
        console.log(`· ${dir} 不存在，无需卸载`)
        return
    }
    fs.rmSync(dir, { recursive: true, force: true })
    console.log(`✔ uninstalled v${version} → ${dir}`)
}

function watch() {
    ensureBuiltCurrentVersion()
    copyArtifact(artifactDir, target)
    console.log(`✔ deployed → ${target}`)
    console.log('› watching src/** + plugin.json …  (Ctrl+C to stop)')

    let pending = false
    const trigger = () => {
        if (pending) return
        pending = true
        setTimeout(() => {
            pending = false
            try {
                ensureBuiltCurrentVersion()
                copyArtifact(artifactDir, target)
                console.log(`✔ redeployed ${new Date().toLocaleTimeString()} → ${target}`)
            } catch (e) {
                console.error('✗ redeploy failed:', e.message)
            }
        }, 150)
    }

    const watchPaths = [SRC, MANIFEST_PATH]
    for (const p of watchPaths) {
        try {
            fs.watch(p, { recursive: p !== MANIFEST_PATH }, trigger)
        } catch (e) {
            // 某些平台不支持 recursive；逐项注册文件
            if (fs.statSync(p).isDirectory()) {
                for (const f of walk(p)) fs.watch(f, trigger)
            }
        }
    }
}

// ============================================================================
// helpers
// ============================================================================

function parseArgs(argv) {
    const out = { target: '', watch: false, uninstall: false, version: '' }
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i]
        if (a === '--watch' || a === '-w') out.watch = true
        else if (a === '--uninstall') out.uninstall = true
        else if (a === '--version') out.version = argv[++i]
        else if (a.startsWith('--version=')) out.version = a.slice('--version='.length)
        else if (a === '--target') out.target = argv[++i]
        else if (a.startsWith('--target=')) out.target = a.slice('--target='.length)
    }
    return out
}

function defaultPluginDir() {
    const home = os.homedir()
    switch (process.platform) {
        case 'win32':
            // 兼容 Git Bash 等不会透传 APPDATA 的环境
            return path.join(
                process.env.APPDATA || path.join(home, 'AppData/Roaming'),
                'light-player',
                'plugins'
            )
        case 'darwin':
            return path.join(home, 'Library/Application Support/light-player/plugins')
        default:
            return path.join(
                process.env.XDG_CONFIG_HOME || path.join(home, '.config'),
                'light-player',
                'plugins'
            )
    }
}

function copyDir(src, dst) {
    fs.mkdirSync(dst, { recursive: true })
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
        const s = path.join(src, entry.name)
        const d = path.join(dst, entry.name)
        if (entry.isDirectory()) copyDir(s, d)
        else fs.copyFileSync(s, d)
    }
}

function walk(dir) {
    const out = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, entry.name)
        if (entry.isDirectory()) out.push(...walk(p))
        else out.push(p)
    }
    return out
}
