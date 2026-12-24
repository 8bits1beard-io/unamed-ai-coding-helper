// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! Providers that take a key (features F-PROV-1 and F-PROV-5) and the
//! models each lists (feature F-PROV-6).
//!
//! There are two sorts. A few well-known providers are built in, by name
//! and public address. Any other OpenAI-compatible endpoint the user adds
//! by a name, an address and a key; those are kept in the database. Every
//! key is kept in the keychain and nowhere else. No model's name is
//! written here: the models are whatever the provider lists when asked.

use std::io::Read;

use ureq::http;

use crate::outbound::Upstream;
use crate::secrets::{Credential, Keychain};
use crate::store::Store;

/// How a provider wants its key when the app asks it for its models.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Asking {
    /// `Authorization: Bearer`, as OpenAI-compatible providers take it.
    Bearer,
    /// Anthropic's own two headers.
    Anthropic,
}

/// A well-known provider.
#[derive(Debug, Clone, Copy)]
pub struct Known {
    /// A short name in small letters, part of the provider's name in the
    /// engine and in the keychain.
    pub id: &'static str,
    /// The name a person reads.
    pub name: &'static str,
    /// The public address of its OpenAI-compatible interface.
    pub address: &'static str,
    pub asking: Asking,
}

/// The well-known providers. Any other is added by its address.
pub const KNOWN: [Known; 4] = [
    Known {
        id: "openai",
        name: "OpenAI",
        address: "https://api.openai.com/v1",
        asking: Asking::Bearer,
    },
    Known {
        id: "anthropic",
        name: "Anthropic",
        address: "https://api.anthropic.com/v1",
        asking: Asking::Anthropic,
    },
    Known {
        id: "google",
        name: "Google Gemini",
        address: "https://generativelanguage.googleapis.com/v1beta/openai",
        asking: Asking::Bearer,
    },
    Known {
        id: "openrouter",
        name: "OpenRouter",
        address: "https://openrouter.ai/api/v1",
        asking: Asking::Bearer,
    },
];

/// The longest name the user may give an endpoint.
const MOST_NAME: usize = 60;

/// The most endpoints the user may add.
const MOST_ENDPOINTS: usize = 50;

/// The most a provider's list of models may hold, in bytes.
const MOST_LIST: u64 = 8 * 1024 * 1024;

/// Where keys are kept: the keychain in the app, a list in a test.
pub trait Vault: Send + Sync {
    fn find(&self, name: &str) -> Result<Option<Credential>, String>;
    fn save(&self, name: &str, key: &Credential) -> Result<(), String>;
    fn remove(&self, name: &str) -> Result<(), String>;
}

impl Vault for Keychain {
    fn find(&self, name: &str) -> Result<Option<Credential>, String> {
        Keychain::find(self, name)
    }
    fn save(&self, name: &str, key: &Credential) -> Result<(), String> {
        Keychain::save(self, name, key)
    }
    fn remove(&self, name: &str) -> Result<(), String> {
        Keychain::remove(self, name)
    }
}

/// The name a provider's key is kept under.
pub fn key_name(provider: &str) -> String {
    format!("provider-{provider}")
}

/// An endpoint the user added.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Endpoint {
    pub id: i64,
    pub name: String,
    pub address: Upstream,
}

fn failed(error: rusqlite::Error) -> String {
    format!("The app could not use its database: {error}.")
}

impl Store {
    /// The endpoints the user added, in the order they were added.
    pub fn endpoints(&self) -> Result<Vec<Endpoint>, String> {
        let mut query = self
            .connection
            .prepare("SELECT id, name, address FROM endpoints ORDER BY id")
            .map_err(failed)?;
        let rows = query
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            })
            .map_err(failed)?;
        let mut endpoints = Vec::new();
        for row in rows {
            let (id, name, address) = row.map_err(failed)?;
            endpoints.push(Endpoint {
                id,
                name,
                address: Upstream::parse(&address)?,
            });
        }
        Ok(endpoints)
    }

    fn add_endpoint(&self, name: &str, address: &Upstream) -> Result<Endpoint, String> {
        self.connection
            .execute(
                "INSERT INTO endpoints (name, address) VALUES (?1, ?2)",
                (name, address.text()),
            )
            .map_err(failed)?;
        Ok(Endpoint {
            id: self.connection.last_insert_rowid(),
            name: name.to_owned(),
            address: address.clone(),
        })
    }

    fn remove_endpoint(&self, id: i64) -> Result<(), String> {
        self.connection
            .execute("DELETE FROM endpoints WHERE id = ?1", [id])
            .map(|_| ())
            .map_err(failed)
    }
}

/// A provider as the screen shows it. There is no field for a key: the
/// screen learns only whether one is saved.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Provider {
    /// The provider's name in the engine and in the app's own listener.
    pub id: String,
    pub name: String,
    pub address: String,
    /// The number of an endpoint the user added; none for a well-known one.
    pub endpoint: Option<i64>,
    pub has_key: bool,
}

/// A provider as the backend knows it.
#[derive(Debug, Clone)]
pub struct Reached {
    pub id: String,
    pub name: String,
    pub address: Upstream,
    pub endpoint: Option<i64>,
    pub asking: Asking,
}

/// Every provider there is: the well-known ones, then the user's own.
pub fn all(store: &Store) -> Result<Vec<Reached>, String> {
    let mut providers = Vec::new();
    for known in KNOWN {
        providers.push(Reached {
            id: format!("key-{}", known.id),
            name: known.name.to_owned(),
            address: Upstream::parse(known.address)?,
            endpoint: None,
            asking: known.asking,
        });
    }
    for endpoint in store.endpoints()? {
        providers.push(Reached {
            id: format!("key-endpoint-{}", endpoint.id),
            name: endpoint.name,
            address: endpoint.address,
            endpoint: Some(endpoint.id),
            asking: Asking::Bearer,
        });
    }
    Ok(providers)
}

/// One provider by its name, or a sentence saying there is none.
pub fn one(store: &Store, id: &str) -> Result<Reached, String> {
    all(store)?
        .into_iter()
        .find(|provider| provider.id == id)
        .ok_or_else(|| "There is no such provider.".to_owned())
}

/// The providers for the screen, each with whether a key is saved. If the
/// keychain cannot be read, a provider is shown as having no key.
pub fn listed(store: &Store, vault: &dyn Vault) -> Result<Vec<Provider>, String> {
    Ok(all(store)?
        .into_iter()
        .map(|provider| Provider {
            has_key: vault
                .find(&key_name(&provider.id))
                .is_ok_and(|key| key.is_some()),
            address: provider.address.text().to_owned(),
            id: provider.id,
            name: provider.name,
            endpoint: provider.endpoint,
        })
        .collect())
}

/// Reads a key as it was pasted. Space around it is dropped; a key with
/// space or a line break inside it was not copied whole.
fn key_from(pasted: String) -> Result<Credential, String> {
    let key = pasted.trim();
    if key.is_empty() {
        return Err("Paste the key first.".to_owned());
    }
    if key.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(
            "A key has no spaces or line breaks in it. Copy it again and paste it whole."
                .to_owned(),
        );
    }
    Credential::new(key.to_owned())
}

/// Saves the key for a provider, in place of any it had.
pub fn save_key(store: &Store, vault: &dyn Vault, id: &str, key: String) -> Result<(), String> {
    let provider = one(store, id)?;
    vault.save(&key_name(&provider.id), &key_from(key)?)
}

/// Removes the key of a provider. The provider stays in the list.
pub fn remove_key(store: &Store, vault: &dyn Vault, id: &str) -> Result<(), String> {
    let provider = one(store, id)?;
    vault.remove(&key_name(&provider.id))
}

/// Adds an endpoint of the user's own: a name, an address and a key.
/// Nothing is kept unless all three can be.
pub fn add_endpoint(
    store: &Store,
    vault: &dyn Vault,
    name: &str,
    address: &str,
    key: String,
) -> Result<Reached, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("Give the provider a name.".to_owned());
    }
    if name.chars().count() > MOST_NAME || name.chars().any(char::is_control) {
        return Err(format!(
            "A provider's name is one line of at most {MOST_NAME} characters."
        ));
    }
    let address = Upstream::parse(address)?;
    let key = key_from(key)?;
    let known = all(store)?;
    if known.iter().any(|provider| provider.name == name) {
        return Err(format!("There is already a provider named {name}."));
    }
    if known.iter().filter(|p| p.endpoint.is_some()).count() >= MOST_ENDPOINTS {
        return Err(format!(
            "The app keeps at most {MOST_ENDPOINTS} providers of your own."
        ));
    }
    let endpoint = store.add_endpoint(name, &address)?;
    let id = format!("key-endpoint-{}", endpoint.id);
    if let Err(problem) = vault.save(&key_name(&id), &key) {
        store.remove_endpoint(endpoint.id)?;
        return Err(problem);
    }
    Ok(Reached {
        id,
        name: endpoint.name,
        address: endpoint.address,
        endpoint: Some(endpoint.id),
        asking: Asking::Bearer,
    })
}

/// Removes an endpoint the user added, and its key with it. The key goes
/// first, so that no key is ever left without its provider.
pub fn remove_endpoint(store: &Store, vault: &dyn Vault, endpoint: i64) -> Result<String, String> {
    let provider = all(store)?
        .into_iter()
        .find(|provider| provider.endpoint == Some(endpoint))
        .ok_or_else(|| "There is no such provider.".to_owned())?;
    vault.remove(&key_name(&provider.id))?;
    store.remove_endpoint(endpoint)?;
    Ok(provider.id)
}

/// The names in a provider's list of models, in the provider's order.
fn names_in(body: &str) -> Option<Vec<String>> {
    let list: serde_json::Value = serde_json::from_str(body).ok()?;
    list["data"]
        .as_array()?
        .iter()
        .map(|model| model["id"].as_str().map(str::to_owned))
        .collect()
}

/// The sentence a provider gave with a refusal, if it gave one.
fn reason_in(body: &str) -> Option<String> {
    let said: serde_json::Value = serde_json::from_str(body).ok()?;
    let message = said["error"]["message"]
        .as_str()
        .or_else(|| said["error"].as_str())
        .or_else(|| said["message"].as_str())?;
    let message: String = message
        .chars()
        .filter(|c| !c.is_control())
        .take(300)
        .collect();
    (!message.is_empty()).then_some(message)
}

/// Asks a provider which models it has, with the user's key. The answer
/// is the provider's list as it stands at this moment. No error says the
/// key.
pub fn models_of(
    agent: &ureq::Agent,
    provider: &Reached,
    key: &Credential,
) -> Result<Vec<String>, String> {
    let name = &provider.name;
    let without_key = |text: String| text.replace(key.expose(), "(the key)");
    let request = http::Request::get(format!("{}/models", provider.address.text()))
        .header("accept", "application/json");
    let request = match provider.asking {
        Asking::Bearer => request.header("authorization", format!("Bearer {}", key.expose())),
        Asking::Anthropic => request
            .header("x-api-key", key.expose())
            .header("anthropic-version", "2023-06-01"),
    };
    let request = request
        .body(())
        .map_err(|error| without_key(format!("{name} could not be asked: {error}.")))?;
    let mut answer = agent
        .run(request)
        .map_err(|error| without_key(format!("{name} did not answer: {error}.")))?;
    let status = answer.status().as_u16();
    let mut body = Vec::new();
    answer
        .body_mut()
        .as_reader()
        .take(MOST_LIST)
        .read_to_end(&mut body)
        .map_err(|error| without_key(format!("{name}'s answer could not be read: {error}.")))?;
    let body = String::from_utf8_lossy(&body);
    if status != 200 {
        return Err(without_key(match reason_in(&body) {
            Some(reason) => format!("{name} refused (status {status}): {reason}"),
            None => format!("{name} refused (status {status})."),
        }));
    }
    names_in(&body).ok_or_else(|| {
        format!("{name} answered, but not with a list of models as OpenAI-compatible providers give it.")
    })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::collections::HashMap;
    use std::io::{BufRead, BufReader, Write};
    use std::net::{Ipv4Addr, Shutdown, TcpListener};
    use std::sync::atomic::{AtomicU32, Ordering};
    use std::sync::{Arc, Mutex};
    use std::thread;

    const KEY: &str = "sk-stand-in-0123456789-not-a-real-key";

    /// A keychain for tests: a list in memory. It can be told to fail.
    #[derive(Default)]
    pub(crate) struct Memory {
        pub(crate) kept: Mutex<HashMap<String, String>>,
        pub(crate) broken: std::sync::atomic::AtomicBool,
    }

    impl Memory {
        fn check(&self) -> Result<(), String> {
            if self.broken.load(Ordering::SeqCst) {
                Err("The keychain did not answer.".to_owned())
            } else {
                Ok(())
            }
        }
    }

    impl Vault for Memory {
        fn find(&self, name: &str) -> Result<Option<Credential>, String> {
            self.check()?;
            let kept = self.kept.lock().expect("the list");
            kept.get(name)
                .map(|key| Credential::new(key.clone()))
                .transpose()
        }
        fn save(&self, name: &str, key: &Credential) -> Result<(), String> {
            self.check()?;
            let mut kept = self.kept.lock().expect("the list");
            kept.insert(name.to_owned(), key.expose().to_owned());
            Ok(())
        }
        fn remove(&self, name: &str) -> Result<(), String> {
            self.check()?;
            self.kept.lock().expect("the list").remove(name);
            Ok(())
        }
    }

    static COUNTER: AtomicU32 = AtomicU32::new(0);

    /// A database in a scratch folder, removed when the test ends.
    pub(crate) struct Place {
        folder: std::path::PathBuf,
    }

    impl Place {
        pub(crate) fn new(name: &str) -> Self {
            let folder = std::env::temp_dir().join(format!(
                "providers-test-{}-{}-{name}",
                std::process::id(),
                COUNTER.fetch_add(1, Ordering::SeqCst)
            ));
            std::fs::create_dir_all(&folder).expect("a scratch folder");
            Self { folder }
        }

        pub(crate) fn store(&self) -> Store {
            Store::open(&self.folder.join("app.db")).expect("the database opens")
        }
    }

    impl Drop for Place {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.folder);
        }
    }

    /// A pretend provider that answers every request with `answer` and
    /// keeps the head of each request it got.
    pub(crate) fn pretend(
        answer: impl Fn() -> String + Send + 'static,
    ) -> (String, Arc<Mutex<Vec<String>>>) {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).expect("a port");
        let port = listener.local_addr().expect("an address").port();
        let heads = Arc::new(Mutex::new(Vec::new()));
        let keeping = Arc::clone(&heads);
        thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut reader = BufReader::new(stream.try_clone().expect("a second handle"));
                let mut head = String::new();
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 || line.trim().is_empty() {
                        break;
                    }
                    head.push_str(&line.to_ascii_lowercase());
                }
                keeping.lock().expect("the heads").push(head);
                let body = answer();
                let _ = stream.write_all(body.as_bytes());
                let _ = stream.shutdown(Shutdown::Both);
            }
        });
        (format!("http://127.0.0.1:{port}/v1"), heads)
    }

    pub(crate) fn json(status: &str, body: &str) -> String {
        format!(
            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
    }

    fn reached(address: &str, asking: Asking) -> Reached {
        Reached {
            id: "key-endpoint-1".to_owned(),
            name: "Mine".to_owned(),
            address: Upstream::parse(address).expect("an address"),
            endpoint: Some(1),
            asking,
        }
    }

    #[test]
    fn the_well_known_providers_are_listed_first_and_none_has_a_key_at_first() {
        let place = Place::new("known");
        let store = place.store();
        let vault = Memory::default();

        let providers = listed(&store, &vault).expect("listed");

        assert_eq!(
            providers.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(),
            [
                "key-openai",
                "key-anthropic",
                "key-google",
                "key-openrouter"
            ]
        );
        assert!(providers.iter().all(|p| !p.has_key && p.endpoint.is_none()));
        for provider in &providers {
            // Each address is a real address, and encrypted on the way.
            let address = Upstream::parse(&provider.address).expect("an address");
            assert!(address.is_encrypted(), "{}", provider.address);
            // Each name can be a name in the keychain and in the listener.
            assert!(crate::outbound::is_a_route(&provider.id));
            assert!(key_name(&provider.id).len() <= crate::secrets::MOST_NAME);
        }
    }

    #[test]
    fn a_saved_key_is_in_the_vault_and_only_its_presence_is_shown() {
        let place = Place::new("save");
        let store = place.store();
        let vault = Memory::default();

        save_key(&store, &vault, "key-openai", format!("  {KEY}\n")).expect("saved");

        let providers = listed(&store, &vault).expect("listed");
        assert!(providers[0].has_key);
        assert!(providers[1..].iter().all(|p| !p.has_key));
        // What the screen is given holds no key.
        let shown = serde_json::to_string(&providers).expect("JSON");
        assert!(!shown.contains(KEY));
        // The key was kept without the space around it.
        let kept = vault.find("provider-key-openai").expect("found");
        assert_eq!(kept.expect("there").expose(), KEY);

        remove_key(&store, &vault, "key-openai").expect("removed");
        assert!(!listed(&store, &vault).expect("listed")[0].has_key);
        // Removing it again is not an error.
        remove_key(&store, &vault, "key-openai").expect("removed again");
    }

    #[test]
    fn a_key_is_refused_when_it_is_empty_broken_or_for_no_provider() {
        let place = Place::new("refused");
        let store = place.store();
        let vault = Memory::default();

        for pasted in ["", "   ", "sk-one two", "sk-one\nsk-two"] {
            let problem =
                save_key(&store, &vault, "key-openai", pasted.to_owned()).expect_err("not a key");
            assert!(!problem.contains("sk-"), "{problem}");
        }
        let problem =
            save_key(&store, &vault, "key-nowhere", KEY.to_owned()).expect_err("no provider");
        assert!(!problem.contains(KEY));
        assert!(vault.kept.lock().expect("the list").is_empty());
    }

    #[test]
    fn an_endpoint_of_the_users_own_is_kept_with_its_key_and_removed_with_it() {
        let place = Place::new("endpoint");
        let vault = Memory::default();
        let added = {
            let store = place.store();
            add_endpoint(
                &store,
                &vault,
                " Mine ",
                "http://192.168.1.20:8080/v1/",
                KEY.to_owned(),
            )
            .expect("added")
        };
        assert_eq!(added.name, "Mine");
        assert_eq!(added.address.text(), "http://192.168.1.20:8080/v1");

        // It is still there when the database is opened again.
        let store = place.store();
        let providers = listed(&store, &vault).expect("listed");
        let mine = providers.last().expect("the endpoint");
        assert_eq!((mine.name.as_str(), mine.has_key), ("Mine", true));
        assert_eq!(mine.endpoint, added.endpoint);
        assert_eq!(mine.id, added.id);
        // Its key is in the vault, and not in the database file.
        assert_eq!(vault.kept.lock().expect("the list").len(), 1);
        let file = std::fs::read(place.folder.join("app.db")).expect("the file");
        assert!(!file
            .windows(KEY.len())
            .any(|window| window == KEY.as_bytes()));

        let removed =
            remove_endpoint(&store, &vault, added.endpoint.expect("a number")).expect("removed");
        assert_eq!(removed, added.id);
        assert_eq!(listed(&store, &vault).expect("listed").len(), KNOWN.len());
        assert!(vault.kept.lock().expect("the list").is_empty());
        assert!(remove_endpoint(&store, &vault, 999).is_err());
    }

    #[test]
    fn an_endpoint_is_refused_without_a_name_a_usable_address_and_a_key() {
        let place = Place::new("endpoint-refused");
        let store = place.store();
        let vault = Memory::default();

        for (name, address, key) in [
            ("", "https://example.com/v1", KEY),
            ("Mine", "example.com/v1", KEY),
            ("Mine", "ftp://example.com/v1", KEY),
            ("Mine", "https://user:secret@example.com/v1", KEY),
            ("Mine", "https://example.com/v1", ""),
            ("OpenAI", "https://example.com/v1", KEY),
            ("Two\nlines", "https://example.com/v1", KEY),
        ] {
            let problem =
                add_endpoint(&store, &vault, name, address, key.to_owned()).expect_err("refused");
            assert!(!problem.contains(KEY), "{problem}");
            assert!(!problem.contains("secret"), "{problem}");
        }
        assert!(store.endpoints().expect("read").is_empty());
        assert!(vault.kept.lock().expect("the list").is_empty());

        // If the key cannot be kept, the endpoint is not kept either.
        vault.broken.store(true, Ordering::SeqCst);
        add_endpoint(
            &store,
            &vault,
            "Mine",
            "https://example.com/v1",
            KEY.to_owned(),
        )
        .expect_err("the keychain failed");
        assert!(store.endpoints().expect("read").is_empty());
    }

    #[test]
    fn the_models_are_exactly_what_the_provider_lists_at_that_moment() {
        let lists = Arc::new(Mutex::new(vec![
            r#"{"data":[{"id":"one"},{"id":"vendor/two:free"}]}"#,
            r#"{"data":[{"id":"three"}]}"#,
            r#"{"data":[]}"#,
        ]));
        let next = Arc::clone(&lists);
        let (address, heads) = pretend(move || {
            let list = next.lock().expect("the lists").remove(0);
            json("200 OK", list)
        });
        let provider = reached(&address, Asking::Bearer);
        let key = Credential::new(KEY.to_owned()).expect("a key");
        let agent = crate::outbound::agent();

        assert_eq!(
            models_of(&agent, &provider, &key).expect("listed"),
            ["one", "vendor/two:free"]
        );
        assert_eq!(
            models_of(&agent, &provider, &key).expect("listed"),
            ["three"]
        );
        assert!(models_of(&agent, &provider, &key)
            .expect("listed")
            .is_empty());

        let heads = heads.lock().expect("the heads");
        assert!(
            heads[0].starts_with("get /v1/models http/1.1"),
            "{}",
            heads[0]
        );
        assert!(heads[0].contains(&format!("authorization: bearer {KEY}")));
    }

    #[test]
    fn anthropic_is_asked_with_its_own_headers() {
        let (address, heads) = pretend(|| json("200 OK", r#"{"data":[{"id":"one"}]}"#));
        let provider = reached(&address, Asking::Anthropic);
        let key = Credential::new(KEY.to_owned()).expect("a key");

        models_of(&crate::outbound::agent(), &provider, &key).expect("listed");

        let heads = heads.lock().expect("the heads");
        assert!(
            heads[0].contains(&format!("x-api-key: {KEY}")),
            "{}",
            heads[0]
        );
        assert!(heads[0].contains("anthropic-version: 2023-06-01"));
        assert!(!heads[0].contains("authorization:"));
    }

    #[test]
    fn a_provider_that_refuses_is_down_or_answers_something_else_says_so_without_the_key() {
        let key = Credential::new(KEY.to_owned()).expect("a key");
        let agent = crate::outbound::agent();

        let (address, _) = pretend(|| {
            json(
                "401 Unauthorized",
                &format!(r#"{{"error":{{"message":"Incorrect API key provided: {KEY}."}}}}"#),
            )
        });
        let refused =
            models_of(&agent, &reached(&address, Asking::Bearer), &key).expect_err("refused");
        assert!(refused.contains("Mine refused (status 401)"), "{refused}");
        assert!(refused.contains("Incorrect API key provided"), "{refused}");
        assert!(!refused.contains(KEY), "{refused}");

        let (address, _) = pretend(|| json("200 OK", r#"{"models":["one"]}"#));
        let other =
            models_of(&agent, &reached(&address, Asking::Bearer), &key).expect_err("not a list");
        assert!(other.contains("not with a list of models"), "{other}");

        let port = {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).expect("a port");
            listener.local_addr().expect("an address").port()
        };
        let down = models_of(
            &agent,
            &reached(&format!("http://127.0.0.1:{port}"), Asking::Bearer),
            &key,
        )
        .expect_err("nothing there");
        assert!(down.contains("Mine did not answer"), "{down}");
        assert!(!down.contains(KEY), "{down}");
    }
}
