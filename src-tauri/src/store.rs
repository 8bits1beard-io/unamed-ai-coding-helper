// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! The app's own database (build plan stage 0.3, decision D18).
//!
//! One SQLite file in the app's data folder. Only this side of the app
//! reads and writes it: the interface asks for what it needs through named
//! commands and never sends SQL.
//!
//! The file records the version of its own layout. An older file is brought
//! up to date one step at a time, each step whole or not at all. A file the
//! app does not know how to read is refused and left exactly as it is: a
//! newer layout, another program's database, or something that is not a
//! database.

use std::path::Path;

use rusqlite::Connection;

/// Marks a database file as this app's own. SQLite keeps the number in the
/// file's header. The letters are "ACH1".
const APPLICATION_ID: i64 = 0x4143_4831;

/// One step of the layout: the SQL that takes a file from one version to
/// the next. Steps are only ever added to the end, never changed.
type Step = &'static str;

/// Every step so far. The layout's version is how many have been taken.
pub(crate) const STEPS: &[Step] = &[
    // 1: small things the app remembers between runs, by name.
    "CREATE TABLE remembered (
        name TEXT PRIMARY KEY NOT NULL,
        value TEXT NOT NULL
    ) STRICT;",
    // 2: the projects. A folder belongs to one project at most.
    "CREATE TABLE projects (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        folder TEXT NOT NULL UNIQUE CHECK (length(folder) > 0)
    ) STRICT;",
    // 3: conversations. A turn is one message and what came back; a
    // project's turns are its conversation. A project's session is the
    // engine's session its conversation runs in.
    "CREATE TABLE turns (
        id INTEGER PRIMARY KEY,
        project INTEGER NOT NULL REFERENCES projects (id),
        agent TEXT NOT NULL,
        model TEXT NOT NULL,
        question TEXT NOT NULL,
        reply TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '[]',
        state TEXT NOT NULL DEFAULT 'arriving'
            CHECK (state IN ('arriving', 'done', 'failed')),
        error TEXT,
        tokens_input INTEGER,
        tokens_output INTEGER,
        tokens_reasoning INTEGER,
        tokens_cache_read INTEGER,
        tokens_cache_write INTEGER
    ) STRICT;
    CREATE INDEX turns_by_project ON turns (project, id);
    CREATE TABLE sessions (
        project INTEGER PRIMARY KEY REFERENCES projects (id),
        session TEXT NOT NULL,
        agent TEXT NOT NULL
    ) STRICT;",
    // 4: each project's notes: its goals, what was decided, and where
    // work stopped. A project without notes has the empty text.
    "ALTER TABLE projects ADD COLUMN notes TEXT NOT NULL DEFAULT '';",
    // 5: model servers on the user's network, by the address the user
    // typed. The two usual addresses on this machine are not kept here.
    "CREATE TABLE servers (
        id INTEGER PRIMARY KEY,
        kind TEXT NOT NULL CHECK (kind IN ('ollama', 'lmstudio')),
        address TEXT NOT NULL UNIQUE CHECK (length(address) > 0)
    ) STRICT;",
    // 6: providers of the user's own that take a key, by a name and an
    // address. The key is in the keychain, never here.
    "CREATE TABLE endpoints (
        id INTEGER PRIMARY KEY,
        name TEXT NOT NULL UNIQUE CHECK (length(name) > 0),
        address TEXT NOT NULL CHECK (length(address) > 0)
    ) STRICT;",
    // 7: each project's agents. A number is never given out twice, so
    // that what an agent said is never taken for another's. A project
    // also remembers that it was given its starter agents.
    "CREATE TABLE agents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        project INTEGER NOT NULL REFERENCES projects (id),
        name TEXT NOT NULL CHECK (length(trim(name)) > 0),
        role TEXT NOT NULL DEFAULT '',
        instructions TEXT NOT NULL DEFAULT ''
    ) STRICT;
    CREATE INDEX agents_by_project ON agents (project, id);
    ALTER TABLE projects ADD COLUMN starters INTEGER NOT NULL DEFAULT 0;",
];

/// The app's database, open.
#[derive(Debug)]
pub struct Store {
    pub(crate) connection: Connection,
}

/// A refusal, with the reason first and what was done about it last.
fn refused(file: &Path, reason: &str) -> String {
    format!(
        "The app cannot use its database file ({}): {reason}. The file was left as it is.",
        file.display()
    )
}

impl Store {
    /// Opens the database at `file`, making it if it is not there and
    /// bringing an older layout up to date.
    pub fn open(file: &Path) -> Result<Self, String> {
        Self::open_with(file, STEPS)
    }

    pub(crate) fn open_with(file: &Path, steps: &[Step]) -> Result<Self, String> {
        if let Some(folder) = file.parent() {
            std::fs::create_dir_all(folder).map_err(|error| {
                format!(
                    "The app could not make the folder for its database ({}): {error}.",
                    folder.display()
                )
            })?;
        }
        let mut connection = Connection::open(file)
            .map_err(|error| refused(file, &format!("it could not be opened ({error})")))?;

        // Nothing is written until the file is known to be the app's own
        // and no newer than the app.
        let (owner, version, tables) = read_header(&connection)
            .map_err(|_| refused(file, "it is not a database, or it is damaged"))?;
        let fresh = owner == 0 && version == 0 && tables == 0;
        if !fresh && owner != APPLICATION_ID {
            return Err(refused(file, "it is another program's database"));
        }
        let newest = i64::try_from(steps.len()).unwrap_or(i64::MAX);
        if version > newest {
            return Err(refused(
                file,
                "it was made by a newer version of the app than this one",
            ));
        }
        if version < 0 {
            return Err(refused(file, "it is damaged"));
        }

        let problem = |error: rusqlite::Error| {
            format!(
                "The app could not set up its database ({}): {error}.",
                file.display()
            )
        };
        // A change is in the file before the app goes on, and a change cut
        // short by a crash is undone the next time the file is opened.
        connection
            .pragma_update(None, "journal_mode", "WAL")
            .map_err(problem)?;
        connection
            .pragma_update(None, "synchronous", "FULL")
            .map_err(problem)?;
        connection
            .pragma_update(None, "foreign_keys", "ON")
            .map_err(problem)?;

        let taken = usize::try_from(version).unwrap_or(usize::MAX);
        for (step, number) in steps.iter().zip(1_i64..).skip(taken) {
            let change = connection.transaction().map_err(problem)?;
            change.execute_batch(step).map_err(problem)?;
            change
                .pragma_update(None, "application_id", APPLICATION_ID)
                .map_err(problem)?;
            change
                .pragma_update(None, "user_version", number)
                .map_err(problem)?;
            change.commit().map_err(problem)?;
        }

        Ok(Self { connection })
    }

    /// The version of the layout the file has now.
    pub fn layout(&self) -> Result<i64, String> {
        self.connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .map_err(|error| format!("The app could not read its database: {error}."))
    }
}

/// Who the file belongs to, the version of its layout, and how many
/// things it holds. Fails if the file is not a database.
fn read_header(connection: &Connection) -> rusqlite::Result<(i64, i64, i64)> {
    let owner = connection.pragma_query_value(None, "application_id", |row| row.get(0))?;
    let version = connection.pragma_query_value(None, "user_version", |row| row.get(0))?;
    let tables =
        connection.query_row("SELECT count(*) FROM sqlite_schema", [], |row| row.get(0))?;
    Ok((owner, version, tables))
}

#[cfg(test)]
mod tests {
    use super::{Store, APPLICATION_ID, STEPS};
    use rusqlite::Connection;
    use std::path::PathBuf;

    /// A folder of its own for one test, removed when the test ends.
    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str) -> Self {
            let folder =
                std::env::temp_dir().join(format!("store-test-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&folder);
            std::fs::create_dir_all(&folder).expect("a folder for the test");
            Self(folder)
        }

        fn file(&self) -> PathBuf {
            self.0.join("data").join("app.sqlite")
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn bytes(file: &PathBuf) -> Vec<u8> {
        std::fs::read(file).expect("the file can be read")
    }

    const TWO_STEPS: &[&str] = &[
        "CREATE TABLE things (name TEXT NOT NULL) STRICT;",
        "ALTER TABLE things ADD COLUMN size INTEGER NOT NULL DEFAULT 7;",
    ];

    #[test]
    fn a_database_made_in_an_empty_folder_has_the_newest_layout() {
        let folder = Folder::new("fresh");

        let store = Store::open(&folder.file()).expect("a new database");

        assert_eq!(store.layout(), Ok(STEPS.len() as i64));
        let owner: i64 = store
            .connection
            .pragma_query_value(None, "application_id", |row| row.get(0))
            .expect("the owner");
        assert_eq!(owner, APPLICATION_ID);
    }

    #[test]
    fn opening_a_database_again_changes_nothing_in_it() {
        let folder = Folder::new("again");
        {
            let store = Store::open(&folder.file()).expect("a new database");
            store
                .connection
                .execute("INSERT INTO remembered VALUES ('a', 'kept')", [])
                .expect("a row");
        }

        let store = Store::open(&folder.file()).expect("the same database");

        assert_eq!(store.layout(), Ok(STEPS.len() as i64));
        let kept: String = store
            .connection
            .query_row("SELECT value FROM remembered WHERE name = 'a'", [], |row| {
                row.get(0)
            })
            .expect("the row");
        assert_eq!(kept, "kept");
    }

    #[test]
    fn an_older_layout_is_brought_up_to_date_and_keeps_its_rows() {
        let folder = Folder::new("older");
        {
            let store = Store::open_with(&folder.file(), &TWO_STEPS[..1]).expect("layout 1");
            assert_eq!(store.layout(), Ok(1));
            store
                .connection
                .execute("INSERT INTO things (name) VALUES ('first')", [])
                .expect("a row");
        }

        let store = Store::open_with(&folder.file(), TWO_STEPS).expect("layout 2");

        assert_eq!(store.layout(), Ok(2));
        let row: (String, i64) = store
            .connection
            .query_row("SELECT name, size FROM things", [], |row| {
                Ok((row.get(0)?, row.get(1)?))
            })
            .expect("the row");
        assert_eq!(row, ("first".to_owned(), 7));
    }

    #[test]
    fn a_step_that_fails_leaves_the_layout_where_it_was() {
        let folder = Folder::new("half");
        drop(Store::open_with(&folder.file(), &TWO_STEPS[..1]).expect("layout 1"));

        let broken = [
            TWO_STEPS[0],
            "CREATE TABLE more (name TEXT) STRICT; CREATE TABLE things (again TEXT) STRICT;",
        ];
        let problem = Store::open_with(&folder.file(), &broken).expect_err("a failing step");
        assert!(problem.contains("could not set up"), "{problem}");

        // The first half of the failed step is not there either.
        let store = Store::open_with(&folder.file(), &TWO_STEPS[..1]).expect("layout 1 still");
        assert_eq!(store.layout(), Ok(1));
        let more: i64 = store
            .connection
            .query_row(
                "SELECT count(*) FROM sqlite_schema WHERE name = 'more'",
                [],
                |row| row.get(0),
            )
            .expect("a count");
        assert_eq!(more, 0);
    }

    #[test]
    fn a_newer_layout_than_the_app_knows_is_refused_and_not_changed() {
        let folder = Folder::new("newer");
        drop(Store::open_with(&folder.file(), TWO_STEPS).expect("layout 2"));
        let before = bytes(&folder.file());

        let problem = Store::open_with(&folder.file(), &TWO_STEPS[..1]).expect_err("too new");

        assert!(problem.contains("newer version of the app"), "{problem}");
        assert!(problem.contains("left as it is"), "{problem}");
        assert_eq!(bytes(&folder.file()), before);
    }

    #[test]
    fn a_file_that_is_not_a_database_is_refused_and_not_overwritten() {
        let folder = Folder::new("not-one");
        std::fs::create_dir_all(folder.file().parent().expect("a folder")).expect("the folder");
        let words = b"These are somebody's notes, not a database. ".repeat(40);
        std::fs::write(folder.file(), &words).expect("the file");

        let problem = Store::open(&folder.file()).expect_err("not a database");

        assert!(problem.contains("not a database"), "{problem}");
        assert!(problem.contains("left as it is"), "{problem}");
        assert_eq!(bytes(&folder.file()), words);
    }

    #[test]
    fn another_programs_database_is_refused_and_not_changed() {
        let folder = Folder::new("another");
        std::fs::create_dir_all(folder.file().parent().expect("a folder")).expect("the folder");
        {
            let other = Connection::open(folder.file()).expect("a database");
            other
                .execute_batch("CREATE TABLE theirs (word TEXT); INSERT INTO theirs VALUES ('x');")
                .expect("their table");
        }
        let before = bytes(&folder.file());

        let problem = Store::open(&folder.file()).expect_err("not the app's");

        assert!(problem.contains("another program's database"), "{problem}");
        assert_eq!(bytes(&folder.file()), before);
    }
}
