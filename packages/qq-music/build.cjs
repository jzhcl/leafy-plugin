/**
 * 把 src/index.ts 打成 ESM 单文件 dist/index.mjs。
 * axios 作为正式依赖不打包；构建产物随仓库分发（宿主不编译插件）。
 */
const esbuild = require('esbuild')
const path = require('path')
const fs = require('fs')

const ROOT = __dirname
const outFile = path.join(ROOT, 'dist', 'index.mjs')

fs.mkdirSync(path.dirname(outFile), { recursive: true })
esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'src', 'index.ts')],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node20',
    outfile: outFile,
    external: ['axios'],
    mainFields: ['module', 'main'],
})

console.log(`build done -> dist/index.mjs (${fs.statSync(outFile).size} bytes)`)
