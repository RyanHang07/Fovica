// Builds the Windows installer: npm run installer
// Packs the service first; `--keep-pack` reuses sidecar/dist/service.
// Anything else is passed to `tauri build`.
// Raise "version" in package.json first: an installed Fovica only offers a
// newer one. The checksum is written last and marks the installer as finished.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const root = path.resolve(app, '..')
const args = process.argv.slice(2)

const { version } = JSON.parse(readFileSync(path.join(app, 'package.json'), 'utf8'))
const installer = path.join(app, `src-tauri/target/release/bundle/nsis/Fovica_${version}_x64-setup.exe`)
rmSync(`${installer}.sha256`, { force: true })

function run(command, commandArgs, env = process.env) {
  const { status, error } = spawnSync(command, commandArgs, { cwd: app, env, stdio: 'inherit' })
  if (error) throw error
  if (status) process.exit(status)
}

if (!args.includes('--keep-pack')) {
  run(path.join(root, 'sidecar/.venv/Scripts/python.exe'), [path.join(root, 'sidecar/tools/pack.py')])
}

// Panic messages carry source paths, which hold the Windows user name.
// The last matching prefix wins, so the widest comes first.
const cargo = process.env.CARGO_HOME ?? path.join(homedir(), '.cargo')
const rustup = process.env.RUSTUP_HOME ?? path.join(homedir(), '.rustup')
const flags = [[homedir(), 'home'], [rustup, 'rustup'], [cargo, 'cargo'], [root, 'fovica']]
  .map(([from, to]) => `--remap-path-prefix=${from}=${to}`)

run(
  process.execPath,
  [
    path.join(app, 'node_modules/@tauri-apps/cli/tauri.js'), 'build',
    '--config', 'src-tauri/installer/tauri.conf.json',
    ...args.filter((arg) => arg !== '--keep-pack'),
  ],
  { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join('\x1f') },
)

const hash = createHash('sha256')
for await (const chunk of createReadStream(installer)) hash.update(chunk)
writeFileSync(`${installer}.sha256`, `${hash.digest('hex')}  ${path.basename(installer)}\n`)
