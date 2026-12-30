import { fileURLToPath } from 'node:url'
import { spawn, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { parseWebLink, validateLocalPath, check } from '../core/guard.mjs'
export function openItem(target, isFolder = false) {
  const validatedTarget = isFolder ? validateLocalPath(target, true) : parseWebLink(target)
  const executable =
    process.platform === 'darwin' ? '/usr/bin/open' : isFolder ? 'explorer.exe' : 'rundll32.exe'
  const launchArgs =
    process.platform === 'win32' && !isFolder
      ? ['url.dll,FileProtocolHandler', validatedTarget]
      : [validatedTarget]
  const child = spawn(executable, launchArgs, { windowsHide: true, stdio: 'ignore' })
  return new Promise((resolve, reject) => {
    child.once('error', reject)
    child.once('spawn', resolve)
  })
}
export function clipboard(file, isImage = false) {
  validateLocalPath(file)
  if (process.platform === 'win32') {
    execFileSync(
      fileURLToPath(new URL('Clipboard.exe', import.meta.url)),
      [isImage ? 'png' : 'text'],
      {
        input: Buffer.from(file).toString('base64') + '\n',
        windowsHide: true,
        timeout: 8000,
      },
    )
  } else {
    check(process.platform === 'darwin', 'UNAVAILABLE')
    if (isImage)
      execFileSync('/usr/bin/osascript', [
        '-e',
        'on run argv',
        '-e',
        'set the clipboard to (read (POSIX file (item 1 of argv)) as «class PNGf»)',
        '-e',
        'end run',
        file,
      ])
    else execFileSync('/usr/bin/pbcopy', [], { input: fs.readFileSync(file) })
  }
}
