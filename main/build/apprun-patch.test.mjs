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
    const begin = script.indexOf('args=("$@")')
    const end = script.indexOf('\n', script.indexOf('NUMBER_OF_ARGS=', begin))
    assert.ok(begin >= 0 && end > begin)
    const selection = script.slice(begin, end) + '\nprintf "%s\\n" "${args[@]}"'
    for (const [desktop, wayland, supplied, expected] of [
      ['KDE','wayland-0',[], '--ozone-platform=wayland'],
      ['kde','wayland-0',[], '--ozone-platform=wayland'],
      ['GNOME','wayland-0',[], '--ozone-platform=x11'],
      ['KDE','',[], '--ozone-platform=x11'],
      ['KDE','wayland-0',['--ozone-platform=x11'], '--ozone-platform=x11'],
    ]) {
      const output = execFileSync('bash', ['-c', selection, 'test', ...supplied], {env:{...process.env, XDG_CURRENT_DESKTOP:desktop, WAYLAND_DISPLAY:wayland},encoding:'utf8'}).trim().split('\n')
      assert.deepEqual(output.filter(arg => arg.startsWith('--ozone-platform=')), [expected])
      assert.ok(output.includes('--no-updates'))
    }
    execFileSync('bash', ['-n', join(dir, 'squashfs-root', 'AppRun')])
  } finally { rmSync(dir, { recursive: true, force: true }) }
}
