// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

// Finds engine processes in the operating system's process list. Used
// after the UI tests, to show that the app took its engine with it when it
// quit (feature F-ENG-1).

/**
 * The process numbers of every engine in a process list.
 *
 * On Windows the list is the output of `tasklist /FO CSV /NH`. Elsewhere it
 * is the output of `ps -axo pid=,comm=`, one number and one program per line.
 * An engine is a program named exactly "opencode", in any folder.
 */
export function engineProcesses(list: string, platform: string): string[] {
  const found: string[] = [];

  for (const line of list.split(/\r?\n/)) {
    if (platform === "win32") {
      const match = /^"([^"]*)","(\d+)"/.exec(line);
      if (match !== null && match[1].toLowerCase() === "opencode.exe") {
        found.push(match[2]);
      }
    } else {
      const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
      if (match !== null && /(^|\/)opencode$/.test(match[2])) {
        found.push(match[1]);
      }
    }
  }
  return found;
}
