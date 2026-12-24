// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! A key reaches a provider without entering the engine (feature
//! F-PROV-1, decisions D60 and D67). These tests run the real engine, the
//! app's own listener and a pretend provider that refuses any request
//! without the key.

use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, Shutdown, TcpListener};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, sleep};
use std::time::{Duration, Instant};

use app_lib::engine::{AgentSetting, Engine, EngineSettings, LocalProvider};
use app_lib::outbound::{Keys, Outbound, Upstream};
use app_lib::relay::Relay;
use app_lib::secrets::Credential;

/// The app's own program, which is also the engine's supervisor.
const APP: &str = env!("CARGO_BIN_EXE_app");

/// Stands for a user's key. It is not a secret.
const KEY: &str = "sk-stand-in-0123456789-not-a-real-key";

/// What the pretend provider's model says.
const REPLY: &str = "hello from the pretend provider";

static COUNTER: AtomicU32 = AtomicU32::new(0);

fn scratch_folder(name: &str) -> PathBuf {
    let folder = std::env::temp_dir().join(format!(
        "keys-test-{}-{}-{name}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    fs::create_dir_all(&folder).expect("a scratch folder can be made");
    folder
}

fn engine_program() -> PathBuf {
    let name = if cfg!(windows) {
        "opencode.exe"
    } else {
        "opencode"
    };
    Path::new(APP)
        .parent()
        .expect("the app is in a folder")
        .join(name)
}

/// What the pretend provider counted.
#[derive(Default)]
struct Counted {
    /// Requests that carried the key.
    answered: u32,
    /// Requests that did not.
    refused: u32,
    /// Whether any request carried anything else in the key's place.
    other_keys: Vec<String>,
}

/// A pretend OpenAI-compatible provider. With the key it answers a chat
/// request as a stream; without it, it refuses as providers do.
fn pretend_provider() -> (Upstream, Arc<Mutex<Counted>>) {
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).expect("a port");
    let port = listener.local_addr().expect("an address").port();
    let counted = Arc::new(Mutex::new(Counted::default()));
    let counting = Arc::clone(&counted);
    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else { break };
            let counting = Arc::clone(&counting);
            thread::spawn(move || {
                let mut reader = BufReader::new(stream.try_clone().expect("a second handle"));
                let mut first = String::new();
                if reader.read_line(&mut first).unwrap_or(0) == 0 {
                    return;
                }
                let (mut length, mut bearer) = (0usize, String::new());
                loop {
                    let mut line = String::new();
                    if reader.read_line(&mut line).unwrap_or(0) == 0 || line.trim().is_empty() {
                        break;
                    }
                    let Some((name, value)) = line.trim_end().split_once(':') else {
                        continue;
                    };
                    match name.to_ascii_lowercase().as_str() {
                        "content-length" => length = value.trim().parse().unwrap_or(0),
                        "authorization" => bearer = value.trim().to_owned(),
                        _ => {}
                    }
                }
                let mut body = vec![0; length];
                let _ = reader.read_exact(&mut body);

                if bearer != format!("Bearer {KEY}") {
                    let mut counted = counting.lock().expect("the count");
                    counted.refused += 1;
                    counted.other_keys.push(bearer);
                    let refusal = r#"{"error":{"message":"Incorrect API key provided."}}"#;
                    let _ = write!(
                        stream,
                        "HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\n\
                         Content-Length: {}\r\n\r\n{refusal}",
                        refusal.len()
                    );
                    let _ = stream.shutdown(Shutdown::Both);
                    return;
                }
                counting.lock().expect("the count").answered += 1;
                let chunk = |rest: &str| {
                    format!(
                        "data: {{\"id\":\"chatcmpl-pretend\",\"object\":\"chat.completion.chunk\",\
                         \"created\":1,\"model\":\"alpha\",{rest}}}\n\n"
                    )
                };
                let _ = stream.write_all(
                    b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\
                      Cache-Control: no-cache\r\nConnection: close\r\n\r\n",
                );
                for text in [
                    chunk(&format!(
                        "\"choices\":[{{\"index\":0,\"delta\":{{\"role\":\"assistant\",\"content\":\"{REPLY}\"}}}}]"
                    )),
                    chunk("\"choices\":[{\"index\":0,\"delta\":{},\"finish_reason\":\"stop\"}]"),
                    chunk(
                        "\"choices\":[],\"usage\":{\"prompt_tokens\":3,\"completion_tokens\":5,\"total_tokens\":8}",
                    ),
                    "data: [DONE]\n\n".to_owned(),
                ] {
                    let _ = stream.write_all(text.as_bytes());
                    let _ = stream.flush();
                }
                let _ = stream.shutdown(Shutdown::Both);
            });
        }
    });
    (
        Upstream::parse(&format!("http://127.0.0.1:{port}/v1")).expect("an address"),
        counted,
    )
}

/// Settings like the app's own for one agent on a provider with a key:
/// the provider's address is the app's listener, its key the pass.
fn settings(folder: &Path, outbound: &Outbound) -> EngineSettings {
    EngineSettings {
        supervisor: PathBuf::from(APP),
        program: engine_program(),
        home: folder.join("engine"),
        pretend_user_home: Some(folder.join("user")),
        agents: vec![AgentSetting {
            name: "first".to_owned(),
            model: "key-pretend/alpha".to_owned(),
        }],
        test_provider: None,
        local_providers: vec![LocalProvider {
            id: "key-pretend".to_owned(),
            name: "Pretend".to_owned(),
            base: outbound.address_of("key-pretend"),
            models: vec!["alpha".to_owned()],
            pass: Some(outbound.pass().to_owned()),
        }],
        fetch_catalogue: false,
        instructions: Vec::new(),
        test_models: Vec::new(),
    }
}

fn rest_of(relay: &Relay, id: u64) -> String {
    let mut body = Vec::new();
    loop {
        let piece = relay.read(id).expect("the reply is read");
        if piece.is_empty() {
            return String::from_utf8_lossy(&body).into_owned();
        }
        body.extend_from_slice(&piece);
    }
}

/// Sends one prompt to the engine and returns the session's messages once
/// `until` is true of them, or as they are when the time is up.
fn prompt_and_wait(engine: &Engine, until: impl Fn(&str) -> bool) -> String {
    let (port, password) = engine.access();
    let relay = Relay::default();
    let ask = |method: &str, path: &str, body: Option<&str>| {
        let opened = relay
            .open(port, &password, method, path, body)
            .expect("the engine answers");
        rest_of(&relay, opened.id)
    };
    let session = ask("POST", "/api/session", Some(r#"{"agent":"first"}"#));
    let id = serde_json::from_str::<serde_json::Value>(&session).expect("JSON")["data"]["id"]
        .as_str()
        .expect("the session has a name")
        .to_owned();
    ask(
        "POST",
        &format!("/api/session/{id}/prompt"),
        Some(r#"{"text":"Say hello."}"#),
    );
    let limit = Instant::now() + Duration::from_secs(90);
    loop {
        let messages = ask("GET", &format!("/api/session/{id}/message"), None);
        if until(&messages) || Instant::now() > limit {
            return messages;
        }
        sleep(Duration::from_millis(200));
    }
}

/// Every file under a folder that holds a text, by path.
fn files_holding(folder: &Path, text: &str) -> Vec<PathBuf> {
    let mut found = Vec::new();
    let mut waiting = vec![folder.to_path_buf()];
    let mut looked_at = 0;
    while let Some(next) = waiting.pop() {
        for entry in fs::read_dir(&next).expect("the folder is listed").flatten() {
            let path = entry.path();
            if path.is_dir() {
                waiting.push(path);
            } else if let Ok(bytes) = fs::read(&path) {
                looked_at += 1;
                if bytes
                    .windows(text.len())
                    .any(|window| window == text.as_bytes())
                {
                    found.push(path);
                }
            }
        }
    }
    assert!(looked_at > 3, "the engine's files were looked at");
    found
}

fn keys_with(key: Option<&'static str>) -> Keys {
    Arc::new(move |_| key.map(|key| Credential::new(key.to_owned())).transpose())
}

#[test]
fn a_prompt_is_answered_with_the_users_key_and_no_file_holds_the_key() {
    let folder = scratch_folder("answered");
    let (upstream, counted) = pretend_provider();
    let outbound = Outbound::start(keys_with(Some(KEY))).expect("the app listens");
    outbound.set_routes([("key-pretend".to_owned(), upstream)]);
    let settings = settings(&folder, &outbound);
    let mut engine = Engine::start(&settings).expect("the engine starts");

    let messages = prompt_and_wait(&engine, |messages| messages.contains(REPLY));

    assert!(messages.contains(REPLY), "{messages}");
    {
        let counted = counted.lock().expect("the count");
        assert!(counted.answered > 0);
        assert_eq!(counted.refused, 0, "{:?}", counted.other_keys);
    }
    // The key is in nothing the engine said.
    assert!(!messages.contains(KEY));
    engine.stop();

    // The spec's test for F-PROV-1: no file under the data folder holds
    // the key. Everything the engine keeps is under `folder`: its
    // settings, its database, its logs.
    assert_eq!(files_holding(&folder, KEY), Vec::<PathBuf>::new());
    // What the engine was given in its place is the pass, in its settings.
    let holding_the_pass = files_holding(&folder, outbound.pass());
    assert!(
        holding_the_pass
            .iter()
            .any(|path| path.ends_with("opencode.json")),
        "{holding_the_pass:?}"
    );
    fs::remove_dir_all(&folder).ok();
}

#[test]
fn with_no_key_saved_the_provider_is_never_reached_and_the_turn_says_why() {
    let folder = scratch_folder("no-key");
    let (upstream, counted) = pretend_provider();
    let outbound = Outbound::start(keys_with(None)).expect("the app listens");
    outbound.set_routes([("key-pretend".to_owned(), upstream)]);
    let mut engine = Engine::start(&settings(&folder, &outbound)).expect("the engine starts");

    let messages = prompt_and_wait(&engine, |messages| messages.contains("No key is saved"));

    assert!(messages.contains("No key is saved"), "{messages}");
    assert!(!messages.contains(REPLY));
    let counted = counted.lock().expect("the count");
    assert_eq!((counted.answered, counted.refused), (0, 0));
    engine.stop();
    fs::remove_dir_all(&folder).ok();
}

#[test]
fn a_wrong_key_is_refused_by_the_provider_and_the_pass_never_leaves_the_machine() {
    let folder = scratch_folder("wrong-key");
    let (upstream, counted) = pretend_provider();
    let outbound = Outbound::start(keys_with(Some("sk-not-the-key"))).expect("the app listens");
    outbound.set_routes([("key-pretend".to_owned(), upstream)]);
    let mut engine = Engine::start(&settings(&folder, &outbound)).expect("the engine starts");

    let messages = prompt_and_wait(&engine, |messages| {
        messages.contains("Incorrect API key provided.")
    });

    assert!(
        messages.contains("Incorrect API key provided."),
        "{messages}"
    );
    let counted = counted.lock().expect("the count");
    assert_eq!(counted.answered, 0);
    assert!(counted.refused > 0);
    // What the provider was sent was the saved key, never the pass.
    for sent in &counted.other_keys {
        assert_eq!(sent, "Bearer sk-not-the-key");
        assert!(!sent.contains(outbound.pass()));
    }
    engine.stop();
    fs::remove_dir_all(&folder).ok();
}
