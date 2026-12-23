import { execFile } from 'node:child_process'

/**
 * Reads what Electron does not tell of a screen, by the bridge of macOS to AppKit: `safeAreaInsets.top` is how high
 * the camera housing is, and the two areas at the top are what is left of the menu bar beside it. It takes a
 * quarter of a second, asks for no permission and talks to no app.
 */
const script = `
ObjC.import('AppKit')
const found = []
const screens = $.NSScreen.screens
for (let i = 0; i < screens.count; i++) {
  const screen = screens.objectAtIndex(i)
  found.push({
    id: ObjC.unwrap(screen.deviceDescription.objectForKey('NSScreenNumber')),
    width: screen.frame.size.width,
    top: screen.safeAreaInsets.top,
    left: screen.auxiliaryTopLeftArea.size.width,
    right: screen.auxiliaryTopRightArea.size.width,
  })
}
JSON.stringify(found)`

/** How long the answer may take; after that there is only the menu bar. */
const longest = 5000

/** Once `signal` aborts, its process ends too: a stuck one does not hear a milder signal. */
export const probeScreens = (signal: AbortSignal) =>
  new Promise<string>((resolve, reject) => {
    execFile(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', script],
      { timeout: longest, killSignal: 'SIGKILL', signal },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    )
  })
