// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! Whether Claude Code is on this computer (feature F-PROV-3).
//!
//! The app only looks for the program by name, in the places its own
//! documentation gives and in the folders of the search path. It does not
//! run it, does not open it, and looks at none of its files or settings.
//! Using it for Claude models is not built here: that waits for spec
//! question Q3 (decision D62).

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

/// The names the program has in a folder of programs.
fn names(windows: bool) -> &'static [&'static str] {
    if windows {
        &["claude.exe", "claude.cmd"]
    } else {
        &["claude"]
    }
}

/// The folders, inside the user's home folder, where Anthropic's
/// installers put the program: the current one first, then the older one.
const HOME_FOLDERS: [&[&str]; 2] = [&[".local", "bin"], &[".claude", "local"]];

/// Where the program is, if it is on this computer: in one of the usual
/// folders under `home`, or in a folder of `search_path`. Only a file
/// counts, not a folder of that name.
pub fn find(home: Option<&Path>, search_path: Option<&OsStr>, windows: bool) -> Option<PathBuf> {
    let usual = home.into_iter().flat_map(|home| {
        HOME_FOLDERS.iter().map(|parts| {
            parts
                .iter()
                .fold(home.to_path_buf(), |folder, part| folder.join(part))
        })
    });
    let searched = search_path.into_iter().flat_map(std::env::split_paths);
    usual
        .chain(searched)
        // An empty or relative entry would mean "wherever the app was
        // started", which says nothing about what is installed.
        .filter(|folder| folder.is_absolute())
        .flat_map(|folder| names(windows).iter().map(move |name| folder.join(name)))
        .find(|program| program.is_file())
}

/// What the interface is told. Not where the program is: it has no use
/// for that.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Status {
    pub installed: bool,
    /// The system the app runs on, for the "how to get it" step.
    pub system: &'static str,
}

/// Looks on this computer.
pub fn status() -> Status {
    let windows = cfg!(windows);
    let home = std::env::var_os(if windows { "USERPROFILE" } else { "HOME" }).map(PathBuf::from);
    let search_path = std::env::var_os("PATH");
    Status {
        installed: find(home.as_deref(), search_path.as_deref(), windows).is_some(),
        system: if windows { "windows" } else { "macos" },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::OsString;
    use std::fs;

    /// A pretend home folder and two pretend program folders, removed when
    /// the test ends.
    struct Machine {
        root: PathBuf,
    }

    impl Machine {
        fn new(name: &str) -> Self {
            let root = std::env::temp_dir()
                .join(format!("claude-code-test-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            for folder in ["home", "programs-a", "programs-b"] {
                fs::create_dir_all(root.join(folder)).expect("a folder for the test");
            }
            Self { root }
        }

        fn home(&self) -> PathBuf {
            self.root.join("home")
        }

        fn search_path(&self) -> OsString {
            std::env::join_paths([self.root.join("programs-a"), self.root.join("programs-b")])
                .expect("a search path")
        }

        fn put(&self, parts: &[&str]) -> PathBuf {
            let file = parts
                .iter()
                .fold(self.root.clone(), |path, part| path.join(part));
            fs::create_dir_all(file.parent().expect("a folder")).expect("made");
            fs::write(&file, "not the real program").expect("written");
            file
        }

        fn find(&self, windows: bool) -> Option<PathBuf> {
            find(Some(&self.home()), Some(&self.search_path()), windows)
        }
    }

    impl Drop for Machine {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    #[test]
    fn with_claude_code_absent_it_is_not_found() {
        let machine = Machine::new("absent");

        assert_eq!(machine.find(false), None);
        assert_eq!(machine.find(true), None);
        assert_eq!(find(None, None, false), None);
    }

    #[test]
    fn it_is_found_where_the_installer_puts_it() {
        let machine = Machine::new("installer");
        let program = machine.put(&["home", ".local", "bin", "claude"]);
        assert_eq!(machine.find(false), Some(program));
        // That name is not a program on Windows.
        assert_eq!(machine.find(true), None);

        let program = machine.put(&["home", ".local", "bin", "claude.exe"]);
        assert_eq!(machine.find(true), Some(program));
    }

    #[test]
    fn it_is_found_where_the_older_installer_put_it() {
        let machine = Machine::new("older");
        let program = machine.put(&["home", ".claude", "local", "claude"]);

        assert_eq!(machine.find(false), Some(program));
    }

    #[test]
    fn it_is_found_in_any_folder_of_the_search_path() {
        let machine = Machine::new("search-path");
        let program = machine.put(&["programs-b", "claude"]);
        assert_eq!(machine.find(false), Some(program));

        let machine = Machine::new("search-path-windows");
        let program = machine.put(&["programs-b", "claude.cmd"]);
        assert_eq!(machine.find(true), Some(program));
    }

    #[test]
    fn a_folder_of_that_name_or_a_program_with_a_longer_name_is_not_it() {
        let machine = Machine::new("not-it");
        fs::create_dir_all(machine.root.join("programs-a").join("claude")).expect("made");
        machine.put(&["programs-b", "claude-helper"]);
        machine.put(&["home", ".local", "bin", "claudette"]);
        // Its settings folder alone does not mean the program is there.
        machine.put(&["home", ".claude", "settings.json"]);

        assert_eq!(machine.find(false), None);
    }

    #[test]
    fn an_empty_or_relative_entry_of_the_search_path_is_not_looked_in() {
        let machine = Machine::new("relative");
        let entries =
            std::env::join_paths([PathBuf::new(), PathBuf::from("."), PathBuf::from("src")])
                .expect("a search path");

        // The tests run in the crate's folder; nothing there counts.
        assert_eq!(find(Some(&machine.home()), Some(&entries), false), None);
        assert_eq!(find(Some(Path::new("relative-home")), None, false), None);
    }

    #[test]
    fn the_interface_is_told_whether_and_on_which_system_and_not_where() {
        let told = serde_json::to_value(status()).expect("serialized");
        let fields: Vec<_> = told
            .as_object()
            .expect("an object")
            .keys()
            .cloned()
            .collect();

        assert_eq!(fields, ["installed", "system"]);
        assert_eq!(
            told["system"],
            if cfg!(windows) { "windows" } else { "macos" }
        );
        assert!(told["installed"].is_boolean());
    }
}
