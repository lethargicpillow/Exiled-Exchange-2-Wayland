import { execFileSync } from 'node:child_process'
import { readFileSync, mkdtempSync, rmSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as assert from 'node:assert/strict'
export default function (ctx) {
  if (ctx.target.name !== 'appImage') return
  const dir = mkdtempSync(join(tmpdir(), 'ee2-apprun-'))
  try {
    chmodSync(ctx.file, 0o755)
    execFileSync(ctx.file, ['--appimage-extract', 'AppRun'], { cwd: dir })
    const script = readFileSync(join(dir, 'squashfs-root', 'AppRun'), 'utf8')
    assert.match(script, /--ozone-platform=wayland/)
    assert.match(script, /--ozone-platform=x11/)
    assert.match(script, /--no-updates/)
    execFileSync('bash', ['-n', join(dir, 'squashfs-root', 'AppRun')])
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
