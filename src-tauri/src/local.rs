// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! Models that run on the user's own machines (feature F-PROV-4).
//!
//! Ollama and LM Studio each serve the models they hold at an address of
//! their own. The app asks the two usual addresses on this machine, and
//! any address the user typed, which models are there. It asks nothing
//! else of them here, sends them nothing of the user's, and asks no other
//! machine unless the user named it.
//!
//! The servers speak plain HTTP and need no key.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::time::Duration;

use crate::engine::read_reply;
use crate::store::Store;

/// The two programs the app knows how to ask.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Ollama,
    LmStudio,
}

impl Kind {
    pub const ALL: [Kind; 2] = [Kind::Ollama, Kind::LmStudio];

    /// The name the user knows the program by.
    pub fn name(self) -> &'static str {
        match self {
            Kind::Ollama => "Ollama",
            Kind::LmStudio => "LM Studio",
        }
    }

    /// The port the program listens on unless the user changed it.
    pub fn usual_port(self) -> u16 {
        match self {
            Kind::Ollama => 11434,
            Kind::LmStudio => 1234,
        }
    }

    /// Where the program lists its models.
    fn list_path(self) -> &'static str {
        match self {
            Kind::Ollama => "/api/tags",
            Kind::LmStudio => "/v1/models",
        }
    }

    /// The program's usual address on this machine.
    pub fn on_this_machine(self) -> Address {
        Address {
            host: "127.0.0.1".to_owned(),
            port: self.usual_port(),
        }
    }
}

/// Where a server is: a machine and a port, spoken to in plain HTTP.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Address {
    host: String,
    port: u16,
}

const ADDRESS_EXAMPLE: &str = "http://192.168.1.20:11434";

impl Address {
    /// Reads an address as a person types it. It is a machine's name or
    /// number and a port, with `http://` in front or without. Anything
    /// more is refused, so that what is saved is what is asked, and
    /// nothing in it can be taken for a name, a password or a path.
    pub fn parse(text: &str) -> Result<Self, String> {
        let text = text.trim();
        let lower = text.to_ascii_lowercase();
        if lower.starts_with("https://") {
            return Err(format!(
                "The app can only reach a model server by plain http, as Ollama and LM Studio serve it. Write the address like {ADDRESS_EXAMPLE}."
            ));
        }
        let rest = if lower.starts_with("http://") {
            &text["http://".len()..]
        } else {
            text
        };
        let rest = rest.strip_suffix('/').unwrap_or(rest);
        let wrong = || {
            format!(
                "That is not an address the app can use. Write the machine and the port, like {ADDRESS_EXAMPLE}."
            )
        };
        let (host, port) = rest.rsplit_once(':').ok_or_else(wrong)?;
        let plain = !host.is_empty()
            && host.len() <= 253
            && host
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
            && !host.starts_with(['.', '-'])
            && !host.ends_with(['.', '-']);
        let digits =
            !port.is_empty() && port.len() <= 5 && port.bytes().all(|b| b.is_ascii_digit());
        if !plain || !digits {
            return Err(wrong());
        }
        let port: u16 = port.parse().map_err(|_| wrong())?;
        if port == 0 {
            return Err(wrong());
        }
        Ok(Self {
            host: host.to_ascii_lowercase(),
            port,
        })
    }

    /// The address written out in full, always the same way.
    pub fn text(&self) -> String {
        format!("http://{}:{}", self.host, self.port)
    }
}

/// The most of an answer the app reads. A list of models is small.
const MOST_ANSWER: u64 = 1024 * 1024;

/// The most models the app takes from one server, and the longest name.
const MOST_MODELS: usize = 500;
const MOST_NAME: usize = 200;

/// What asking a server came to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Found {
    /// Nothing answers at the address. For a usual address on this
    /// machine that only means the program is not running.
    NotRunning,
    /// The models the server holds, by name, in order. It may hold none.
    Models(Vec<String>),
    /// Something answered, but not as this kind of server does.
    Problem(String),
}

/// The names in a server's list of models. Ollama and LM Studio each
/// write the list their own way.
pub fn models_in(kind: Kind, body: &str) -> Result<Vec<String>, String> {
    let not_a_list = || {
        format!(
            "What answered did not send a list of models the way {} does.",
            kind.name()
        )
    };
    let answer: serde_json::Value = serde_json::from_str(body).map_err(|_| not_a_list())?;
    let (list, field) = match kind {
        Kind::Ollama => (&answer["models"], "name"),
        Kind::LmStudio => (&answer["data"], "id"),
    };
    let list = list.as_array().ok_or_else(not_a_list)?;
    let mut names: Vec<String> = list
        .iter()
        .filter_map(|model| model[field].as_str())
        .filter(|name| {
            !name.is_empty() && name.len() <= MOST_NAME && !name.chars().any(char::is_control)
        })
        .map(str::to_owned)
        .collect();
    names.sort();
    names.dedup();
    names.truncate(MOST_MODELS);
    Ok(names)
}

/// The most places one name is tried at. A name can stand for several:
/// `localhost` is often `::1` first and `127.0.0.1` second, and a server
/// may listen at only one of them.
const MOST_PLACES: usize = 4;

/// Connects to the first of the places that takes the connection.
fn first_that_answers(places: &[SocketAddr], limit: Duration) -> Option<TcpStream> {
    places
        .iter()
        .take(MOST_PLACES)
        .find_map(|place| TcpStream::connect_timeout(place, limit).ok())
}

/// Asks the server at an address for its list of models, waiting no
/// longer than `limit` for each step.
pub fn look(kind: Kind, address: &Address, limit: Duration) -> Found {
    let places = (address.host.as_str(), address.port)
        .to_socket_addrs()
        .map(Iterator::collect::<Vec<_>>)
        .unwrap_or_default();
    let Some(mut stream) = first_that_answers(&places, limit) else {
        return Found::NotRunning;
    };
    let silent = || Found::Problem(format!("{} did not answer in time.", address.text()));
    if stream.set_read_timeout(Some(limit)).is_err()
        || stream.set_write_timeout(Some(limit)).is_err()
    {
        return silent();
    }
    let message = format!(
        "GET {} HTTP/1.1\r\nHost: {}:{}\r\nAccept: application/json\r\nConnection: close\r\n\r\n",
        kind.list_path(),
        address.host,
        address.port
    );
    if stream.write_all(message.as_bytes()).is_err() {
        return silent();
    }
    let mut raw = Vec::new();
    if stream.take(MOST_ANSWER + 1).read_to_end(&mut raw).is_err() {
        return silent();
    }
    if raw.len() as u64 > MOST_ANSWER {
        return Found::Problem(format!(
            "{} sent more than a list of models would be.",
            address.text()
        ));
    }
    match read_reply(&raw) {
        Some((200, body)) => match models_in(kind, &body) {
            Ok(models) => Found::Models(models),
            Err(problem) => Found::Problem(problem),
        },
        Some((status, _)) => Found::Problem(format!(
            "{} answered, but not as {} does (status {status}).",
            address.text(),
            kind.name()
        )),
        None => Found::Problem(format!(
            "{} answered with something that is not HTTP.",
            address.text()
        )),
    }
}

/// Finds out which of the two programs is at an address the user typed,
/// and its models. A problem is the reason neither was found.
pub fn recognise(address: &Address, limit: Duration) -> Result<(Kind, Vec<String>), String> {
    let mut answered = None;
    for kind in Kind::ALL {
        match look(kind, address, limit) {
            Found::Models(models) => return Ok((kind, models)),
            Found::Problem(problem) => answered = Some(problem),
            Found::NotRunning => {}
        }
    }
    Err(match answered {
        Some(_) => format!(
            "Something answers at {}, but it is neither Ollama nor LM Studio.",
            address.text()
        ),
        None => format!(
            "Nothing answers at {}. Check that the server is running, that it accepts connections from other machines, and that the address is right.",
            address.text()
        ),
    })
}

/// A server the user added, as it is kept.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Saved {
    pub id: i64,
    pub kind: Kind,
    pub address: Address,
}

fn failed(error: rusqlite::Error) -> String {
    format!("The app could not use its database: {error}.")
}

impl Kind {
    fn kept_as(self) -> &'static str {
        match self {
            Kind::Ollama => "ollama",
            Kind::LmStudio => "lmstudio",
        }
    }
}

impl Store {
    /// The servers the user added, in the order they were added.
    pub fn servers(&self) -> Result<Vec<Saved>, String> {
        let mut query = self
            .connection
            .prepare("SELECT id, kind, address FROM servers ORDER BY id")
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
        let mut servers = Vec::new();
        for row in rows {
            let (id, kind, address) = row.map_err(failed)?;
            let kind = Kind::ALL
                .into_iter()
                .find(|known| known.kept_as() == kind)
                .ok_or("The app's database names a kind of server this app does not know.")?;
            servers.push(Saved {
                id,
                kind,
                address: Address::parse(&address)?,
            });
        }
        Ok(servers)
    }

    /// Keeps a server the user added. An address is kept once, and the
    /// usual addresses on this machine are looked at anyway.
    pub fn add_server(&self, kind: Kind, address: &Address) -> Result<Saved, String> {
        if Kind::ALL
            .into_iter()
            .any(|known| known.on_this_machine() == *address)
        {
            return Err(format!(
                "The app already looks at {} by itself.",
                address.text()
            ));
        }
        let known = self.servers()?;
        if known.iter().any(|server| server.address == *address) {
            return Err(format!("{} is already in the list.", address.text()));
        }
        self.connection
            .execute(
                "INSERT INTO servers (kind, address) VALUES (?1, ?2)",
                (kind.kept_as(), address.text()),
            )
            .map_err(failed)?;
        Ok(Saved {
            id: self.connection.last_insert_rowid(),
            kind,
            address: address.clone(),
        })
    }

    /// Forgets a server the user added. Forgetting one that is not there
    /// is not an error.
    pub fn remove_server(&self, id: i64) -> Result<(), String> {
        self.connection
            .execute("DELETE FROM servers WHERE id = ?1", [id])
            .map(|_| ())
            .map_err(failed)
    }
}

/// A server as the screen shows it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Server {
    /// The saved server's number, or nothing for a usual address on this
    /// machine, which the user did not add and cannot remove.
    pub id: Option<i64>,
    pub kind: Kind,
    /// The program's name, as the user knows it.
    pub name: &'static str,
    pub address: String,
    /// Whether anything answered at the address.
    pub running: bool,
    /// The models it holds, by name.
    pub models: Vec<String>,
    /// Why its models could not be read, if something answered.
    pub problem: Option<String>,
}

fn shown(id: Option<i64>, kind: Kind, address: &Address, found: Found) -> Server {
    let (running, models, problem) = match found {
        Found::NotRunning => (false, Vec::new(), None),
        Found::Models(models) => (true, models, None),
        Found::Problem(problem) => (true, Vec::new(), Some(problem)),
    };
    Server {
        id,
        kind,
        name: kind.name(),
        address: address.text(),
        running,
        models,
        problem,
    }
}

/// Asks every server for its models: the two usual addresses on this
/// machine first, then the ones the user added. They are asked at the
/// same time, so one that is slow holds up no other.
pub fn survey(saved: &[Saved], limit: Duration) -> Vec<Server> {
    let asked: Vec<(Option<i64>, Kind, Address)> = Kind::ALL
        .into_iter()
        .map(|kind| (None, kind, kind.on_this_machine()))
        .chain(
            saved
                .iter()
                .map(|server| (Some(server.id), server.kind, server.address.clone())),
        )
        .collect();
    survey_of(asked, limit)
}

fn survey_of(asked: Vec<(Option<i64>, Kind, Address)>, limit: Duration) -> Vec<Server> {
    let waiting: Vec<_> = asked
        .into_iter()
        .map(|(id, kind, address)| {
            std::thread::spawn(move || {
                let found = look(kind, &address, limit);
                shown(id, kind, &address, found)
            })
        })
        .collect();
    waiting
        .into_iter()
        .filter_map(|server| server.join().ok())
        .collect()
}

/// Adds the server at an address the user typed: reads the address,
/// finds out which program is there, and only then keeps it. Returns it
/// with its models.
pub fn add(
    typed: &str,
    limit: Duration,
    keep: impl FnOnce(Kind, &Address) -> Result<Saved, String>,
) -> Result<Server, String> {
    let address = Address::parse(typed)?;
    let (kind, models) = recognise(&address, limit)?;
    let saved = keep(kind, &address)?;
    Ok(shown(Some(saved.id), kind, &address, Found::Models(models)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::thread;

    const LIMIT: Duration = Duration::from_secs(5);

    const OLLAMA_LIST: &str = r#"{"models":[
        {"name":"qwen3-coder:30b","model":"qwen3-coder:30b","size":18556700761,"details":{"family":"qwen3"}},
        {"name":"llama4:latest","model":"llama4:latest","size":4661224676}
    ]}"#;
    const LM_STUDIO_LIST: &str = r#"{"object":"list","data":[
        {"id":"google/gemma-4-12b","object":"model","owned_by":"organization_owner"},
        {"id":"text-embedding-nomic-embed-text-v1.5","object":"model"}
    ]}"#;

    /// A server on this machine that answers each path with a status and
    /// a body, as often as it is asked, and says what it was asked.
    fn server(
        answers: &'static [(&'static str, u16, &'static str)],
    ) -> (Address, std::sync::mpsc::Receiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let (asked, was_asked) = std::sync::mpsc::channel();
        thread::spawn(move || {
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
                let request = String::from_utf8_lossy(&request).into_owned();
                let path = request.split(' ').nth(1).unwrap_or("").to_owned();
                let (status, body) = answers
                    .iter()
                    .find(|(known, _, _)| *known == path)
                    .map_or((404, "not found"), |(_, status, body)| (*status, *body));
                let _ = write!(
                    stream,
                    "HTTP/1.1 {status} X\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                if asked.send(request).is_err() {
                    break;
                }
            }
        });
        (
            Address {
                host: "127.0.0.1".to_owned(),
                port,
            },
            was_asked,
        )
    }

    /// An address on this machine where nothing listens.
    fn nowhere() -> Address {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        drop(listener);
        Address {
            host: "127.0.0.1".to_owned(),
            port,
        }
    }

    #[test]
    fn the_models_of_a_running_ollama_are_listed_by_name() {
        let (address, asked) = server(&[("/api/tags", 200, OLLAMA_LIST)]);

        assert_eq!(
            look(Kind::Ollama, &address, LIMIT),
            Found::Models(vec![
                "llama4:latest".to_owned(),
                "qwen3-coder:30b".to_owned()
            ])
        );
        // It was asked for its list and sent nothing else.
        let request = asked.recv().unwrap();
        assert!(
            request.starts_with("GET /api/tags HTTP/1.1\r\n"),
            "{request}"
        );
        assert!(
            !request.to_ascii_lowercase().contains("authorization"),
            "{request}"
        );
        assert!(
            !request.to_ascii_lowercase().contains("cookie"),
            "{request}"
        );
    }

    #[test]
    fn the_models_of_a_running_lm_studio_are_listed_by_name() {
        let (address, asked) = server(&[("/v1/models", 200, LM_STUDIO_LIST)]);

        assert_eq!(
            look(Kind::LmStudio, &address, LIMIT),
            Found::Models(vec![
                "google/gemma-4-12b".to_owned(),
                "text-embedding-nomic-embed-text-v1.5".to_owned()
            ])
        );
        assert!(asked
            .recv()
            .unwrap()
            .starts_with("GET /v1/models HTTP/1.1\r\n"));
    }

    #[test]
    fn a_program_that_is_not_running_is_not_running_and_that_is_not_a_problem() {
        assert_eq!(look(Kind::Ollama, &nowhere(), LIMIT), Found::NotRunning);
        assert_eq!(look(Kind::LmStudio, &nowhere(), LIMIT), Found::NotRunning);
    }

    #[test]
    fn a_name_that_stands_for_several_places_is_tried_at_each_until_one_answers() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let open = listener.local_addr().unwrap();
        // A place where nothing listens: a port that was just given back.
        let closed = TcpListener::bind("127.0.0.1:0")
            .unwrap()
            .local_addr()
            .unwrap();

        let stream = first_that_answers(&[closed, open], LIMIT).expect("the second answers");
        assert_eq!(stream.peer_addr().unwrap(), open);
        assert!(first_that_answers(&[closed], LIMIT).is_none());
        assert!(first_that_answers(&[], LIMIT).is_none());
        // Not without end: a name with very many places is given up on.
        let many = [closed, closed, closed, closed, open];
        assert!(first_that_answers(&many, LIMIT).is_none());
    }

    #[test]
    fn a_server_with_no_models_has_none() {
        let (address, _asked) = server(&[("/api/tags", 200, r#"{"models":[]}"#)]);

        assert_eq!(look(Kind::Ollama, &address, LIMIT), Found::Models(vec![]));
    }

    #[test]
    fn something_else_at_the_address_is_a_problem_that_names_the_address() {
        let (address, _asked) = server(&[
            ("/api/tags", 200, "<html>hello</html>"),
            ("/v1/models", 500, "{}"),
        ]);

        let Found::Problem(why) = look(Kind::Ollama, &address, LIMIT) else {
            panic!("a web page was taken for Ollama");
        };
        assert!(why.contains("Ollama"), "{why}");
        let Found::Problem(why) = look(Kind::LmStudio, &address, LIMIT) else {
            panic!("an error was taken for LM Studio");
        };
        assert!(
            why.contains(&address.text()) && why.contains("500"),
            "{why}"
        );
    }

    #[test]
    fn the_usual_addresses_are_on_this_machine() {
        assert_eq!(
            Kind::Ollama.on_this_machine().text(),
            "http://127.0.0.1:11434"
        );
        assert_eq!(
            Kind::LmStudio.on_this_machine().text(),
            "http://127.0.0.1:1234"
        );
    }

    #[test]
    fn the_kind_at_an_address_the_user_typed_is_found_by_asking() {
        let (ollama, _a) = server(&[("/api/tags", 200, OLLAMA_LIST)]);
        let (lm_studio, _b) = server(&[("/v1/models", 200, LM_STUDIO_LIST)]);
        let (other, _c) = server(&[]);

        assert_eq!(
            recognise(&ollama, LIMIT).map(|(kind, models)| (kind, models.len())),
            Ok((Kind::Ollama, 2))
        );
        assert_eq!(
            recognise(&lm_studio, LIMIT).map(|(kind, models)| (kind, models.len())),
            Ok((Kind::LmStudio, 2))
        );

        let why = recognise(&other, LIMIT).unwrap_err();
        assert!(why.contains("neither Ollama nor LM Studio"), "{why}");
        let why = recognise(&nowhere(), LIMIT).unwrap_err();
        assert!(why.contains("Nothing answers"), "{why}");
    }

    #[test]
    fn a_list_keeps_only_names_that_can_be_names() {
        let long = "x".repeat(MOST_NAME + 1);
        let body = format!(
            r#"{{"models":[{{"name":"b"}},{{"name":""}},{{"name":"a"}},{{"name":"b"}},{{"name":7}},{{"other":"c"}},{{"name":"two\nlines"}},{{"name":"{long}"}}]}}"#
        );

        assert_eq!(
            models_in(Kind::Ollama, &body),
            Ok(vec!["a".to_owned(), "b".to_owned()])
        );
        assert!(models_in(Kind::Ollama, r#"{"data":[]}"#).is_err());
        assert!(models_in(Kind::LmStudio, r#"{"models":[]}"#).is_err());
        assert!(models_in(Kind::LmStudio, "[]").is_err());
    }

    #[test]
    fn an_address_is_a_machine_and_a_port_and_is_written_one_way() {
        for (typed, kept) in [
            ("http://192.168.1.20:11434", "http://192.168.1.20:11434"),
            ("192.168.1.20:11434", "http://192.168.1.20:11434"),
            ("  HTTP://Studio.local:1234/  ", "http://studio.local:1234"),
            ("localhost:11434", "http://localhost:11434"),
        ] {
            assert_eq!(
                Address::parse(typed)
                    .map(|address| address.text())
                    .as_deref(),
                Ok(kept),
                "{typed}"
            );
        }
    }

    #[test]
    fn an_address_with_anything_more_in_it_is_refused() {
        for typed in [
            "",
            "http://",
            "192.168.1.20",
            "http://192.168.1.20",
            "http://192.168.1.20:0",
            "http://192.168.1.20:99999",
            "http://192.168.1.20:11434/v1",
            "http://192.168.1.20:11434?x=1",
            "http://192.168.1.20:11434#x",
            "http://name:password@192.168.1.20:11434",
            "http://name@192.168.1.20:11434",
            "http://[::1]:11434",
            "http://two words:11434",
            "http://-bad.example:11434",
            "ftp://192.168.1.20:11434",
            "file:///etc/passwd",
            "http://192.168.1.20:11434\r\nHost: other",
        ] {
            assert!(Address::parse(typed).is_err(), "{typed:?} was taken");
        }
        let why = Address::parse("https://192.168.1.20:11434").unwrap_err();
        assert!(why.contains("plain http"), "{why}");
    }

    /// The app's database in a folder that is removed when the test ends.
    struct Place(std::path::PathBuf);

    impl Place {
        fn new(name: &str) -> Self {
            let folder =
                std::env::temp_dir().join(format!("local-test-{}-{name}", std::process::id()));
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

    #[test]
    fn a_remote_address_the_user_entered_is_saved_and_its_models_appear_after_a_restart() {
        let place = Place::new("saved");
        let (remote, _asked) = server(&[("/api/tags", 200, OLLAMA_LIST)]);

        // The user types the address. The app finds out what is there.
        let added = {
            let store = place.store();
            add(&remote.text(), LIMIT, |kind, address| {
                store.add_server(kind, address)
            })
            .expect("added")
        };
        assert_eq!(added.kind, Kind::Ollama);
        assert_eq!(added.address, remote.text());
        assert_eq!(added.models, ["llama4:latest", "qwen3-coder:30b"]);

        // The app is started again: the address is still there, and its
        // models are read again.
        let saved = place.store().servers().expect("read");
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].address, remote);
        assert_eq!(Some(saved[0].id), added.id);
        let all = survey_of(
            vec![(Some(saved[0].id), saved[0].kind, saved[0].address.clone())],
            LIMIT,
        );
        assert_eq!(all, [added]);
    }

    #[test]
    fn an_address_where_nothing_is_found_is_not_saved() {
        let place = Place::new("not-saved");
        let store = place.store();
        let (other, _asked) = server(&[]);

        for typed in [nowhere().text(), other.text(), "not an address".to_owned()] {
            assert!(add(&typed, LIMIT, |kind, address| store
                .add_server(kind, address))
            .is_err());
        }
        assert_eq!(store.servers(), Ok(vec![]));
    }

    #[test]
    fn an_address_is_kept_once_and_the_usual_ones_are_not_kept_at_all() {
        let place = Place::new("once");
        let store = place.store();
        let address = Address::parse("http://192.168.1.20:11434").unwrap();
        store.add_server(Kind::Ollama, &address).expect("added");

        let why = store.add_server(Kind::Ollama, &address).unwrap_err();
        assert!(why.contains("already in the list"), "{why}");
        let why = store
            .add_server(Kind::Ollama, &Kind::Ollama.on_this_machine())
            .unwrap_err();
        assert!(why.contains("already looks"), "{why}");
        assert_eq!(store.servers().map(|all| all.len()), Ok(1));
    }

    #[test]
    fn a_removed_server_is_gone_and_removing_it_again_is_not_an_error() {
        let place = Place::new("removed");
        let store = place.store();
        let first = store
            .add_server(Kind::Ollama, &Address::parse("10.0.0.5:11434").unwrap())
            .expect("first");
        let second = store
            .add_server(Kind::LmStudio, &Address::parse("10.0.0.6:1234").unwrap())
            .expect("second");

        store.remove_server(first.id).expect("removed");
        assert_eq!(place.store().servers(), Ok(vec![second]));
        assert_eq!(store.remove_server(first.id), Ok(()));
    }

    #[test]
    fn every_server_is_asked_and_one_that_is_down_does_not_hide_the_others() {
        let (ollama, _a) = server(&[("/api/tags", 200, OLLAMA_LIST)]);
        let (broken, _b) = server(&[("/v1/models", 200, "nonsense")]);

        let all = survey_of(
            vec![
                (None, Kind::Ollama, ollama.clone()),
                (None, Kind::LmStudio, nowhere()),
                (Some(7), Kind::LmStudio, broken.clone()),
            ],
            LIMIT,
        );

        assert_eq!(all.len(), 3);
        assert_eq!(
            (all[0].running, all[0].models.len(), &all[0].problem),
            (true, 2, &None)
        );
        assert_eq!(all[0].name, "Ollama");
        assert_eq!(
            (all[1].running, all[1].models.len(), &all[1].problem),
            (false, 0, &None)
        );
        assert_eq!(all[2].id, Some(7));
        assert!(all[2].running && all[2].models.is_empty());
        assert!(all[2]
            .problem
            .as_deref()
            .is_some_and(|why| why.contains("LM Studio")));
    }

    #[test]
    fn the_survey_starts_with_the_two_usual_addresses_on_this_machine() {
        // Asked with a short limit: whether anything is running there on
        // the machine the tests run on is not this test's business.
        let all = survey(&[], Duration::from_millis(300));

        let places: Vec<_> = all
            .iter()
            .map(|server| (server.id, server.address.as_str()))
            .collect();
        assert_eq!(
            places,
            [
                (None, "http://127.0.0.1:11434"),
                (None, "http://127.0.0.1:1234")
            ]
        );
    }

    #[test]
    fn a_server_is_sent_to_the_screen_with_its_kind_in_small_letters() {
        let sent = serde_json::to_value(shown(
            Some(3),
            Kind::LmStudio,
            &Address::parse("10.0.0.6:1234").unwrap(),
            Found::Models(vec!["m".to_owned()]),
        ))
        .unwrap();

        assert_eq!(
            sent,
            serde_json::json!({
                "id": 3, "kind": "lmstudio", "name": "LM Studio",
                "address": "http://10.0.0.6:1234", "running": true,
                "models": ["m"], "problem": null
            })
        );
    }
}
