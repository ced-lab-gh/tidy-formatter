// What a project config file (.soukformatrc, .jsbeautifyrc) could not contribute,
// said while formatting instead of only in "Show Effective Configuration".
import * as vscode from 'vscode';
import { getTidyOutputChannel } from '../diagnostics/outputChannel';

/** Problems already written to the channel this session, keyed by file and message. */
const loggedProblems = new Set<string>();
/** File names already announced as unreadable (one toast each per session). */
const announcedUnreadable = new Set<string>();
const SHOW_DETAILS = 'Show Details';

/** Forget what was already said. Tests use it. */
export function resetConfigNotices(): void {
  loggedProblems.clear();
  announcedUnreadable.clear();
}

/** Each warning once in the output channel, and one toast when the whole file was unusable. */
export function reportProjectFile(
  name: string,
  file: { path?: string; warnings: readonly string[]; unreadable?: boolean }
): void {
  if (file.path === undefined || file.warnings.length === 0) {
    return;
  }
  try {
    const channel = getTidyOutputChannel();
    for (const warning of file.warnings) {
      const key = `${file.path}\0${warning}`;
      if (loggedProblems.has(key)) {
        continue;
      }
      loggedProblems.add(key);
      const where = warning.includes(file.path) ? '' : `${file.path}: `;
      channel.appendLine(`[config] ${where}${warning}`.replace(/[\r\n]+/g, ' ').slice(0, 500));
    }
    if (file.unreadable !== true || announcedUnreadable.has(name)) {
      return;
    }
    announcedUnreadable.add(name);
    const message = `Tidy: ${name} could not be read, so its options are not applied.`;
    void vscode.window.showWarningMessage(message, SHOW_DETAILS).then((picked) => {
      if (picked === SHOW_DETAILS) {
        channel.show(true);
      }
    });
  } catch {
    // No channel or window (host teardown, a test double): a diagnostic surface
    // must not break a format; "Show Effective Configuration" still lists it all.
  }
}
