// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! Project notes (feature F-PROJ-3).
//!
//! Each project has one short text that the user writes: its goals, what
//! was decided, and where work stopped. It is kept with the project and
//! given to every new session in that project, so an agent starts with
//! it. One project's notes are never part of another's.

use rusqlite::OptionalExtension;

use crate::store::Store;

/// The most a project's notes can hold, in bytes. They go into every new
/// session, where every byte is paid for, so they are to stay short.
pub const MOST_NOTES: usize = 16 * 1024;

fn failed(error: rusqlite::Error) -> String {
    format!("The app could not use its database: {error}.")
}

const NO_PROJECT: &str = "There is no such project.";

impl Store {
    /// A project's notes. A project without notes has the empty text.
    pub fn notes(&self, project: i64) -> Result<String, String> {
        self.connection
            .query_row(
                "SELECT notes FROM projects WHERE id = ?1",
                [project],
                |row| row.get(0),
            )
            .optional()
            .map_err(failed)?
            .ok_or_else(|| NO_PROJECT.to_owned())
    }

    /// Saves a project's notes as they are now, exactly as written.
    pub fn set_notes(&self, project: i64, notes: &str) -> Result<(), String> {
        if notes.len() > MOST_NOTES {
            return Err(format!(
                "The notes are too long to save. They can hold about {} thousand characters, because every new session is given all of them.",
                MOST_NOTES / 1024
            ));
        }
        if notes.contains('\0') {
            return Err("The notes hold a character that cannot be saved.".to_owned());
        }
        let changed = self
            .connection
            .execute(
                "UPDATE projects SET notes = ?2 WHERE id = ?1",
                (project, notes),
            )
            .map_err(failed)?;
        if changed == 0 {
            return Err(NO_PROJECT.to_owned());
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::MOST_NOTES;
    use crate::store::Store;
    use std::path::PathBuf;

    /// A database with two projects, in a folder removed when the test ends.
    struct Place {
        folder: PathBuf,
        a: i64,
        b: i64,
    }

    impl Place {
        fn new(name: &str) -> Self {
            let folder =
                std::env::temp_dir().join(format!("notes-test-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&folder);
            for part in ["app", "a", "b"] {
                std::fs::create_dir_all(folder.join(part)).expect("a folder for the test");
            }
            let mut place = Self { folder, a: 0, b: 0 };
            let store = place.store();
            let app = place.folder.join("app");
            place.a = store
                .add_project("A", &place.folder.join("a"), &app)
                .expect("project A")
                .id;
            place.b = store
                .add_project("B", &place.folder.join("b"), &app)
                .expect("project B")
                .id;
            place
        }

        fn store(&self) -> Store {
            Store::open(&self.folder.join("app").join("app.sqlite")).expect("the database")
        }
    }

    impl Drop for Place {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.folder);
        }
    }

    #[test]
    fn a_new_project_has_no_notes() {
        let place = Place::new("none");
        assert_eq!(place.store().notes(place.a), Ok(String::new()));
    }

    #[test]
    fn notes_that_were_changed_are_in_the_database_and_still_there_after_a_restart() {
        let place = Place::new("kept");
        let written =
            "Goal: a booking page.\nDecided: no accounts.\n\nStopped at: the date picker. ✓";
        {
            let store = place.store();
            store.set_notes(place.a, "A first draft.").expect("saved");
            store.set_notes(place.a, written).expect("saved");
        }

        // Another opening of the database, as after a restart.
        assert_eq!(place.store().notes(place.a).as_deref(), Ok(written));
    }

    #[test]
    fn one_projects_notes_are_not_anothers() {
        let place = Place::new("apart");
        let store = place.store();
        store.set_notes(place.a, "Only for A.").expect("saved");

        assert_eq!(store.notes(place.b), Ok(String::new()));
        store.set_notes(place.b, "Only for B.").expect("saved");
        assert_eq!(store.notes(place.a).as_deref(), Ok("Only for A."));
        assert_eq!(store.notes(place.b).as_deref(), Ok("Only for B."));
    }

    #[test]
    fn notes_can_be_emptied() {
        let place = Place::new("emptied");
        let store = place.store();
        store.set_notes(place.a, "Something.").expect("saved");
        store.set_notes(place.a, "").expect("saved");
        assert_eq!(store.notes(place.a), Ok(String::new()));
    }

    #[test]
    fn notes_too_long_or_for_no_project_are_refused_and_nothing_changes() {
        let place = Place::new("refused");
        let store = place.store();
        store.set_notes(place.a, "As they were.").expect("saved");

        let problem = store
            .set_notes(place.a, &"x".repeat(MOST_NOTES + 1))
            .expect_err("too long");
        assert!(problem.contains("too long"), "{problem}");
        assert!(store.set_notes(place.a, "a\0b").is_err());
        assert!(store.set_notes(999, "For nobody.").is_err());
        assert!(store.notes(999).is_err());

        // The longest allowed is taken.
        assert_eq!(store.notes(place.a).as_deref(), Ok("As they were."));
        store
            .set_notes(place.a, &"x".repeat(MOST_NOTES))
            .expect("as long as allowed");
    }

    #[test]
    fn a_database_from_before_notes_gains_them_and_keeps_its_projects() {
        let place = Place::new("older");
        let file = place.folder.join("app").join("older.sqlite");
        let folder = place.folder.join("a");
        {
            // The layout as it was before this step.
            let older = Store::open_with(&file, &crate::store::STEPS[..3]).expect("older");
            older
                .add_project("Kept", &folder, &place.folder.join("app"))
                .expect("a project");
        }

        let store = Store::open(&file).expect("brought up to date");
        let projects = store.projects().expect("projects");
        assert_eq!(projects.len(), 1);
        assert_eq!(projects[0].name, "Kept");
        assert_eq!(store.notes(projects[0].id), Ok(String::new()));
    }
}
