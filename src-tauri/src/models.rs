// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! Which model each agent uses, when the user chose one from the live
//! list (feature F-PROV-6, begun with the local models of F-PROV-4).
//!
//! A choice is an agent, a server and one of the names that server
//! listed. It is kept in the app's database. Before the engine starts,
//! the choices are turned into the engine's own terms: a provider for
//! each server that is used, and the agent's model under it. The app
//! writes down nothing about a model but its name.

use rusqlite::OptionalExtension;

use crate::engine::{AgentSetting, LocalProvider};
use crate::local::{look, Address, Found, Kind};
use crate::store::Store;
use std::time::Duration;

/// The longest name of a model the app will keep.
const MOST_MODEL: usize = 200;

/// A model the user chose for an agent.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct Choice {
    /// The agent's name.
    pub agent: String,
    pub kind: Kind,
    /// The server's address, written out in full.
    pub address: String,
    /// The model, by the name the server gave it.
    pub model: String,
}

fn failed(error: rusqlite::Error) -> String {
    format!("The app could not use its database: {error}.")
}

/// Whether an agent's name is one the app made itself.
fn is_an_agent(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Whether a model's name can be written into the engine's settings as
/// it is. Servers name models with letters, digits and a few marks: a
/// tag after a colon, a maker before a slash, a variant after an at sign.
pub fn is_a_model(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= MOST_MODEL
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/' | ':' | '@'))
}

/// The name a choice is remembered under.
fn remembered_as(agent: &str) -> String {
    format!("agent-model.{agent}")
}

impl Store {
    /// Keeps the model the user chose for an agent, in place of any
    /// earlier choice for that agent.
    pub fn choose_model(
        &self,
        agent: &str,
        kind: Kind,
        address: &Address,
        model: &str,
    ) -> Result<Choice, String> {
        if !is_an_agent(agent) {
            return Err("There is no such agent.".to_owned());
        }
        if !is_a_model(model) {
            return Err(
                "This model's name holds a character the app cannot pass on to its engine, so it cannot be used yet."
                    .to_owned(),
            );
        }
        let choice = Choice {
            agent: agent.to_owned(),
            kind,
            address: address.text(),
            model: model.to_owned(),
        };
        let kept = serde_json::to_string(&choice)
            .map_err(|error| format!("The choice could not be written down: {error}."))?;
        self.connection
            .execute(
                "INSERT INTO remembered (name, value) VALUES (?1, ?2)
                 ON CONFLICT (name) DO UPDATE SET value = excluded.value",
                (remembered_as(agent), kept),
            )
            .map_err(failed)?;
        Ok(choice)
    }

    /// The model chosen for an agent, if one was. A choice that can no
    /// longer be read counts as none: the agent keeps its own model.
    pub fn chosen_model(&self, agent: &str) -> Result<Option<Choice>, String> {
        let kept: Option<String> = self
            .connection
            .query_row(
                "SELECT value FROM remembered WHERE name = ?1",
                [remembered_as(agent)],
                |row| row.get(0),
            )
            .optional()
            .map_err(failed)?;
        Ok(kept
            .and_then(|kept| serde_json::from_str::<Choice>(&kept).ok())
            .filter(|choice| {
                choice.agent == agent
                    && is_a_model(&choice.model)
                    && Address::parse(&choice.address)
                        .is_ok_and(|address| address.text() == choice.address)
            }))
    }

    /// Forgets the choice for an agent, which then has its own model
    /// again.
    pub fn forget_model(&self, agent: &str) -> Result<(), String> {
        self.connection
            .execute(
                "DELETE FROM remembered WHERE name = ?1",
                [remembered_as(agent)],
            )
            .map(|_| ())
            .map_err(failed)
    }
}

/// A model the user chose for an agent from a provider that takes a key
/// (see providers.rs). An agent has one choice at most, of either sort.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
pub struct KeyedChoice {
    /// The agent's name.
    pub agent: String,
    /// The provider's name in the app, as providers.rs gives it.
    pub provider: String,
    /// The model, by the name the provider gave it.
    pub model: String,
}

impl Store {
    /// Keeps the model of a provider with a key that the user chose for an
    /// agent, in place of any earlier choice for that agent.
    pub fn choose_keyed(
        &self,
        agent: &str,
        provider: &str,
        model: &str,
    ) -> Result<KeyedChoice, String> {
        if !is_an_agent(agent) {
            return Err("There is no such agent.".to_owned());
        }
        if !crate::outbound::is_a_route(provider) {
            return Err("There is no such provider.".to_owned());
        }
        if !is_a_model(model) {
            return Err(
                "This model's name holds a character the app cannot pass on to its engine, so it cannot be used yet."
                    .to_owned(),
            );
        }
        let choice = KeyedChoice {
            agent: agent.to_owned(),
            provider: provider.to_owned(),
            model: model.to_owned(),
        };
        let kept = serde_json::to_string(&choice)
            .map_err(|error| format!("The choice could not be written down: {error}."))?;
        self.connection
            .execute(
                "INSERT INTO remembered (name, value) VALUES (?1, ?2)
                 ON CONFLICT (name) DO UPDATE SET value = excluded.value",
                (remembered_as(agent), kept),
            )
            .map_err(failed)?;
        Ok(choice)
    }

    /// The model of a provider with a key chosen for an agent, if one
    /// was. A choice that can no longer be read counts as none.
    pub fn chosen_keyed(&self, agent: &str) -> Result<Option<KeyedChoice>, String> {
        let kept: Option<String> = self
            .connection
            .query_row(
                "SELECT value FROM remembered WHERE name = ?1",
                [remembered_as(agent)],
                |row| row.get(0),
            )
            .optional()
            .map_err(failed)?;
        Ok(kept
            .and_then(|kept| serde_json::from_str::<KeyedChoice>(&kept).ok())
            .filter(|choice| {
                choice.agent == agent
                    && is_a_model(&choice.model)
                    && crate::outbound::is_a_route(&choice.provider)
            }))
    }
}

/// The choices of models from providers with a key, for these agents.
pub fn keyed_for(store: &Store, agents: &[AgentSetting]) -> Vec<KeyedChoice> {
    agents
        .iter()
        .filter_map(|agent| store.chosen_keyed(&agent.name).ok().flatten())
        .collect()
}

/// A provider with a key, as the engine is told of it: the name a person
/// reads, and where the app listens for it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Listened {
    pub id: String,
    pub name: String,
    /// The app's own address for this provider (see outbound.rs).
    pub base: String,
}

/// Puts the choices of models from providers with a key into the engine's
/// terms, as `apply` does for servers. A choice whose provider is no
/// longer there is left out, and that agent keeps its own model. `pass`
/// is what the engine is given in place of a key.
pub fn apply_keyed(
    agents: &mut [AgentSetting],
    choices: &[KeyedChoice],
    providers: &[Listened],
    pass: &str,
) -> Vec<LocalProvider> {
    let mut written: Vec<LocalProvider> = Vec::new();
    for agent in agents.iter_mut() {
        let Some(choice) = choices.iter().find(|choice| choice.agent == agent.name) else {
            continue;
        };
        let Some(provider) = providers.iter().find(|known| known.id == choice.provider) else {
            continue;
        };
        agent.model = format!("{}/{}", provider.id, choice.model);
        match written.iter_mut().find(|known| known.id == provider.id) {
            Some(known) => {
                if !known.models.contains(&choice.model) {
                    known.models.push(choice.model.clone());
                }
            }
            None => written.push(LocalProvider {
                id: provider.id.clone(),
                name: provider.name.clone(),
                base: provider.base.clone(),
                models: vec![choice.model.clone()],
                pass: Some(pass.to_owned()),
            }),
        }
    }
    written
}

/// Gives each agent the model chosen for it from a provider the engine
/// knows by itself, such as OpenAI once the user has signed in. The
/// engine needs no telling about such a provider, so nothing is returned.
pub fn apply_engines_own(agents: &mut [AgentSetting], choices: &[KeyedChoice], provider: &str) {
    for agent in agents.iter_mut() {
        if let Some(choice) = choices
            .iter()
            .find(|choice| choice.agent == agent.name && choice.provider == provider)
        {
            agent.model = format!("{provider}/{}", choice.model);
        }
    }
}

/// The engine's name for the provider that is one server: its kind and
/// its address, in letters, digits and dashes. Two different addresses
/// never get the same name. A plain address, made of letters, digits,
/// dots and one colon, is spelt with a dash for each dot and for the
/// colon. Any other address, one with a dash of its own for example,
/// would read the same as a plain one that way, so it also carries a
/// number worked out from the whole address.
pub fn provider_of(kind: Kind, address: &str) -> String {
    let rest = address.trim_start_matches("http://");
    let place: String = rest
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .collect();
    let kind = match kind {
        Kind::Ollama => "ollama",
        Kind::LmStudio => "lmstudio",
    };
    let plain = rest
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == ':')
        && rest.matches(':').count() <= 1;
    if plain {
        format!("{kind}-{place}")
    } else {
        format!("{kind}-{place}-x{:016x}", number_of(rest))
    }
}

/// A number worked out from a text, the same on every machine and in
/// every version of the app (FNV-1a, 64 bits). It tells addresses apart;
/// it protects nothing.
fn number_of(text: &str) -> u64 {
    text.bytes().fold(0xcbf2_9ce4_8422_2325, |number, byte| {
        (number ^ u64::from(byte)).wrapping_mul(0x0000_0100_0000_01b3)
    })
}

/// Puts the choices into the engine's terms. Each agent with a choice
/// gets that model; the others keep theirs. Returns the providers the
/// engine must know for that, one for each server in use, with only the
/// models that were chosen.
pub fn apply(agents: &mut [AgentSetting], choices: &[Choice]) -> Vec<LocalProvider> {
    let mut providers: Vec<LocalProvider> = Vec::new();
    for agent in agents.iter_mut() {
        let Some(choice) = choices.iter().find(|choice| choice.agent == agent.name) else {
            continue;
        };
        let id = provider_of(choice.kind, &choice.address);
        agent.model = format!("{id}/{}", choice.model);
        match providers.iter_mut().find(|provider| provider.id == id) {
            Some(provider) => {
                if !provider.models.contains(&choice.model) {
                    provider.models.push(choice.model.clone());
                }
            }
            None => providers.push(LocalProvider {
                id,
                name: format!("{} at {}", choice.kind.name(), choice.address),
                base: format!("{}/v1", choice.address),
                models: vec![choice.model.clone()],
                pass: None,
            }),
        }
    }
    providers
}

/// The choices for these agents, as the database has them.
pub fn choices_for(store: &Store, agents: &[AgentSetting]) -> Vec<Choice> {
    agents
        .iter()
        .filter_map(|agent| store.chosen_model(&agent.name).ok().flatten())
        .collect()
}

/// Takes the user's choice of a model for an agent and keeps it, after
/// checking each part against what the app itself knows: the agent is
/// one of the app's, the server is one the app looks at (a usual address
/// on this machine or one the user added), and the server lists that
/// model now. The interface names all three, and none is taken on trust.
pub fn pick(
    store: &Store,
    agents: &[AgentSetting],
    agent: &str,
    address: &str,
    model: &str,
    limit: Duration,
) -> Result<Choice, String> {
    if !agents.iter().any(|known| known.name == agent) {
        return Err("There is no such agent.".to_owned());
    }
    let address = Address::parse(address)?;
    let kind = match Kind::ALL
        .into_iter()
        .find(|kind| kind.on_this_machine() == address)
    {
        Some(kind) => kind,
        None => store
            .servers()?
            .into_iter()
            .find(|server| server.address == address)
            .map(|server| server.kind)
            .ok_or_else(|| {
                format!(
                    "{} is not one of the model servers in the list.",
                    address.text()
                )
            })?,
    };
    match look(kind, &address, limit) {
        Found::Models(listed) if listed.iter().any(|name| name == model) => {
            store.choose_model(agent, kind, &address, model)
        }
        Found::Models(_) => Err(format!(
            "{} at {} does not list that model any more. Look again and choose one it lists.",
            kind.name(),
            address.text()
        )),
        Found::NotRunning => Err(format!(
            "Nothing answers at {} now, so its model cannot be used.",
            address.text()
        )),
        Found::Problem(problem) => Err(problem),
    }
}

/// What the screen is told about the choices: the agents there are, and
/// the model chosen for each that has one.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Choices {
    /// The open project's agents, by the names the engine knows them by.
    pub agents: Vec<String>,
    /// The name the user gave each of them.
    pub names: std::collections::BTreeMap<String, String>,
    pub choices: Vec<Choice>,
    /// The choices of models from providers with a key.
    pub keyed: Vec<KeyedChoice>,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::engine_settings_with;

    struct Place(std::path::PathBuf);

    impl Place {
        fn new(name: &str) -> Self {
            let folder =
                std::env::temp_dir().join(format!("models-test-{}-{name}", std::process::id()));
            let _ = std::fs::remove_dir_all(&folder);
            Self(folder)
        }

        fn store(&self) -> Store {
            Store::open(&self.0.join("app.sqlite")).expect("the database")
        }
    }

    impl Drop for Place {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn agents() -> Vec<AgentSetting> {
        [("first", "known/one"), ("second", "known/two")]
            .into_iter()
            .map(|(name, model)| AgentSetting {
                name: name.to_owned(),
                model: model.to_owned(),
            })
            .collect()
    }

    fn here() -> Address {
        Kind::Ollama.on_this_machine()
    }

    #[test]
    fn a_chosen_model_is_kept_across_a_restart_and_can_be_changed_and_forgotten() {
        let place = Place::new("kept");
        place
            .store()
            .choose_model("first", Kind::Ollama, &here(), "llama4:latest")
            .expect("chosen");

        let kept = place.store().chosen_model("first").expect("read");
        assert_eq!(
            kept,
            Some(Choice {
                agent: "first".to_owned(),
                kind: Kind::Ollama,
                address: "http://127.0.0.1:11434".to_owned(),
                model: "llama4:latest".to_owned(),
            })
        );
        // The other agent has no choice.
        assert_eq!(place.store().chosen_model("second"), Ok(None));

        place
            .store()
            .choose_model("first", Kind::Ollama, &here(), "qwen3-coder:30b")
            .expect("changed");
        assert_eq!(
            place
                .store()
                .chosen_model("first")
                .expect("read")
                .map(|choice| choice.model),
            Some("qwen3-coder:30b".to_owned())
        );

        place.store().forget_model("first").expect("forgotten");
        assert_eq!(place.store().chosen_model("first"), Ok(None));
        assert_eq!(place.store().forget_model("first"), Ok(()));
    }

    #[test]
    fn a_model_or_an_agent_that_could_add_settings_of_its_own_is_refused() {
        let place = Place::new("refused");
        let store = place.store();
        let long = "m".repeat(MOST_MODEL + 1);

        for model in ["", "two words", "a\"b", "a\nb", "{}", "a,b", long.as_str()] {
            assert!(
                store
                    .choose_model("first", Kind::Ollama, &here(), model)
                    .is_err(),
                "{model:?}"
            );
        }
        for agent in ["", "fi rst", "a.b", "a\"b", "a/b"] {
            assert!(
                store
                    .choose_model(agent, Kind::Ollama, &here(), "m")
                    .is_err(),
                "{agent:?}"
            );
        }
        assert_eq!(store.chosen_model("first"), Ok(None));
    }

    #[test]
    fn a_choice_that_was_tampered_with_counts_as_none() {
        let place = Place::new("tampered");
        let store = place.store();
        for kept in [
            "not json",
            r#"{"agent":"second","kind":"ollama","address":"http://127.0.0.1:11434","model":"m"}"#,
            r#"{"agent":"first","kind":"ollama","address":"http://127.0.0.1:11434/v1\",\"x\":\"","model":"m"}"#,
            r#"{"agent":"first","kind":"ollama","address":"https://example.com:443","model":"m"}"#,
            r#"{"agent":"first","kind":"ollama","address":"http://127.0.0.1:11434","model":"a\"b"}"#,
            r#"{"agent":"first","kind":"other","address":"http://127.0.0.1:11434","model":"m"}"#,
        ] {
            store
                .connection
                .execute(
                    "INSERT INTO remembered (name, value) VALUES ('agent-model.first', ?1)
                     ON CONFLICT (name) DO UPDATE SET value = excluded.value",
                    [kept],
                )
                .expect("written by hand");
            assert_eq!(store.chosen_model("first"), Ok(None), "{kept}");
        }
    }

    #[test]
    fn the_names_servers_give_their_models_are_taken() {
        for model in [
            "llama4:latest",
            "qwen3-coder:30b",
            "google/gemma-4-12b",
            "maker/model-name@q4_k_m",
            "hf.co/maker/Model_Name-GGUF:Q4_K_M",
        ] {
            assert!(is_a_model(model), "{model}");
        }
    }

    #[test]
    fn an_agent_with_a_choice_gets_that_model_and_the_others_keep_theirs() {
        let mut agents = agents();
        let choice = Choice {
            agent: "second".to_owned(),
            kind: Kind::Ollama,
            address: "http://127.0.0.1:11434".to_owned(),
            model: "llama4:latest".to_owned(),
        };

        let providers = apply(&mut agents, &[choice]);

        assert_eq!(agents[0].model, "known/one");
        assert_eq!(agents[1].model, "ollama-127-0-0-1-11434/llama4:latest");
        assert_eq!(
            providers,
            [LocalProvider {
                id: "ollama-127-0-0-1-11434".to_owned(),
                name: "Ollama at http://127.0.0.1:11434".to_owned(),
                base: "http://127.0.0.1:11434/v1".to_owned(),
                models: vec!["llama4:latest".to_owned()],
                pass: None,
            }]
        );
    }

    #[test]
    fn two_agents_on_one_server_share_its_provider_and_two_servers_have_one_each() {
        let choice = |agent: &str, kind, address: &str, model: &str| Choice {
            agent: agent.to_owned(),
            kind,
            address: address.to_owned(),
            model: model.to_owned(),
        };

        let mut both = agents();
        let providers = apply(
            &mut both,
            &[
                choice("first", Kind::Ollama, "http://127.0.0.1:11434", "a:1"),
                choice("second", Kind::Ollama, "http://127.0.0.1:11434", "b:2"),
            ],
        );
        assert_eq!(providers.len(), 1);
        assert_eq!(providers[0].models, ["a:1", "b:2"]);

        let mut apart = agents();
        let providers = apply(
            &mut apart,
            &[
                choice("first", Kind::Ollama, "http://127.0.0.1:11434", "a:1"),
                choice(
                    "second",
                    Kind::LmStudio,
                    "http://studio.local:1234",
                    "maker/b",
                ),
            ],
        );
        assert_eq!(
            providers
                .iter()
                .map(|provider| provider.id.as_str())
                .collect::<Vec<_>>(),
            ["ollama-127-0-0-1-11434", "lmstudio-studio-local-1234"]
        );
        assert_eq!(apart[1].model, "lmstudio-studio-local-1234/maker/b");

        // A choice for an agent that does not exist changes nothing.
        let mut none = agents();
        assert_eq!(
            apply(
                &mut none,
                &[choice(
                    "third",
                    Kind::Ollama,
                    "http://127.0.0.1:11434",
                    "a:1"
                )]
            ),
            []
        );
        assert_eq!(none, agents());
    }

    #[test]
    fn the_engine_settings_name_the_server_and_the_model_and_let_nothing_through() {
        let place = Place::new("settings");
        let store = place.store();
        store
            .choose_model("first", Kind::Ollama, &here(), "llama4:latest")
            .expect("chosen");
        let mut agents = agents();
        let choices = choices_for(&store, &agents);
        let providers = apply(&mut agents, &choices);

        let written: serde_json::Value = serde_json::from_str(
            &engine_settings_with(&agents, &providers, None).expect("written"),
        )
        .expect("JSON");

        assert_eq!(
            written["agents"]["first"]["model"],
            "ollama-127-0-0-1-11434/llama4:latest"
        );
        assert_eq!(written["agents"]["second"]["model"], "known/two");
        assert_eq!(
            written["provider"]["ollama-127-0-0-1-11434"],
            serde_json::json!({
                "npm": "@ai-sdk/openai-compatible",
                "name": "Ollama at http://127.0.0.1:11434",
                "options": { "baseURL": "http://127.0.0.1:11434/v1", "apiKey": "none" },
                "models": { "llama4:latest": {} }
            })
        );
        // Every rule still asks, for the engine and for each agent.
        let ask = serde_json::json!([{ "action": "*", "resource": "*", "effect": "ask" }]);
        assert_eq!(written["permissions"], ask);
        assert_eq!(written["agents"]["first"]["permissions"], ask);
        assert_eq!(written["agents"]["second"]["permissions"], ask);
        assert!(!written.to_string().contains("allow"));
    }

    /// A server on this machine that lists these models as Ollama does.
    fn ollama_with(models: &'static str) -> Address {
        use std::io::{Read, Write};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut request = Vec::new();
                let mut byte = [0u8; 1];
                while !request.ends_with(b"\r\n\r\n") {
                    if stream.read(&mut byte).unwrap_or(0) == 0 {
                        break;
                    }
                    request.push(byte[0]);
                }
                let _ = write!(
                    stream,
                    "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{models}",
                    models.len()
                );
            }
        });
        Address::parse(&format!("127.0.0.1:{port}")).unwrap()
    }

    const LIMIT: Duration = Duration::from_secs(5);
    const TWO_MODELS: &str = r#"{"models":[{"name":"a:1"},{"name":"b:2"}]}"#;

    #[test]
    fn a_model_is_picked_only_from_a_server_in_the_list_that_lists_it_now() {
        let place = Place::new("pick");
        let store = place.store();
        let server = ollama_with(TWO_MODELS);
        let agents = agents();

        // The server is not in the app's list yet: refused, nothing kept.
        let why = pick(&store, &agents, "first", &server.text(), "a:1", LIMIT).unwrap_err();
        assert!(why.contains("not one of the model servers"), "{why}");

        store.add_server(Kind::Ollama, &server).expect("added");
        // A model it does not list, and an agent there is not: refused.
        let why = pick(&store, &agents, "first", &server.text(), "c:3", LIMIT).unwrap_err();
        assert!(why.contains("does not list that model"), "{why}");
        let why = pick(&store, &agents, "third", &server.text(), "a:1", LIMIT).unwrap_err();
        assert!(why.contains("no such agent"), "{why}");
        assert!(pick(&store, &agents, "first", "not an address", "a:1", LIMIT).is_err());
        assert_eq!(choices_for(&store, &agents), []);

        // A model it lists: kept, with the kind the app knows it by.
        let picked = pick(&store, &agents, "first", &server.text(), "b:2", LIMIT).expect("picked");
        assert_eq!(picked.kind, Kind::Ollama);
        assert_eq!(picked.address, server.text());
        assert_eq!(choices_for(&place.store(), &agents), [picked]);
    }

    #[test]
    fn a_model_of_a_server_that_no_longer_answers_is_not_picked() {
        let place = Place::new("pick-down");
        let store = place.store();
        let gone = {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            Address::parse(&format!(
                "127.0.0.1:{}",
                listener.local_addr().unwrap().port()
            ))
            .unwrap()
        };
        store.add_server(Kind::Ollama, &gone).expect("added");

        let why = pick(&store, &agents(), "first", &gone.text(), "a:1", LIMIT).unwrap_err();
        assert!(why.contains("Nothing answers"), "{why}");
        assert_eq!(choices_for(&store, &agents()), []);
    }

    #[test]
    fn a_choice_from_a_provider_with_a_key_is_kept_and_replaces_one_from_a_server() {
        let place = Place::new("keyed");
        let store = place.store();
        let address = Address::parse("http://127.0.0.1:11434").expect("an address");
        store
            .choose_model("first", Kind::Ollama, &address, "llama4:latest")
            .expect("kept");

        let kept = store
            .choose_keyed("first", "key-openai", "vendor/model:tag")
            .expect("kept");

        assert_eq!(store.chosen_keyed("first"), Ok(Some(kept)));
        // An agent has one choice. The earlier one is gone.
        assert_eq!(store.chosen_model("first"), Ok(None));
        // And the other way round.
        store
            .choose_model("first", Kind::Ollama, &address, "llama4:latest")
            .expect("kept");
        assert_eq!(store.chosen_keyed("first"), Ok(None));
        // Forgetting works for either sort.
        store
            .choose_keyed("first", "key-openai", "one")
            .expect("kept");
        store.forget_model("first").expect("forgotten");
        assert_eq!(store.chosen_keyed("first"), Ok(None));

        for (agent, provider, model) in [
            ("", "key-openai", "one"),
            ("first", "Key/OpenAI", "one"),
            ("first", "key-openai", ""),
            ("first", "key-openai", "a b"),
            ("first", "key-openai", "a\"b"),
        ] {
            assert!(
                store.choose_keyed(agent, provider, model).is_err(),
                "{agent} {provider} {model}"
            );
        }
    }

    #[test]
    fn a_keyed_choice_gives_the_agent_that_model_at_the_apps_own_address_with_the_pass() {
        let mut agents = vec![
            AgentSetting {
                name: "first".to_owned(),
                model: "own/one".to_owned(),
            },
            AgentSetting {
                name: "second".to_owned(),
                model: "own/two".to_owned(),
            },
            AgentSetting {
                name: "third".to_owned(),
                model: "own/three".to_owned(),
            },
        ];
        let keyed = |agent: &str, provider: &str, model: &str| KeyedChoice {
            agent: agent.to_owned(),
            provider: provider.to_owned(),
            model: model.to_owned(),
        };
        let providers = [Listened {
            id: "key-openai".to_owned(),
            name: "OpenAI".to_owned(),
            base: "http://127.0.0.1:4000/key-openai".to_owned(),
        }];

        let written = apply_keyed(
            &mut agents,
            &[
                keyed("first", "key-openai", "alpha"),
                keyed("second", "key-openai", "beta"),
                // A provider that was removed since.
                keyed("third", "key-endpoint-9", "gamma"),
            ],
            &providers,
            "pass-abc",
        );

        assert_eq!(agents[0].model, "key-openai/alpha");
        assert_eq!(agents[1].model, "key-openai/beta");
        assert_eq!(agents[2].model, "own/three");
        assert_eq!(
            written,
            [LocalProvider {
                id: "key-openai".to_owned(),
                name: "OpenAI".to_owned(),
                base: "http://127.0.0.1:4000/key-openai".to_owned(),
                models: vec!["alpha".to_owned(), "beta".to_owned()],
                pass: Some("pass-abc".to_owned()),
            }]
        );
        // The engine's settings take it, and hold the pass and no rule more.
        let text = crate::engine::engine_settings_with(&agents, &written, None).expect("written");
        assert!(text.contains("pass-abc"));
        assert!(text.contains("http://127.0.0.1:4000/key-openai"));
        assert!(!text.contains("\"allow\""));
    }

    #[test]
    fn a_choice_from_the_engines_own_provider_names_the_model_and_nothing_more() {
        let mut agents = vec![
            AgentSetting {
                name: "first".to_owned(),
                model: "own/one".to_owned(),
            },
            AgentSetting {
                name: "second".to_owned(),
                model: "own/two".to_owned(),
            },
        ];
        let choices = [
            KeyedChoice {
                agent: "second".to_owned(),
                provider: "openai".to_owned(),
                model: "some-model".to_owned(),
            },
            KeyedChoice {
                agent: "first".to_owned(),
                provider: "key-openai".to_owned(),
                model: "another".to_owned(),
            },
        ];

        apply_engines_own(&mut agents, &choices, "openai");

        assert_eq!(agents[0].model, "own/one");
        assert_eq!(agents[1].model, "openai/some-model");
        // And the keyed sort leaves this one alone.
        let written = apply_keyed(&mut agents, &choices[..1], &[], "pass-abc");
        assert!(written.is_empty());
        assert_eq!(agents[1].model, "openai/some-model");
    }

    #[test]
    fn servers_whose_addresses_differ_only_in_punctuation_are_different_providers() {
        let alike = [
            "http://gpu-1.local:11434",
            "http://gpu.1.local:11434",
            "http://gpu-1-local:11434",
            "http://gpu_1.local:11434",
            "http://[::1]:11434",
            "http://--1-:11434",
        ];
        let mut names: Vec<String> = alike
            .iter()
            .map(|address| provider_of(Kind::Ollama, address))
            .collect();
        // Each is a name the engine takes: letters, digits and dashes.
        for name in &names {
            assert!(
                name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'),
                "{name}"
            );
        }
        // The plain address is spelt as before, and is the same each time.
        assert_eq!(names[1], "ollama-gpu-1-local-11434");
        assert_eq!(names[0], provider_of(Kind::Ollama, alike[0]));
        names.sort();
        names.dedup();
        assert_eq!(names.len(), alike.len());

        // The spec's case: two agents on two such servers each keep their
        // own server.
        let mut agents = vec![
            AgentSetting {
                name: "first".to_owned(),
                model: "own/one".to_owned(),
            },
            AgentSetting {
                name: "second".to_owned(),
                model: "own/two".to_owned(),
            },
        ];
        let choice = |agent: &str, address: &str| Choice {
            agent: agent.to_owned(),
            kind: Kind::Ollama,
            address: address.to_owned(),
            model: "same:latest".to_owned(),
        };
        let providers = apply(
            &mut agents,
            &[choice("first", alike[0]), choice("second", alike[1])],
        );
        assert_eq!(providers.len(), 2);
        assert_ne!(providers[0].id, providers[1].id);
        assert_ne!(agents[0].model, agents[1].model);
    }
}
