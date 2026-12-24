// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! Projects (feature F-PROJ-1): each is a name and a folder, kept in the
//! app's database.
//!
//! The folder is where the project's agents will work, so which folders
//! can be a project is a matter of safety:
//!
//! - It must exist. The app makes no folder and guesses none.
//! - It must be outside the app's own data folder, and must not hold it.
//!   That folder has the engine's files in it, the engine's sign-in among
//!   them (decision D38).
//! - No project's folder is another's, or inside another's. Projects do not
//!   share context, and a folder inside a folder would be shared.

use std::path::{Path, PathBuf};

use rusqlite::OptionalExtension;

use crate::store::Store;

/// A project, as the interface is told about it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Project {
    pub id: i64,
    pub name: String,
    /// The folder, in full.
    pub folder: String,
}

/// The longest name a project can have, in characters.
const LONGEST_NAME: usize = 80;

/// The name under which the open project is remembered.
const OPEN_PROJECT: &str = "open project";

fn failed(error: rusqlite::Error) -> String {
    format!("The app could not use its database: {error}.")
}

/// The folder as the system itself names it, so that two ways of writing
/// one folder are one folder. Fails if it is not a folder that exists.
fn true_folder(folder: &Path) -> Result<PathBuf, String> {
    let missing = || {
        format!(
            "\"{}\" is not a folder that exists. Choose a folder that is already there.",
            folder.display()
        )
    };
    let named = std::fs::canonicalize(folder).map_err(|_| missing())?;
    if !named.is_dir() {
        return Err(missing());
    }
    Ok(plain(named))
}

/// On Windows the system's own name for a folder starts with a prefix that
/// other programs, the engine among them, do not all accept. It is taken
/// off where the rest is an ordinary path on a lettered drive.
fn plain(folder: PathBuf) -> PathBuf {
    let Some(text) = folder.to_str() else {
        return folder;
    };
    match text.strip_prefix(r"\\?\") {
        Some(rest) if rest.as_bytes().get(1) == Some(&b':') => PathBuf::from(rest),
        _ => folder,
    }
}

/// Whether one folder is the other or lies inside it.
fn within(inner: &Path, outer: &Path) -> bool {
    inner.starts_with(outer)
}

impl Store {
    /// Adds a project and returns it. `keep_out` is the app's own data
    /// folder, which no project may touch.
    pub fn add_project(
        &self,
        name: &str,
        folder: &Path,
        keep_out: &Path,
    ) -> Result<Project, String> {
        let name = name.trim();
        if name.is_empty() {
            return Err("A project needs a name.".to_owned());
        }
        if name.chars().count() > LONGEST_NAME {
            return Err(format!(
                "A project's name can be {LONGEST_NAME} characters at most."
            ));
        }
        if name.chars().any(char::is_control) {
            return Err("A project's name must be one line of ordinary text.".to_owned());
        }

        let folder = true_folder(folder)?;
        // The app's data folder may not be there yet in a test; a folder
        // that does not exist holds nothing and is inside nothing.
        if let Ok(keep_out) = true_folder(keep_out) {
            if within(&folder, &keep_out) || within(&keep_out, &folder) {
                return Err("That folder holds the app's own files, or is among them. \
                     Choose a folder of your own."
                    .to_owned());
            }
        }
        let Some(text) = folder.to_str() else {
            return Err(
                "That folder's name has characters the app cannot keep. Choose another folder."
                    .to_owned(),
            );
        };

        for other in self.projects()? {
            let theirs = Path::new(&other.folder);
            if theirs == folder {
                return Err(format!(
                    "That folder already belongs to the project \"{}\".",
                    other.name
                ));
            }
            if within(&folder, theirs) || within(theirs, &folder) {
                return Err(format!(
                    "That folder and the folder of the project \"{}\" are one inside the other. \
                     Projects do not share a folder.",
                    other.name
                ));
            }
        }

        self.connection
            .execute(
                "INSERT INTO projects (name, folder) VALUES (?1, ?2)",
                (name, text),
            )
            .map_err(failed)?;
        Ok(Project {
            id: self.connection.last_insert_rowid(),
            name: name.to_owned(),
            folder: text.to_owned(),
        })
    }

    /// Every project, in the order they were added.
    pub fn projects(&self) -> Result<Vec<Project>, String> {
        let mut query = self
            .connection
            .prepare("SELECT id, name, folder FROM projects ORDER BY id")
            .map_err(failed)?;
        let rows = query
            .query_map([], |row| {
                Ok(Project {
                    id: row.get(0)?,
                    name: row.get(1)?,
                    folder: row.get(2)?,
                })
            })
            .map_err(failed)?;
        rows.collect::<Result<_, _>>().map_err(failed)
    }

    /// Remembers which project is open. It must be one that exists.
    pub fn open_project(&self, id: i64) -> Result<(), String> {
        let known: Option<i64> = self
            .connection
            .query_row("SELECT id FROM projects WHERE id = ?1", [id], |row| {
                row.get(0)
            })
            .optional()
            .map_err(failed)?;
        if known.is_none() {
            return Err("There is no such project.".to_owned());
        }
        self.connection
            .execute(
                "INSERT INTO remembered (name, value) VALUES (?1, ?2)
                 ON CONFLICT (name) DO UPDATE SET value = excluded.value",
                (OPEN_PROJECT, id.to_string()),
            )
            .map_err(failed)?;
        Ok(())
    }

    /// The project that is open, if one is.
    pub fn opened_project(&self) -> Result<Option<i64>, String> {
        let value: Option<String> = self
            .connection
            .query_row(
                "SELECT value FROM remembered WHERE name = ?1",
                [OPEN_PROJECT],
                |row| row.get(0),
            )
            .optional()
            .map_err(failed)?;
        let Some(id) = value.and_then(|value| value.parse::<i64>().ok()) else {
            return Ok(None);
        };
        Ok(self
            .projects()?
            .iter()
            .any(|project| project.id == id)
            .then_some(id))
    }
}

/// The folder the user chose last in the system's folder window, until a
/// project is made of it. The interface is shown it and cannot set it.
pub type ChosenFolder = std::sync::Mutex<Option<PathBuf>>;

/// The projects and which one is open, as the interface is told.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
pub struct ProjectList {
    pub projects: Vec<Project>,
    /// The open project's id, if one is open.
    pub open: Option<i64>,
}

/// Everything the sidebar needs.
pub fn list(store: &Store) -> Result<ProjectList, String> {
    Ok(ProjectList {
        projects: store.projects()?,
        open: store.opened_project()?,
    })
}

/// Makes a project of the folder the user chose, and opens it. The choice
/// is used up, so the next project needs a choice of its own. A refusal
/// leaves the choice in place, so the user can put the name right.
pub fn add_chosen(
    store: &Store,
    chosen: &ChosenFolder,
    name: &str,
    keep_out: &Path,
) -> Result<Project, String> {
    let mut chosen = chosen
        .lock()
        .map_err(|_| "The app lost track of the folder you chose.".to_owned())?;
    let Some(folder) = chosen.as_deref() else {
        return Err("Choose a folder for the project first.".to_owned());
    };
    let project = store.add_project(name, folder, keep_out)?;
    *chosen = None;
    store.open_project(project.id)?;
    Ok(project)
}

/// Why a request to open a session is not passed on to the engine, if it
/// is not. The engine opens a session in whatever folder it is given. The
/// only folders the user has chosen are the projects' folders, so a
/// session that names any other folder, or none, is refused (spec rule
/// "Safe by default").
pub fn session_problem(store: &Store, body: Option<&str>) -> Option<String> {
    let refusal =
        || Some("A session can be opened only in the folder of one of your projects.".to_owned());
    let Some(Ok(request)) = body.map(serde_json::from_str::<serde_json::Value>) else {
        return refusal();
    };
    let Some(folder) = request
        .get("location")
        .and_then(|location| location.get("directory"))
        .and_then(serde_json::Value::as_str)
    else {
        return refusal();
    };
    match store.projects() {
        Ok(projects) if projects.iter().any(|project| project.folder == folder) => None,
        Ok(_) => refusal(),
        Err(problem) => Some(problem),
    }
}

#[cfg(test)]
mod tests {
    use super::session_problem;
    use super::Project;
    use super::{add_chosen, list, ChosenFolder, ProjectList};
    use crate::store::Store;
    use std::path::{Path, PathBuf};

    /// A folder of its own for one test, removed when the test ends. It
    /// holds a data folder for the app and folders for projects.
    struct Place(PathBuf);

    impl Place {
        fn new(name: &str) -> Self {
            let place =
                std::env::temp_dir().join(format!("projects-test-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&place);
            std::fs::create_dir_all(place.join("app")).expect("a folder for the test");
            Self(place)
        }

        fn app(&self) -> PathBuf {
            self.0.join("app")
        }

        fn store(&self) -> Store {
            Store::open(&self.app().join("app.sqlite")).expect("the database")
        }

        /// Makes a folder under the place and returns it.
        fn folder(&self, name: &str) -> PathBuf {
            let folder = self.0.join(name);
            std::fs::create_dir_all(&folder).expect("a folder");
            folder
        }

        fn add(&self, store: &Store, name: &str, folder: &Path) -> Result<Project, String> {
            store.add_project(name, folder, &self.app())
        }
    }

    impl Drop for Place {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn a_project_is_still_listed_after_the_database_is_closed_and_opened_again() {
        let place = Place::new("listed");
        let folder = place.folder("one");
        let added = {
            let store = place.store();
            place
                .add(&store, "  First project  ", &folder)
                .expect("a project")
        };
        assert_eq!(added.name, "First project");

        let store = place.store();
        let listed = store.projects().expect("the list");

        assert_eq!(listed, std::slice::from_ref(&added));
        // The folder is kept as the system names it, and is the same folder.
        assert_eq!(
            std::fs::canonicalize(&listed[0].folder).expect("it exists"),
            std::fs::canonicalize(&folder).expect("it exists")
        );
        assert!(
            !listed[0].folder.starts_with(r"\\?\"),
            "{}",
            listed[0].folder
        );
    }

    #[test]
    fn projects_are_listed_in_the_order_they_were_added() {
        let place = Place::new("order");
        let store = place.store();
        for name in ["b", "a", "c"] {
            place
                .add(&store, name, &place.folder(name))
                .expect("a project");
        }

        let names: Vec<String> = store
            .projects()
            .expect("the list")
            .into_iter()
            .map(|project| project.name)
            .collect();
        assert_eq!(names, ["b", "a", "c"]);
    }

    #[test]
    fn a_project_needs_a_name() {
        let place = Place::new("name");
        let store = place.store();
        let folder = place.folder("one");

        for name in ["", "   ", "\n"] {
            let problem = place.add(&store, name, &folder).expect_err("no name");
            assert!(problem.contains("needs a name"), "{problem}");
        }
        let long = "x".repeat(81);
        assert!(place.add(&store, &long, &folder).is_err());
        assert!(place.add(&store, "two\nlines", &folder).is_err());
        assert_eq!(store.projects().expect("the list"), []);
    }

    #[test]
    fn a_project_needs_a_folder_that_exists() {
        let place = Place::new("exists");
        let store = place.store();

        let missing = place.0.join("not-there");
        let problem = place.add(&store, "One", &missing).expect_err("no folder");
        assert!(problem.contains("not a folder that exists"), "{problem}");
        // The app made no folder for it.
        assert!(!missing.exists());

        let file = place.0.join("a-file");
        std::fs::write(&file, "words").expect("a file");
        let problem = place.add(&store, "One", &file).expect_err("a file");
        assert!(problem.contains("not a folder that exists"), "{problem}");
        assert_eq!(store.projects().expect("the list"), []);
    }

    #[test]
    fn two_projects_cannot_share_a_folder_however_it_is_written() {
        let place = Place::new("shared");
        let store = place.store();
        let folder = place.folder("one");
        place.add(&store, "First", &folder).expect("a project");

        let problem = place.add(&store, "Second", &folder).expect_err("taken");
        assert!(problem.contains("already belongs"), "{problem}");
        assert!(problem.contains("First"), "{problem}");

        let roundabout = folder.join("..").join("one");
        let problem = place.add(&store, "Second", &roundabout).expect_err("taken");
        assert!(problem.contains("already belongs"), "{problem}");
        assert_eq!(store.projects().expect("the list").len(), 1);
    }

    #[test]
    fn one_projects_folder_cannot_be_inside_anothers() {
        let place = Place::new("inside");
        let store = place.store();
        let outer = place.folder("outer");
        let inner = place.folder("outer/inner");
        let beside = place.folder("outer-too");

        place.add(&store, "Inner", &inner).expect("a project");
        let problem = place
            .add(&store, "Outer", &outer)
            .expect_err("it holds another");
        assert!(problem.contains("one inside the other"), "{problem}");

        // A folder whose name only starts the same way is another folder.
        place.add(&store, "Beside", &beside).expect("a project");

        let deeper = place.folder("outer/inner/deeper");
        let problem = place
            .add(&store, "Deeper", &deeper)
            .expect_err("inside another");
        assert!(problem.contains("one inside the other"), "{problem}");
    }

    #[test]
    fn the_apps_own_data_folder_cannot_be_a_project_or_be_inside_one() {
        let place = Place::new("own");
        let store = place.store();
        std::fs::create_dir_all(place.app().join("engine").join("data")).expect("a folder");

        for folder in [
            place.app(),
            place.app().join("engine"),
            place.app().join("engine").join("data"),
            place.0.clone(),
        ] {
            let problem = place
                .add(&store, "Mine", &folder)
                .expect_err("the app's own");
            assert!(problem.contains("the app's own files"), "{problem}");
        }
        assert_eq!(store.projects().expect("the list"), []);
    }

    #[test]
    fn the_open_project_is_remembered_across_a_restart() {
        let place = Place::new("open");
        let (first, second) = {
            let store = place.store();
            assert_eq!(store.opened_project(), Ok(None));
            let first = place
                .add(&store, "First", &place.folder("one"))
                .expect("one");
            let second = place
                .add(&store, "Second", &place.folder("two"))
                .expect("two");
            store.open_project(first.id).expect("opened");
            store.open_project(second.id).expect("opened");
            (first, second)
        };

        let store = place.store();
        assert_eq!(store.opened_project(), Ok(Some(second.id)));
        store.open_project(first.id).expect("opened");
        assert_eq!(store.opened_project(), Ok(Some(first.id)));
    }

    #[test]
    fn a_project_that_does_not_exist_cannot_be_opened() {
        let place = Place::new("none");
        let store = place.store();

        let problem = store.open_project(41).expect_err("no such project");
        assert!(problem.contains("no such project"), "{problem}");
        assert_eq!(store.opened_project(), Ok(None));
    }

    #[test]
    fn a_project_is_made_only_of_a_folder_that_was_chosen() {
        let place = Place::new("chosen");
        let store = place.store();
        let chosen = ChosenFolder::default();

        let problem = add_chosen(&store, &chosen, "One", &place.app()).expect_err("no choice");
        assert!(problem.contains("Choose a folder"), "{problem}");

        *chosen.lock().expect("the choice") = Some(place.folder("one"));
        // A refusal keeps the choice, so the name can be put right.
        assert!(add_chosen(&store, &chosen, " ", &place.app()).is_err());
        let project = add_chosen(&store, &chosen, "One", &place.app()).expect("a project");

        // The new project is the open one, and the choice is used up.
        assert_eq!(
            list(&store),
            Ok(ProjectList {
                projects: vec![project.clone()],
                open: Some(project.id),
            })
        );
        let problem = add_chosen(&store, &chosen, "Two", &place.app()).expect_err("used up");
        assert!(problem.contains("Choose a folder"), "{problem}");
    }

    #[test]
    fn the_list_sent_to_the_interface_has_these_fields_and_no_others() {
        let place = Place::new("fields");
        let store = place.store();
        let project = place.add(&store, "One", &place.folder("one")).expect("one");

        let json = serde_json::to_value(list(&store).expect("the list")).expect("JSON");
        assert_eq!(
            json,
            serde_json::json!({
                "projects": [{ "id": project.id, "name": "One", "folder": project.folder }],
                "open": null,
            })
        );
    }

    #[test]
    fn a_session_can_be_opened_only_in_a_projects_folder() {
        let place = Place::new("session");
        let store = place.store();
        let project = place.add(&store, "One", &place.folder("one")).expect("one");
        let other = place.folder("two");
        let body = |folder: &str| {
            serde_json::json!({ "agent": "first", "location": { "directory": folder } }).to_string()
        };

        assert_eq!(session_problem(&store, Some(&body(&project.folder))), None);

        let inside = Path::new(&project.folder).join("deeper");
        for refused in [
            None,
            Some("not JSON".to_owned()),
            Some(r#"{"agent":"first"}"#.to_owned()),
            Some(r#"{"agent":"first","location":null}"#.to_owned()),
            Some(r#"{"agent":"first","location":{"directory":7}}"#.to_owned()),
            Some(body(other.to_str().expect("text"))),
            Some(body(inside.to_str().expect("text"))),
            Some(body(place.app().to_str().expect("text"))),
            Some(body("")),
        ] {
            let problem = session_problem(&store, refused.as_deref());
            assert!(
                problem
                    .as_deref()
                    .is_some_and(|text| text.contains("one of your projects")),
                "{refused:?} gave {problem:?}"
            );
        }
    }
}
