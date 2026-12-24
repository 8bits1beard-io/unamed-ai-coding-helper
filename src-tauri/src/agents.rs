// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! A project's agents (features F-AGT-2 and F-AGT-3).
//!
//! An agent belongs to one project. It has a name the user reads, a role
//! in a few words, and instructions. A new project starts with four:
//! planner, coder, reviewer and researcher. The user can add, rename,
//! edit and remove agents.
//!
//! The engine knows an agent by a name the app makes from the agent's
//! number, which never changes, so that renaming an agent changes nothing
//! for the engine or for what was said before. Which model an agent uses
//! is kept under that same name (see models.rs).

use crate::store::Store;

/// One agent of a project.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Agent {
    pub id: i64,
    pub project: i64,
    /// The name the user gave it. Unique in its project.
    pub name: String,
    /// What it is for, in a few words.
    pub role: String,
    /// What it is told before every conversation.
    pub instructions: String,
}

impl Agent {
    /// The name the engine knows this agent by.
    pub fn engine_name(&self) -> String {
        engine_name(self.id)
    }
}

/// The name the engine knows the agent with this number by.
pub fn engine_name(id: i64) -> String {
    format!("agent-{id}")
}

/// The longest name an agent can have, in characters.
const LONGEST_NAME: usize = 40;

/// The longest role, in characters.
const LONGEST_ROLE: usize = 120;

/// The longest instructions, in characters. Instructions are sent with
/// every request, so very long ones cost the user tokens each time.
const LONGEST_INSTRUCTIONS: usize = 20_000;

/// The most agents one project can have.
const MOST_AGENTS: usize = 24;

/// The four agents a new project starts with: a name, a role, and
/// instructions in plain words. None of them is given any permission
/// here; each asks before it does anything (decision D45).
pub const STARTERS: [(&str, &str, &str); 4] = [
    (
        "planner",
        "Breaks the work into steps",
        "You are the planner. Read what the user wants and turn it into a short, numbered plan of small steps. Say which files each step touches and how to tell that the step worked. Ask when the goal is unclear. Do not write the code yourself.",
    ),
    (
        "coder",
        "Writes and changes the code",
        "You are the coder. Make the change that was asked for and nothing more. Keep to the style of the code that is already there. Say plainly what you changed and what you did not test.",
    ),
    (
        "reviewer",
        "Checks the work and finds faults",
        "You are the reviewer. Read the change and look for faults: wrong results, cases that were missed, anything unsafe. Say what is wrong, where, and why it matters, most serious first. Do not rewrite the code yourself.",
    ),
    (
        "researcher",
        "Looks things up on the web",
        "You are the researcher. Find what is asked for in documentation and on the web, and report it briefly with the address of each source. Say when sources disagree and when you could not find an answer. Do not change any files.",
    ),
];

fn failed(error: rusqlite::Error) -> String {
    format!("The app could not use its database: {error}.")
}

/// A name as it is kept: one line of ordinary text, not empty, not long.
fn checked_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("An agent needs a name.".to_owned());
    }
    if name.chars().count() > LONGEST_NAME {
        return Err(format!(
            "An agent's name can be {LONGEST_NAME} characters at most."
        ));
    }
    if name.chars().any(char::is_control) {
        return Err("An agent's name must be one line of ordinary text.".to_owned());
    }
    Ok(name)
}

fn checked_role(role: &str) -> Result<&str, String> {
    let role = role.trim();
    if role.chars().count() > LONGEST_ROLE {
        return Err(format!(
            "An agent's role can be {LONGEST_ROLE} characters at most."
        ));
    }
    if role.chars().any(char::is_control) {
        return Err("An agent's role must be one line of ordinary text.".to_owned());
    }
    Ok(role)
}

fn checked_instructions(instructions: &str) -> Result<&str, String> {
    if instructions.chars().count() > LONGEST_INSTRUCTIONS {
        return Err(format!(
            "An agent's instructions can be {LONGEST_INSTRUCTIONS} characters at most."
        ));
    }
    if instructions.contains('\0') {
        return Err("An agent's instructions must be ordinary text.".to_owned());
    }
    Ok(instructions)
}

fn read(row: &rusqlite::Row<'_>) -> rusqlite::Result<Agent> {
    Ok(Agent {
        id: row.get(0)?,
        project: row.get(1)?,
        name: row.get(2)?,
        role: row.get(3)?,
        instructions: row.get(4)?,
    })
}

const COLUMNS: &str = "id, project, name, role, instructions";

impl Store {
    /// The agents of one project, in the order they were made.
    pub fn agents_of(&self, project: i64) -> Result<Vec<Agent>, String> {
        let mut query = self
            .connection
            .prepare(&format!(
                "SELECT {COLUMNS} FROM agents WHERE project = ?1 ORDER BY id"
            ))
            .map_err(failed)?;
        let rows = query.query_map([project], read).map_err(failed)?;
        rows.collect::<Result<_, _>>().map_err(failed)
    }

    /// The agents of every project, in the order they were made.
    pub fn all_agents(&self) -> Result<Vec<Agent>, String> {
        let mut query = self
            .connection
            .prepare(&format!("SELECT {COLUMNS} FROM agents ORDER BY id"))
            .map_err(failed)?;
        let rows = query.query_map([], read).map_err(failed)?;
        rows.collect::<Result<_, _>>().map_err(failed)
    }

    /// One agent, if there is one with this number.
    pub fn agent(&self, id: i64) -> Result<Option<Agent>, String> {
        use rusqlite::OptionalExtension;
        self.connection
            .query_row(
                &format!("SELECT {COLUMNS} FROM agents WHERE id = ?1"),
                [id],
                read,
            )
            .optional()
            .map_err(failed)
    }

    /// Whether another agent of the project has this name already.
    /// Capital and small letters count as the same.
    fn name_is_taken(
        &self,
        project: i64,
        name: &str,
        but_not: Option<i64>,
    ) -> Result<bool, String> {
        Ok(self.agents_of(project)?.iter().any(|agent| {
            Some(agent.id) != but_not && agent.name.to_lowercase() == name.to_lowercase()
        }))
    }

    /// Adds an agent to a project.
    pub fn add_agent(
        &self,
        project: i64,
        name: &str,
        role: &str,
        instructions: &str,
    ) -> Result<Agent, String> {
        let name = checked_name(name)?;
        let role = checked_role(role)?;
        let instructions = checked_instructions(instructions)?;
        let known: bool = self
            .connection
            .query_row(
                "SELECT EXISTS (SELECT 1 FROM projects WHERE id = ?1)",
                [project],
                |row| row.get(0),
            )
            .map_err(failed)?;
        if !known {
            return Err("There is no such project.".to_owned());
        }
        if self.agents_of(project)?.len() >= MOST_AGENTS {
            return Err(format!(
                "A project can have {MOST_AGENTS} agents at most. Remove one first."
            ));
        }
        if self.name_is_taken(project, name, None)? {
            return Err(format!(
                "This project already has an agent named \"{name}\"."
            ));
        }
        self.connection
            .execute(
                "INSERT INTO agents (project, name, role, instructions) VALUES (?1, ?2, ?3, ?4)",
                (project, name, role, instructions),
            )
            .map_err(failed)?;
        Ok(Agent {
            id: self.connection.last_insert_rowid(),
            project,
            name: name.to_owned(),
            role: role.to_owned(),
            instructions: instructions.to_owned(),
        })
    }

    /// Changes an agent's name, role and instructions. Its number, and so
    /// its name for the engine and its model, stay as they are.
    pub fn change_agent(
        &self,
        id: i64,
        name: &str,
        role: &str,
        instructions: &str,
    ) -> Result<Agent, String> {
        let name = checked_name(name)?;
        let role = checked_role(role)?;
        let instructions = checked_instructions(instructions)?;
        let Some(agent) = self.agent(id)? else {
            return Err("There is no such agent.".to_owned());
        };
        if self.name_is_taken(agent.project, name, Some(id))? {
            return Err(format!(
                "This project already has an agent named \"{name}\"."
            ));
        }
        self.connection
            .execute(
                "UPDATE agents SET name = ?2, role = ?3, instructions = ?4 WHERE id = ?1",
                (id, name, role, instructions),
            )
            .map_err(failed)?;
        Ok(Agent {
            name: name.to_owned(),
            role: role.to_owned(),
            instructions: instructions.to_owned(),
            ..agent
        })
    }

    /// Removes an agent, and the model that was chosen for it. What it
    /// said in the conversation stays there. Returns the agent as it was.
    pub fn remove_agent(&self, id: i64) -> Result<Agent, String> {
        let Some(agent) = self.agent(id)? else {
            return Err("There is no such agent.".to_owned());
        };
        self.connection
            .execute("DELETE FROM agents WHERE id = ?1", [id])
            .map_err(failed)?;
        self.forget_model(&agent.engine_name())?;
        Ok(agent)
    }

    /// Gives a project the four starter agents if it has no agents at
    /// all. Returns whether it did. A project whose user removed every
    /// agent is not given them again: the project remembers that it had
    /// them.
    pub fn give_starters(&self, project: i64) -> Result<bool, String> {
        let given: bool = self
            .connection
            .query_row(
                "SELECT starters FROM projects WHERE id = ?1",
                [project],
                |row| row.get(0),
            )
            .map_err(failed)?;
        if given {
            return Ok(false);
        }
        if self.agents_of(project)?.is_empty() {
            for (name, role, instructions) in STARTERS {
                self.add_agent(project, name, role, instructions)?;
            }
        }
        self.connection
            .execute("UPDATE projects SET starters = 1 WHERE id = ?1", [project])
            .map_err(failed)?;
        Ok(true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::tests::Place;

    fn project(store: &Store, name: &str) -> i64 {
        store
            .connection
            .execute(
                "INSERT INTO projects (name, folder) VALUES (?1, ?2)",
                (name, format!("/scratch/{name}")),
            )
            .expect("a project");
        store.connection.last_insert_rowid()
    }

    #[test]
    fn a_new_project_is_given_the_four_starter_agents_once() {
        let place = Place::new("starters");
        let store = place.store();
        let one = project(&store, "one");

        assert_eq!(store.give_starters(one), Ok(true));

        let agents = store.agents_of(one).expect("listed");
        assert_eq!(
            agents
                .iter()
                .map(|agent| agent.name.as_str())
                .collect::<Vec<_>>(),
            ["planner", "coder", "reviewer", "researcher"]
        );
        for agent in &agents {
            assert!(!agent.role.is_empty());
            assert!(agent
                .instructions
                .starts_with(&format!("You are the {}.", agent.name)));
        }
        // Asked again, nothing is added.
        assert_eq!(store.give_starters(one), Ok(false));
        assert_eq!(store.agents_of(one).expect("listed").len(), 4);
        // A user who removed all four is not given them again.
        for agent in agents {
            store.remove_agent(agent.id).expect("removed");
        }
        assert_eq!(store.give_starters(one), Ok(false));
        assert!(store.agents_of(one).expect("listed").is_empty());
    }

    #[test]
    fn an_agent_of_one_project_is_not_an_agent_of_another() {
        let place = Place::new("apart");
        let store = place.store();
        let (one, two) = (project(&store, "one"), project(&store, "two"));

        let mine = store
            .add_agent(one, "  tester  ", " Runs the tests ", "Run every test.")
            .expect("added");

        assert_eq!(mine.name, "tester");
        assert_eq!(mine.role, "Runs the tests");
        assert_eq!(store.agents_of(one), Ok(vec![mine.clone()]));
        assert_eq!(store.agents_of(two), Ok(Vec::new()));
        // The same name is free in the other project.
        let theirs = store.add_agent(two, "tester", "", "").expect("added");
        assert_ne!(mine.id, theirs.id);
        assert_ne!(mine.engine_name(), theirs.engine_name());
        assert_eq!(store.all_agents(), Ok(vec![mine, theirs]));
    }

    #[test]
    fn a_renamed_agent_keeps_its_number_and_so_its_name_for_the_engine() {
        let place = Place::new("rename");
        let store = place.store();
        let one = project(&store, "one");
        let before = store
            .add_agent(one, "tester", "Tests", "Test it.")
            .expect("added");

        let after = store
            .change_agent(before.id, "checker", "Checks", "Check it.")
            .expect("changed");

        assert_eq!(after.id, before.id);
        assert_eq!(after.engine_name(), before.engine_name());
        assert_eq!(after.engine_name(), format!("agent-{}", before.id));
        assert_eq!(store.agent(before.id), Ok(Some(after.clone())));
        assert_eq!(
            (
                after.name.as_str(),
                after.role.as_str(),
                after.instructions.as_str()
            ),
            ("checker", "Checks", "Check it.")
        );
        // Changing only the instructions is not a clash with itself.
        assert!(store
            .change_agent(before.id, "Checker", "Checks", "More.")
            .is_ok());
    }

    #[test]
    fn a_name_is_needed_is_one_line_and_is_not_used_twice_in_a_project() {
        let place = Place::new("names");
        let store = place.store();
        let one = project(&store, "one");
        store.add_agent(one, "coder", "", "").expect("added");
        let other = store.add_agent(one, "other", "", "").expect("added");

        for (name, why) in [
            ("", "needs a name"),
            ("   ", "needs a name"),
            ("two\nlines", "one line"),
            (&"x".repeat(41), "40 characters"),
            ("coder", "already has an agent named"),
            ("CODER", "already has an agent named"),
        ] {
            let problem = store.add_agent(one, name, "", "").expect_err("refused");
            assert!(problem.contains(why), "{name:?}: {problem}");
            let problem = store
                .change_agent(other.id, name, "", "")
                .expect_err("refused");
            assert!(problem.contains(why), "{name:?}: {problem}");
        }
        assert!(store
            .add_agent(one, "ok", &"r".repeat(121), "")
            .expect_err("refused")
            .contains("role"));
        assert!(store
            .add_agent(one, "ok", "", &"i".repeat(20_001))
            .expect_err("refused")
            .contains("instructions"));
        assert_eq!(
            store.add_agent(999, "ok", "", ""),
            Err("There is no such project.".to_owned())
        );
        assert_eq!(store.agents_of(one).expect("listed").len(), 2);
    }

    #[test]
    fn a_removed_agent_is_gone_with_its_choice_of_model_and_nothing_else() {
        use crate::local::{Address, Kind};
        let place = Place::new("remove");
        let store = place.store();
        let one = project(&store, "one");
        let stays = store.add_agent(one, "stays", "", "").expect("added");
        let goes = store.add_agent(one, "goes", "", "").expect("added");
        let address = Address::parse("http://127.0.0.1:11434").expect("an address");
        for agent in [&stays, &goes] {
            store
                .choose_model(&agent.engine_name(), Kind::Ollama, &address, "some:model")
                .expect("chosen");
        }

        assert_eq!(store.remove_agent(goes.id), Ok(goes.clone()));

        assert_eq!(store.agents_of(one), Ok(vec![stays.clone()]));
        assert_eq!(store.chosen_model(&goes.engine_name()), Ok(None));
        assert!(store
            .chosen_model(&stays.engine_name())
            .expect("read")
            .is_some());
        assert_eq!(
            store.remove_agent(goes.id),
            Err("There is no such agent.".to_owned())
        );
        // A number is not given out again, so an old reply never gets a
        // new agent's name.
        let next = store.add_agent(one, "next", "", "").expect("added");
        assert!(next.id > goes.id);
    }

    #[test]
    fn a_project_holds_a_limited_number_of_agents() {
        let place = Place::new("many");
        let store = place.store();
        let one = project(&store, "one");
        for number in 0..24 {
            store
                .add_agent(one, &format!("agent {number}"), "", "")
                .expect("added");
        }
        assert!(store
            .add_agent(one, "one too many", "", "")
            .expect_err("refused")
            .contains("24 agents at most"));
    }
}
