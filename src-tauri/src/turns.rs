// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! Conversations, saved as they happen (features F-PROJ-1 and F-PROJ-2).
//!
//! A conversation is a project's turns: each is one message from the user
//! and what came back. A turn is written to the database when the message
//! is sent, before the engine is asked, and again as the reply arrives and
//! when it ends. So what is on the screen is in the database, whatever
//! happens to the app next.
//!
//! Every turn belongs to one project, and everything here is asked for by
//! project. One project's turns, session and usage are never part of
//! another's.

use rusqlite::OptionalExtension;

use crate::store::Store;

/// The tokens a reply used, as the engine reported them.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Tokens {
    pub input: i64,
    pub output: i64,
    pub reasoning: i64,
    pub cache_read: i64,
    pub cache_write: i64,
}

/// One message and what came back, as the interface shows it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Turn {
    pub id: i64,
    pub agent: String,
    pub model: String,
    pub question: String,
    /// The reply so far. When `error` is set it is not a complete reply.
    pub reply: String,
    /// Things worth knowing that are not part of the reply.
    pub notes: Vec<String>,
    /// The tokens the reply used, once it has finished.
    pub tokens: Option<Tokens>,
    /// Why the reply failed, in plain words.
    pub error: Option<String>,
    pub done: bool,
}

/// What the interface sends as a reply arrives and when it ends.
#[derive(Debug, Clone, PartialEq, Eq, serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Progress {
    pub reply: String,
    pub notes: Vec<String>,
    pub tokens: Option<Tokens>,
    pub error: Option<String>,
    pub done: bool,
}

/// The engine's session a project's conversation runs in.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Session {
    /// The engine's name for the session.
    pub id: String,
    /// The agent that answers in it now.
    pub agent: String,
}

/// A project's conversation, as the interface is told about it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Conversation {
    pub turns: Vec<Turn>,
    pub session: Option<Session>,
    /// Every token the project's finished replies used, added up.
    pub usage: Tokens,
}

/// The most text one part of a turn can hold, in bytes. A reply is far
/// shorter; this stops a fault from filling the disk.
const MOST_TEXT: usize = 4 * 1024 * 1024;

/// What a turn says when the app ended before its reply did.
const INTERRUPTED: &str =
    "This reply was interrupted: the app closed before it finished. What is shown is not the whole reply.";

/// A running copy of the app, as other copies can see it. Every copy
/// holds a shared lock on a file in the data folder for as long as this
/// is kept. The system lets go of the lock when the app ends, however it
/// ends, so a lock that is held always means a copy that is running.
#[derive(Debug)]
pub struct Running {
    /// The file whose lock is held. None when it could not be made.
    _lock: Option<std::fs::File>,
    /// Whether no other copy of the app was running when this one started.
    pub alone: bool,
}

/// Finishes opening the database as the app starts. Replies cut short
/// when the app last ended are marked as interrupted, but only when no
/// other copy of the app is running: a reply saved as arriving may be one
/// that another copy is receiving right now.
///
/// A copy is alone when it can take the lock for itself, which the system
/// allows only while no copy holds it at all. It then marks, and after
/// that holds the lock as every copy does: shared. So each running copy
/// counts, whether or not it was alone at its start. A copy that is not
/// alone, or cannot tell, marks nothing.
///
/// `file` is the database's file. The lock is a file of its own beside
/// it, which is made and never read. The second value is to be kept until
/// the app ends.
pub fn mark_if_alone(
    store: Result<Store, String>,
    file: &std::path::Path,
) -> (Result<Store, String>, Running) {
    let lock = std::fs::File::create(file.with_extension("lock")).ok();
    let alone = lock.as_ref().is_some_and(|lock| lock.try_lock().is_ok());
    let store = match store {
        Ok(store) if alone => store.end_interrupted_turns().map(|_| store),
        store => store,
    };
    // From here on this copy is one of those that run. In the moment
    // between the two locks another copy could start and find itself
    // alone; it would find nothing of this copy's to mark, because no
    // reply can be arriving before the window is shown.
    //
    // The shared lock is waited for, not just tried: another copy that
    // starts at the same moment holds the lock for itself while it marks,
    // which takes a moment, and this copy must count once that is done.
    let lock = lock.filter(|lock| {
        if alone {
            let _ = lock.unlock();
        }
        lock.lock_shared().is_ok()
    });
    (store, Running { _lock: lock, alone })
}

fn failed(error: rusqlite::Error) -> String {
    format!("The app could not use its database: {error}.")
}

fn too_long(what: &str) -> String {
    format!("{what} is too long to save.")
}

/// A name the engine or the app gave to something: short, on one line.
fn is_a_name(text: &str) -> bool {
    !text.is_empty() && text.len() <= 200 && !text.chars().any(char::is_control)
}

fn counts_are_sound(tokens: &Tokens) -> bool {
    [
        tokens.input,
        tokens.output,
        tokens.reasoning,
        tokens.cache_read,
        tokens.cache_write,
    ]
    .iter()
    .all(|count| *count >= 0)
}

impl Store {
    fn has_project(&self, project: i64) -> Result<(), String> {
        let known: Option<i64> = self
            .connection
            .query_row("SELECT id FROM projects WHERE id = ?1", [project], |row| {
                row.get(0)
            })
            .optional()
            .map_err(failed)?;
        known
            .map(|_| ())
            .ok_or_else(|| "There is no such project.".to_owned())
    }

    /// Saves a message as it is sent, before anything has come back.
    /// Returns the new turn's id.
    pub fn begin_turn(
        &self,
        project: i64,
        agent: &str,
        model: &str,
        question: &str,
    ) -> Result<i64, String> {
        self.has_project(project)?;
        if !is_a_name(agent) || !is_a_name(model) {
            return Err("A message needs the agent and the model it is sent to.".to_owned());
        }
        if question.trim().is_empty() {
            return Err("There is no message to save.".to_owned());
        }
        if question.len() > MOST_TEXT {
            return Err(too_long("The message"));
        }
        self.connection
            .execute(
                "INSERT INTO turns (project, agent, model, question) VALUES (?1, ?2, ?3, ?4)",
                (project, agent, model, question),
            )
            .map_err(failed)?;
        Ok(self.connection.last_insert_rowid())
    }

    /// Saves what has come back so far, or how the turn ended. A turn that
    /// has ended is history and is not changed again.
    pub fn save_turn(&self, turn: i64, progress: &Progress) -> Result<(), String> {
        if progress.reply.len() > MOST_TEXT {
            return Err(too_long("The reply"));
        }
        if progress
            .error
            .as_ref()
            .is_some_and(|error| error.len() > MOST_TEXT)
        {
            return Err(too_long("The error"));
        }
        if progress.error.is_some() && !progress.done {
            return Err("A reply that failed has ended.".to_owned());
        }
        if progress
            .tokens
            .as_ref()
            .is_some_and(|tokens| !counts_are_sound(tokens))
        {
            return Err("A count of tokens cannot be below zero.".to_owned());
        }
        let notes = serde_json::to_string(&progress.notes)
            .map_err(|error| format!("The app could not save a note: {error}."))?;
        if notes.len() > MOST_TEXT {
            return Err(too_long("The notes"));
        }

        let state = match (progress.done, &progress.error) {
            (false, _) => "arriving",
            (true, None) => "done",
            (true, Some(_)) => "failed",
        };
        let tokens = progress.tokens;
        let changed = self
            .connection
            .execute(
                "UPDATE turns SET reply = ?2, notes = ?3, state = ?4, error = ?5,
                    tokens_input = ?6, tokens_output = ?7, tokens_reasoning = ?8,
                    tokens_cache_read = ?9, tokens_cache_write = ?10
                 WHERE id = ?1 AND state = 'arriving'",
                (
                    turn,
                    &progress.reply,
                    notes,
                    state,
                    &progress.error,
                    tokens.map(|tokens| tokens.input),
                    tokens.map(|tokens| tokens.output),
                    tokens.map(|tokens| tokens.reasoning),
                    tokens.map(|tokens| tokens.cache_read),
                    tokens.map(|tokens| tokens.cache_write),
                ),
            )
            .map_err(failed)?;
        if changed == 0 {
            return Err(
                "That message is not one whose reply is still arriving, so it was not changed."
                    .to_owned(),
            );
        }
        Ok(())
    }

    /// Ends every turn whose reply was still arriving. Called once when
    /// the app starts, when no reply can be arriving: such a turn is left
    /// from a start of the app that ended in the middle of the reply. What
    /// had arrived is kept and marked as not a complete reply. Returns how
    /// many turns were marked.
    pub fn end_interrupted_turns(&self) -> Result<usize, String> {
        self.connection
            .execute(
                "UPDATE turns SET state = 'failed', error = ?1 WHERE state = 'arriving'",
                [INTERRUPTED],
            )
            .map_err(failed)
    }

    /// Remembers which session of the engine a project's conversation
    /// runs in, and which agent answers in it now.
    pub fn remember_session(&self, project: i64, session: &str, agent: &str) -> Result<(), String> {
        self.has_project(project)?;
        if !is_a_name(session) || !is_a_name(agent) {
            return Err("A session needs its name and its agent.".to_owned());
        }
        self.connection
            .execute(
                "INSERT INTO sessions (project, session, agent) VALUES (?1, ?2, ?3)
                 ON CONFLICT (project) DO UPDATE
                 SET session = excluded.session, agent = excluded.agent",
                (project, session, agent),
            )
            .map_err(failed)?;
        Ok(())
    }

    /// A project's whole conversation, oldest turn first.
    pub fn conversation(&self, project: i64) -> Result<Conversation, String> {
        self.has_project(project)?;
        let mut query = self
            .connection
            .prepare(
                "SELECT id, agent, model, question, reply, notes, state, error,
                    tokens_input, tokens_output, tokens_reasoning,
                    tokens_cache_read, tokens_cache_write
                 FROM turns WHERE project = ?1 ORDER BY id",
            )
            .map_err(failed)?;
        let rows = query
            .query_map([project], |row| {
                let notes: String = row.get(5)?;
                let state: String = row.get(6)?;
                let input: Option<i64> = row.get(8)?;
                let tokens = match input {
                    None => None,
                    Some(input) => Some(Tokens {
                        input,
                        output: row.get::<_, Option<i64>>(9)?.unwrap_or_default(),
                        reasoning: row.get::<_, Option<i64>>(10)?.unwrap_or_default(),
                        cache_read: row.get::<_, Option<i64>>(11)?.unwrap_or_default(),
                        cache_write: row.get::<_, Option<i64>>(12)?.unwrap_or_default(),
                    }),
                };
                Ok(Turn {
                    id: row.get(0)?,
                    agent: row.get(1)?,
                    model: row.get(2)?,
                    question: row.get(3)?,
                    reply: row.get(4)?,
                    notes: serde_json::from_str(&notes).unwrap_or_default(),
                    tokens,
                    error: row.get(7)?,
                    done: state != "arriving",
                })
            })
            .map_err(failed)?;
        let turns: Vec<Turn> = rows.collect::<Result<_, _>>().map_err(failed)?;

        let session = self
            .connection
            .query_row(
                "SELECT session, agent FROM sessions WHERE project = ?1",
                [project],
                |row| {
                    Ok(Session {
                        id: row.get(0)?,
                        agent: row.get(1)?,
                    })
                },
            )
            .optional()
            .map_err(failed)?;

        let usage = self
            .connection
            .query_row(
                "SELECT coalesce(sum(tokens_input), 0), coalesce(sum(tokens_output), 0),
                    coalesce(sum(tokens_reasoning), 0), coalesce(sum(tokens_cache_read), 0),
                    coalesce(sum(tokens_cache_write), 0)
                 FROM turns WHERE project = ?1",
                [project],
                |row| {
                    Ok(Tokens {
                        input: row.get(0)?,
                        output: row.get(1)?,
                        reasoning: row.get(2)?,
                        cache_read: row.get(3)?,
                        cache_write: row.get(4)?,
                    })
                },
            )
            .map_err(failed)?;

        Ok(Conversation {
            turns,
            session,
            usage,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::{Progress, Session, Tokens};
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
                std::env::temp_dir().join(format!("turns-test-{}-{name}", std::process::id()));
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

    fn arriving(reply: &str) -> Progress {
        Progress {
            reply: reply.to_owned(),
            notes: Vec::new(),
            tokens: None,
            error: None,
            done: false,
        }
    }

    fn finished(reply: &str, input: i64, output: i64) -> Progress {
        Progress {
            reply: reply.to_owned(),
            notes: Vec::new(),
            tokens: Some(Tokens {
                input,
                output,
                ..Tokens::default()
            }),
            error: None,
            done: true,
        }
    }

    #[test]
    fn a_message_is_in_the_database_before_its_reply_has_finished() {
        let place = Place::new("before");
        let turn = place
            .store()
            .begin_turn(place.a, "first", "maker/model", "Hello?")
            .expect("a turn");

        // Another opening of the database sees it, with nothing back yet.
        let seen = place
            .store()
            .conversation(place.a)
            .expect("the conversation");
        assert_eq!(seen.turns.len(), 1);
        let saved = &seen.turns[0];
        assert_eq!(
            (saved.id, saved.question.as_str(), saved.agent.as_str()),
            (turn, "Hello?", "first")
        );
        assert_eq!(saved.model, "maker/model");
        assert_eq!((saved.reply.as_str(), saved.done), ("", false));
        assert_eq!((&saved.tokens, &saved.error), (&None, &None));
    }

    #[test]
    fn a_reply_is_saved_as_it_arrives_and_when_it_ends() {
        let place = Place::new("arrives");
        let store = place.store();
        let turn = store
            .begin_turn(place.a, "first", "maker/model", "Hello?")
            .expect("a turn");

        store.save_turn(turn, &arriving("Hel")).expect("saved");
        let seen = store.conversation(place.a).expect("the conversation");
        assert_eq!(
            (seen.turns[0].reply.as_str(), seen.turns[0].done),
            ("Hel", false)
        );

        let mut end = finished("Hello to you.", 100, 20);
        end.notes = vec!["The model failed once.".to_owned()];
        end.tokens = Some(Tokens {
            input: 100,
            output: 20,
            reasoning: 3,
            cache_read: 7,
            cache_write: 5,
        });
        store.save_turn(turn, &end).expect("saved");

        let seen = place
            .store()
            .conversation(place.a)
            .expect("the conversation");
        let saved = &seen.turns[0];
        assert_eq!((saved.reply.as_str(), saved.done), ("Hello to you.", true));
        assert_eq!(saved.notes, ["The model failed once."]);
        assert_eq!(saved.tokens, end.tokens);
        assert_eq!(saved.error, None);
    }

    #[test]
    fn a_reply_that_failed_is_saved_as_failed_with_what_had_arrived() {
        let place = Place::new("failed");
        let store = place.store();
        let turn = store
            .begin_turn(place.a, "first", "maker/model", "Hello?")
            .expect("a turn");
        store.save_turn(turn, &arriving("Hel")).expect("saved");

        let mut end = arriving("Hel");
        end.error = Some("The connection was lost.".to_owned());
        end.done = true;
        store.save_turn(turn, &end).expect("saved");

        let seen = store.conversation(place.a).expect("the conversation");
        let saved = &seen.turns[0];
        assert!(saved.done);
        assert_eq!(saved.error.as_deref(), Some("The connection was lost."));
        // What had arrived is kept, and the error marks it as not a reply.
        assert_eq!(saved.reply, "Hel");
        assert_eq!(saved.tokens, None);
    }

    #[test]
    fn a_message_sent_in_one_project_is_not_in_anothers_history_or_usage() {
        let place = Place::new("apart");
        let store = place.store();
        let turn = store
            .begin_turn(place.a, "first", "maker/model", "Only for A.")
            .expect("a turn");
        store
            .save_turn(turn, &finished("Yes.", 100, 20))
            .expect("saved");
        store
            .remember_session(place.a, "ses_a", "first")
            .expect("remembered");

        let a = store.conversation(place.a).expect("A");
        let b = store.conversation(place.b).expect("B");

        assert_eq!(a.turns.len(), 1);
        assert_eq!((a.usage.input, a.usage.output), (100, 20));
        assert_eq!(
            a.session.map(|session| session.id).as_deref(),
            Some("ses_a")
        );

        assert_eq!(b.turns, []);
        assert_eq!(b.usage, Tokens::default());
        assert_eq!(b.session, None);
    }

    #[test]
    fn a_projects_usage_is_the_sum_of_its_finished_replies() {
        let place = Place::new("usage");
        let store = place.store();
        for (project, input, output) in [(place.a, 100, 20), (place.a, 200, 40), (place.b, 5, 1)] {
            let turn = store
                .begin_turn(project, "first", "maker/model", "Hello?")
                .expect("a turn");
            store
                .save_turn(turn, &finished("Yes.", input, output))
                .expect("saved");
        }
        // One still arriving, and one that failed with no usage.
        store
            .begin_turn(place.a, "first", "maker/model", "Still going?")
            .expect("a turn");

        let a = store.conversation(place.a).expect("A").usage;
        let b = store.conversation(place.b).expect("B").usage;

        assert_eq!((a.input, a.output), (300, 60));
        assert_eq!((b.input, b.output), (5, 1));
    }

    #[test]
    fn a_turn_that_has_ended_is_not_changed_again() {
        let place = Place::new("ended");
        let store = place.store();
        let turn = store
            .begin_turn(place.a, "first", "maker/model", "Hello?")
            .expect("a turn");
        store
            .save_turn(turn, &finished("Yes.", 100, 20))
            .expect("saved");

        let problem = store
            .save_turn(turn, &finished("Something else.", 1, 1))
            .expect_err("it has ended");
        assert!(problem.contains("was not changed"), "{problem}");
        assert!(store.save_turn(turn + 40, &arriving("x")).is_err());

        let seen = store.conversation(place.a).expect("the conversation");
        assert_eq!(seen.turns[0].reply, "Yes.");
    }

    #[test]
    fn a_turn_needs_a_project_that_exists_and_something_to_say() {
        let place = Place::new("needs");
        let store = place.store();

        assert!(store
            .begin_turn(999, "first", "maker/model", "Hello?")
            .is_err());
        assert!(store
            .begin_turn(place.a, "first", "maker/model", "  ")
            .is_err());
        assert!(store
            .begin_turn(place.a, "", "maker/model", "Hello?")
            .is_err());
        assert!(store
            .begin_turn(place.a, "first", "two\nlines", "Hello?")
            .is_err());
        assert!(store.conversation(999).is_err());
        assert!(store.remember_session(999, "ses_1", "first").is_err());
        assert!(store.remember_session(place.a, "", "first").is_err());
        assert_eq!(store.conversation(place.a).expect("A").turns, []);
    }

    #[test]
    fn what_cannot_be_true_is_refused() {
        let place = Place::new("untrue");
        let store = place.store();
        let turn = store
            .begin_turn(place.a, "first", "maker/model", "Hello?")
            .expect("a turn");

        let mut below_zero = finished("Yes.", -1, 20);
        assert!(store.save_turn(turn, &below_zero).is_err());
        below_zero.tokens = None;
        below_zero.done = false;
        below_zero.error = Some("failed, yet still arriving".to_owned());
        assert!(store.save_turn(turn, &below_zero).is_err());

        let seen = store.conversation(place.a).expect("the conversation");
        assert_eq!(
            (seen.turns[0].reply.as_str(), seen.turns[0].done),
            ("", false)
        );
    }

    #[test]
    fn the_session_a_project_runs_in_is_remembered_and_can_change() {
        let place = Place::new("session");
        {
            let store = place.store();
            store
                .remember_session(place.a, "ses_1", "first")
                .expect("remembered");
            store
                .remember_session(place.a, "ses_1", "second")
                .expect("remembered");
        }

        let store = place.store();
        assert_eq!(
            store.conversation(place.a).expect("A").session,
            Some(Session {
                id: "ses_1".to_owned(),
                agent: "second".to_owned()
            })
        );
        store
            .remember_session(place.a, "ses_2", "first")
            .expect("remembered");
        assert_eq!(
            store
                .conversation(place.a)
                .expect("A")
                .session
                .map(|session| session.id),
            Some("ses_2".to_owned())
        );
    }

    /// Set for the copy of the tests that plays the app ending without
    /// warning: the database file it writes to, and the project.
    const ENDS_IN: &str = "TURNS_TEST_ENDS_WITHOUT_WARNING_IN";

    /// Not a test of its own. Run by the test below in another process,
    /// it saves half a reply and ends at once, as a crash would: nothing
    /// is closed and nothing is tidied.
    #[test]
    fn plays_the_app_ending_without_warning() {
        let Ok(told) = std::env::var(ENDS_IN) else {
            return;
        };
        let (file, project) = told.rsplit_once('|').expect("a file and a project");
        let store = Store::open(std::path::Path::new(file)).expect("the database");
        let project = project.parse().expect("a project");
        store
            .remember_session(project, "ses_kept", "second")
            .expect("remembered");
        let turn = store
            .begin_turn(project, "second", "maker/model", "What was I asking?")
            .expect("a turn");
        store
            .save_turn(turn, &arriving("Half a rep"))
            .expect("saved");
        std::process::abort();
    }

    #[test]
    fn after_the_app_ended_without_warning_the_half_reply_is_marked_as_interrupted() {
        let place = Place::new("crash");
        let store = place.store();
        let whole = store
            .begin_turn(place.a, "first", "maker/model", "An earlier question.")
            .expect("a turn");
        store
            .save_turn(whole, &finished("Its whole reply.", 100, 20))
            .expect("saved");
        drop(store);

        // Another process saves half a reply and ends without warning.
        let file = place.folder.join("app").join("app.sqlite");
        let ended = std::process::Command::new(std::env::current_exe().expect("this program"))
            .args([
                "--exact",
                "turns::tests::plays_the_app_ending_without_warning",
            ])
            .env(ENDS_IN, format!("{}|{}", file.display(), place.a))
            .output()
            .expect("the other process ran");
        assert!(!ended.status.success(), "it was to end without warning");

        // The next start of the app.
        let store = place.store();
        assert_eq!(store.end_interrupted_turns().expect("marked"), 1);

        let seen = store.conversation(place.a).expect("the conversation");
        assert_eq!(seen.turns.len(), 2);
        // What had finished is as it was.
        assert_eq!(seen.turns[0].reply, "Its whole reply.");
        assert_eq!((seen.turns[0].done, &seen.turns[0].error), (true, &None));
        // The half reply is kept, and marked as not a complete reply.
        let half = &seen.turns[1];
        assert_eq!(half.question, "What was I asking?");
        assert_eq!(half.reply, "Half a rep");
        assert!(half.done);
        let error = half.error.as_deref().expect("it is marked");
        assert!(error.contains("interrupted"), "{error}");
        assert_eq!(half.tokens, None);
        // The agent setup is intact: the session and who answered in it.
        assert_eq!(
            seen.session,
            Some(Session {
                id: "ses_kept".to_owned(),
                agent: "second".to_owned()
            })
        );
        // The project that was not in use is untouched.
        assert_eq!(store.conversation(place.b).expect("B").turns, []);

        // A second start finds nothing more to mark.
        assert_eq!(place.store().end_interrupted_turns().expect("marked"), 0);
    }

    /// A copy of the app starting on the place's database.
    fn start(file: &std::path::Path) -> (Store, super::Running) {
        let (store, running) = super::mark_if_alone(Store::open(file), file);
        (store.expect("the database"), running)
    }

    #[test]
    fn a_second_copy_of_the_app_does_not_mark_the_firsts_reply_as_interrupted() {
        let place = Place::new("second-copy");
        let file = place.folder.join("app").join("app.sqlite");

        // The first copy of the app starts, and a reply begins to arrive.
        let (first, first_runs) = start(&file);
        assert!(first_runs.alone, "the first copy is alone");
        let turn = first
            .begin_turn(place.a, "first", "maker/model", "Hello?")
            .expect("a turn");
        first.save_turn(turn, &arriving("Hel")).expect("saved");

        // A second copy starts while the reply is arriving. It is not
        // alone, so it leaves the reply as it is.
        let (second, second_runs) = start(&file);
        assert!(!second_runs.alone, "the second copy is not alone");
        let seen = second.conversation(place.a).expect("the conversation");
        assert_eq!((seen.turns[0].done, &seen.turns[0].error), (false, &None));

        // The first copy can still save the rest of its reply.
        first
            .save_turn(turn, &finished("Hello to you.", 100, 20))
            .expect("the rest is saved");
        let seen = second.conversation(place.a).expect("the conversation");
        assert_eq!(seen.turns[0].reply, "Hello to you.");
        assert_eq!(seen.turns[0].error, None);

        // When both have ended, the next start is alone again and marks
        // what was cut short.
        let cut_short = first
            .begin_turn(place.a, "first", "maker/model", "And then?")
            .expect("a turn");
        drop((first, first_runs, second, second_runs));
        let (third, third_runs) = start(&file);
        assert!(third_runs.alone, "the third copy is alone");
        let seen = third.conversation(place.a).expect("the conversation");
        let last = seen.turns.last().expect("a turn");
        assert_eq!(last.id, cut_short);
        assert!(last
            .error
            .as_deref()
            .is_some_and(|error| error.contains("interrupted")));
    }

    #[test]
    fn a_copy_that_was_not_alone_still_counts_after_the_first_copy_has_ended() {
        let place = Place::new("third-copy");
        let file = place.folder.join("app").join("app.sqlite");

        // Two copies run, and the second is receiving a reply.
        let (first, first_runs) = start(&file);
        let (second, second_runs) = start(&file);
        assert!(first_runs.alone && !second_runs.alone);
        let turn = second
            .begin_turn(place.a, "first", "maker/model", "Hello?")
            .expect("a turn");
        second.save_turn(turn, &arriving("Hel")).expect("saved");

        // The first copy ends. A third starts: the second still runs, so
        // the third is not alone and marks nothing.
        drop((first, first_runs));
        let (third, third_runs) = start(&file);
        assert!(!third_runs.alone, "the second copy still runs");
        let seen = third.conversation(place.a).expect("the conversation");
        assert_eq!((seen.turns[0].done, &seen.turns[0].error), (false, &None));
        second
            .save_turn(turn, &finished("Hello to you.", 100, 20))
            .expect("the second copy saves the rest of its reply");

        // A copy that was alone at its start does not stay the only one
        // that counts: with it still running, the next is not alone.
        drop((second, second_runs, third, third_runs));
        let (fourth, fourth_runs) = start(&file);
        assert!(fourth_runs.alone);
        let (_fifth, fifth_runs) = start(&file);
        assert!(!fifth_runs.alone);
        drop(fourth);
    }

    #[test]
    fn a_copy_starting_while_another_marks_waits_and_then_counts() {
        let place = Place::new("same-moment");
        let file = place.folder.join("app").join("app.sqlite");
        drop(place.store());

        // Another copy is in the middle of its start: it holds the lock
        // for itself while it marks.
        let marking = std::fs::File::create(file.with_extension("lock")).expect("the lock file");
        marking.lock().expect("the lock, for itself");

        // This copy starts at that moment. It waits for the other.
        let starting = {
            let file = file.clone();
            std::thread::spawn(move || start(&file))
        };
        std::thread::sleep(std::time::Duration::from_millis(300));
        assert!(!starting.is_finished(), "it waits while the other marks");

        marking.unlock().expect("let go");
        drop(marking);
        let (_store, runs) = starting.join().expect("it started");
        assert!(!runs.alone);

        // It counts as running: the next copy is not alone.
        let (_next, next_runs) = start(&file);
        assert!(!next_runs.alone, "the copy that waited is running");
    }

    #[test]
    fn what_the_interface_sends_must_have_exactly_the_known_fields() {
        let good = r#"{"reply":"Hi","notes":[],"tokens":{"input":1,"output":2,"reasoning":0,"cacheRead":0,"cacheWrite":0},"error":null,"done":true}"#;
        let read: Progress = serde_json::from_str(good).expect("it is read");
        assert_eq!(read.tokens.map(|tokens| tokens.output), Some(2));

        for bad in [
            r#"{"reply":"Hi","notes":[],"tokens":null,"error":null}"#,
            r#"{"reply":"Hi","notes":[],"tokens":null,"error":null,"done":true,"project":2}"#,
            r#"{"reply":"Hi","notes":[],"tokens":{"input":1},"error":null,"done":true}"#,
            r#"{"reply":7,"notes":[],"tokens":null,"error":null,"done":true}"#,
        ] {
            assert!(serde_json::from_str::<Progress>(bad).is_err(), "{bad}");
        }
    }
}
