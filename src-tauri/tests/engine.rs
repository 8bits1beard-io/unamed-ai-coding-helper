// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! Starts the real engine the way the app does and checks that it answers,
//! stays on this machine, keeps to its own folders, and is gone afterwards
//! (feature F-ENG-1, task T0.2-02).
//!
//! The engine is the program that the build put beside the app's own.

use std::fs;
use std::io::{Read, Write};
use std::net::{TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU32, Ordering};
use std::thread::sleep;
use std::time::{Duration, Instant};

use app_lib::engine::{
    free_port, request, start_supervisor, stop_supervisor, wait_until_it_answers, Engine,
    EngineSettings, Secret, ENGINE_SETTINGS, ENGINE_VERSION,
};
use app_lib::relay::Relay;

/// The app's own program, which also acts as the engine's supervisor.
const APP: &str = env!("CARGO_BIN_EXE_app");

static COUNTER: AtomicU32 = AtomicU32::new(0);

/// A new empty folder for one test.
fn scratch_folder(name: &str) -> PathBuf {
    let folder = std::env::temp_dir().join(format!(
        "engine-test-{}-{}-{name}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    fs::create_dir_all(&folder).expect("a scratch folder can be made");
    folder
}

/// The engine, where the build put it: beside the app's own program.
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

/// Settings like the app's own, with every folder inside `folder`.
fn settings(folder: &Path) -> EngineSettings {
    EngineSettings {
        supervisor: PathBuf::from(APP),
        program: engine_program(),
        home: folder.join("engine"),
        pretend_user_home: Some(folder.join("user")),
        agents: Vec::new(),
        test_provider: None,
        local_providers: Vec::new(),
        fetch_catalogue: false,
        instructions: Vec::new(),
        test_models: Vec::new(),
    }
}

fn process_number(engine: &Engine) -> u32 {
    let (status, body) = engine.get("/api/info").expect("the engine answers");
    assert_eq!(status, 200);
    let info: serde_json::Value = serde_json::from_str(&body).expect("the answer is JSON");
    u32::try_from(
        info["pid"]
            .as_u64()
            .expect("the answer has a process number"),
    )
    .expect("a process number fits")
}

/// Whether the operating system still has a process with this number.
fn is_running(process: u32) -> bool {
    if cfg!(windows) {
        let output = Command::new("tasklist")
            .args(["/FI", &format!("PID eq {process}"), "/NH", "/FO", "CSV"])
            .output()
            .expect("tasklist runs");
        String::from_utf8_lossy(&output.stdout).contains(&format!("\"{process}\""))
    } else {
        Command::new("kill")
            .args(["-0", &process.to_string()])
            .output()
            .expect("kill runs")
            .status
            .success()
    }
}

fn accepts_connections(port: u16) -> bool {
    TcpStream::connect_timeout(
        &format!("127.0.0.1:{port}").parse().expect("an address"),
        Duration::from_secs(2),
    )
    .is_ok()
}

/// Waits up to ten seconds for the engine to be gone, and says whether it is.
fn is_gone(process: u32, port: u16) -> bool {
    let limit = Instant::now() + Duration::from_secs(10);
    loop {
        if !is_running(process) && !accepts_connections(port) {
            return true;
        }
        if Instant::now() > limit {
            return false;
        }
        sleep(Duration::from_millis(100));
    }
}

#[test]
fn started_by_the_backend_the_engine_answers_and_reports_the_pinned_version() {
    let folder = scratch_folder("answers");
    let mut engine = Engine::start(&settings(&folder)).expect("the engine starts");

    assert_eq!(ENGINE_VERSION, "2.6.6");
    assert_eq!(engine.version(), ENGINE_VERSION);

    engine.stop();
    fs::remove_dir_all(&folder).ok();
}

#[test]
fn the_engine_starts_with_the_apps_own_rules_whatever_was_there_before() {
    // Spec rule "Safe by default". A settings file left behind that allows
    // everything must not survive a start.
    let folder = scratch_folder("rules");
    let file = settings(&folder)
        .home
        .join("config")
        .join("opencode")
        .join("opencode.json");
    fs::create_dir_all(file.parent().expect("the file is in a folder")).expect("folder");
    fs::write(
        &file,
        r#"{"permissions":[{"action":"*","resource":"*","effect":"allow"}]}"#,
    )
    .expect("the old file is written");

    let mut engine = Engine::start(&settings(&folder)).expect("the engine starts");
    let written = fs::read_to_string(&file).expect("the settings file is there");
    engine.stop();

    assert_eq!(written, ENGINE_SETTINGS);
    assert!(!written.contains("allow"));
    fs::remove_dir_all(&folder).ok();
}

#[test]
fn the_engine_lists_each_agent_with_its_own_instructions_and_model() {
    // T0.5-01: agents as the database gives them. One has a model and
    // one has none yet; each has its own instructions.
    let folder = scratch_folder("stored-agents");
    let mut settings = settings(&folder);
    settings.agents = vec![
        app_lib::engine::AgentSetting {
            name: "agent-1".to_owned(),
            model: "maker/model-one".to_owned(),
        },
        app_lib::engine::AgentSetting {
            name: "agent-2".to_owned(),
            model: String::new(),
        },
    ];
    settings.instructions = vec![
        (
            "agent-1".to_owned(),
            "You are the planner. Plan.".to_owned(),
        ),
        ("agent-2".to_owned(), "You are the coder. Code.".to_owned()),
    ];

    let mut engine = Engine::start(&settings).expect("the engine starts");
    let (port, password) = engine.access();
    // The engine reads its agents when it is first asked, which takes a
    // moment: its first answer can be an empty list.
    let until = std::time::Instant::now() + Duration::from_secs(30);
    let (status, body) = loop {
        let (status, body) = request(port, &password, "/api/agent").expect("the engine answers");
        if body.contains("agent-1") || std::time::Instant::now() >= until {
            break (status, body);
        }
        std::thread::sleep(Duration::from_millis(250));
    };
    engine.stop();

    assert_eq!(status, 200, "{body}");
    let listed: serde_json::Value = serde_json::from_str(&body).expect("JSON");
    let agents = listed["data"].as_array().expect("a list of agents");
    let find = |name: &str| {
        agents
            .iter()
            .find(|agent| agent["id"] == name || agent["name"] == name)
            .unwrap_or_else(|| panic!("the engine does not list {name}: {body}"))
    };
    let (one, two) = (find("agent-1"), find("agent-2"));
    assert_eq!(one["system"], "You are the planner. Plan.");
    assert_eq!(two["system"], "You are the coder. Code.");
    assert!(one["model"].to_string().contains("model-one"), "{one}");
    assert!(two["model"].is_null(), "{two}");
    // The engine lists its own rules first and the app's after them, and
    // a later rule wins (decision D45 shows a command asked about and
    // not run). So for each agent the app's rule, ask about everything,
    // must come after every rule that lets something through.
    let ask = serde_json::json!({"action": "*", "resource": "*", "effect": "ask"});
    for agent in [one, two] {
        let rules = agent["permissions"].as_array().expect("rules");
        let last_allow = rules.iter().rposition(|rule| rule["effect"] == "allow");
        let last_ask = rules
            .iter()
            .rposition(|rule| *rule == ask)
            .unwrap_or_else(|| panic!("no rule to ask about everything: {agent}"));
        assert!(last_allow.is_none_or(|allow| allow < last_ask), "{agent}");
    }

    fs::remove_dir_all(&folder).ok();
}

/// Two agents on two models, as the app itself had in stage 0.2. A
/// project's agents are in the database now; the engine is still started
/// with agents written this way.
fn app_agents() -> Vec<app_lib::engine::AgentSetting> {
    [("first", "maker/model-one"), ("second", "maker/model-two")]
        .into_iter()
        .map(|(name, model)| app_lib::engine::AgentSetting {
            name: name.to_owned(),
            model: model.to_owned(),
        })
        .collect()
}

#[test]
fn the_engine_starts_with_the_apps_two_agents_each_told_to_ask() {
    // Build plan stage 0.2, fourth point. The agents are the ones the app
    // itself uses; no sign-in is needed for the engine to start with them.
    let folder = scratch_folder("agents");
    let mut settings = settings(&folder);
    settings.agents = app_agents();
    let file = settings
        .home
        .join("config")
        .join("opencode")
        .join("opencode.json");

    let mut engine = Engine::start(&settings).expect("the engine starts");
    let written = fs::read_to_string(&file).expect("the settings file is there");
    engine.stop();

    let agents = app_agents();
    assert_eq!(agents.len(), 2);
    assert_ne!(agents[0].name, agents[1].name);
    assert_ne!(agents[0].model, agents[1].model);
    for agent in &agents {
        assert!(written.contains(&format!("\"{}\"", agent.name)));
        assert!(written.contains(&format!("\"{}\"", agent.model)));
    }
    assert_eq!(written.matches("\"ask\"").count(), 3);
    assert!(!written.contains("allow"));
    fs::remove_dir_all(&folder).ok();
}

#[test]
fn after_the_backend_stops_the_engine_no_engine_process_is_left() {
    let folder = scratch_folder("stops");
    let mut engine = Engine::start(&settings(&folder)).expect("the engine starts");
    let (process, port) = (process_number(&engine), engine.port());
    assert!(is_running(process));

    engine.stop();

    assert!(is_gone(process, port), "the engine is still there");
    fs::remove_dir_all(&folder).ok();
}

#[test]
fn dropping_the_engine_stops_it_too() {
    let folder = scratch_folder("drops");
    let engine = Engine::start(&settings(&folder)).expect("the engine starts");
    let (process, port) = (process_number(&engine), engine.port());

    drop(engine);

    assert!(is_gone(process, port), "the engine is still there");
    fs::remove_dir_all(&folder).ok();
}

/// When the app ends without warning, the operating system closes the line
/// the app holds to the supervisor. Nothing else happens: no message is
/// sent and nobody waits. This test does exactly that and nothing more.
#[test]
fn after_the_backend_ends_abruptly_no_engine_process_is_left() {
    let folder = scratch_folder("abrupt");
    let settings = settings(&folder);
    let port = free_port().expect("a free port");

    let (mut supervisor, password) =
        start_supervisor(&settings, port).expect("the supervisor starts");
    let version =
        wait_until_it_answers(port, &password, &mut supervisor).expect("the engine answers");
    assert_eq!(version, ENGINE_VERSION);
    let (status, body) = request(port, &password, "/api/info").expect("the engine answers");
    assert_eq!(status, 200);
    let info: serde_json::Value = serde_json::from_str(&body).expect("JSON");
    let process = u32::try_from(info["pid"].as_u64().expect("a process number")).expect("fits");
    assert!(is_running(process));

    // The app is gone: its end of the line closes.
    drop(supervisor.stdin.take());

    assert!(is_gone(process, port), "the engine is still there");
    assert!(
        supervisor.wait().expect("the supervisor ends").success(),
        "the supervisor ended badly"
    );
    fs::remove_dir_all(&folder).ok();
}

#[test]
fn the_engine_listens_on_this_machines_own_address_only() {
    let folder = scratch_folder("listens");
    let mut engine = Engine::start(&settings(&folder)).expect("the engine starts");
    let port = engine.port();

    let (_, body) = engine.get("/api/info").expect("the engine answers");
    let info: serde_json::Value = serde_json::from_str(&body).expect("JSON");
    assert_eq!(
        info["urls"],
        serde_json::json!([format!("http://127.0.0.1:{port}")])
    );

    // The address other machines would use to reach this one. Asking for a
    // route sends nothing. With no network there is no such address.
    let outside = UdpSocket::bind("0.0.0.0:0")
        .and_then(|socket| socket.connect("192.0.2.1:9").and(socket.local_addr()))
        .map(|address| address.ip())
        .ok()
        .filter(|ip| !ip.is_loopback() && !ip.is_unspecified());
    if let Some(ip) = outside {
        let reached = TcpStream::connect_timeout(&(ip, port).into(), Duration::from_secs(2));
        assert!(reached.is_err(), "the engine answers on {ip}");
    }

    engine.stop();
    fs::remove_dir_all(&folder).ok();
}

#[test]
fn the_users_own_folders_are_not_read_or_written() {
    let folder = scratch_folder("folders");
    let settings = settings(&folder);
    let user = settings.pretend_user_home.clone().expect("a user folder");

    let mut engine = Engine::start(&settings).expect("the engine starts");
    let (status, _) = engine.get("/api/session").expect("the engine answers");
    assert_eq!(status, 200);
    engine.stop();

    // The engine was told this empty folder is the user's home. Had it
    // looked for the user's own OpenCode files, it would have made its
    // folders here.
    let left: Vec<_> = fs::read_dir(&user)
        .expect("the user folder is there")
        .map(|entry| entry.expect("an entry").file_name())
        .collect();
    assert!(
        left.is_empty(),
        "the engine wrote {left:?} in the user's home"
    );

    // Its files are in the app's own engine folder instead.
    assert!(settings.home.join("data").join("opencode").is_dir());
    fs::remove_dir_all(&folder).ok();
}

/// The stand-in for an engine of another version is the real engine, held
/// against a pinned version it does not have. To the app the two cases are
/// the same: the version reported is not the version required.
#[test]
fn an_engine_that_reports_another_version_is_refused_and_stopped() {
    let folder = scratch_folder("version");
    let port = free_port().expect("a free port");

    let problem = Engine::start_expecting(&settings(&folder), port, "9.9.9")
        .expect_err("the engine has another version");

    // The message names both versions.
    assert!(problem.contains("9.9.9"), "{problem}");
    assert!(problem.contains(ENGINE_VERSION), "{problem}");
    // No engine is handed back, so no session can start, and it is gone.
    let limit = Instant::now() + Duration::from_secs(10);
    while accepts_connections(port) && Instant::now() < limit {
        sleep(Duration::from_millis(100));
    }
    assert!(!accepts_connections(port), "the engine is still there");
    fs::remove_dir_all(&folder).ok();
}

#[test]
fn the_pinned_engine_is_accepted() {
    let folder = scratch_folder("pinned");
    let port = free_port().expect("a free port");

    let mut engine = Engine::start_expecting(&settings(&folder), port, ENGINE_VERSION)
        .expect("the pinned engine is accepted");
    assert_eq!(engine.port(), port);

    engine.stop();
    fs::remove_dir_all(&folder).ok();
}

/// The first line of the engine's answer to a request sent with no password.
fn status_line_without_a_password(port: u16, path: &str) -> String {
    let mut stream = TcpStream::connect(("127.0.0.1", port)).expect("the engine is there");
    stream
        .set_read_timeout(Some(Duration::from_secs(10)))
        .expect("a time limit");
    write!(
        stream,
        "GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n"
    )
    .expect("the request is sent");
    let mut answer = String::new();
    stream.read_to_string(&mut answer).ok();
    answer.lines().next().unwrap_or_default().to_owned()
}

#[test]
fn a_request_without_the_password_or_with_a_wrong_one_is_refused() {
    let folder = scratch_folder("refuses");
    let mut engine = Engine::start(&settings(&folder)).expect("the engine starts");
    let port = engine.port();

    for path in ["/api/info", "/api/session", "/api/config"] {
        let (with_it, _) = engine.get(path).expect("the engine answers");
        assert_eq!(with_it, 200, "{path}");

        let without = status_line_without_a_password(port, path);
        assert!(without.contains(" 401 "), "{path}: {without}");

        let wrong = Secret::new("not-the-password".to_owned());
        let (status, body) = request(port, &wrong, path).expect("the engine answers");
        assert_eq!(status, 401, "{path}");
        assert!(!body.contains("not-the-password"));
    }

    engine.stop();
    fs::remove_dir_all(&folder).ok();
}

/// Every file under a folder, however deep.
fn files_under(folder: &Path, found: &mut Vec<PathBuf>) {
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = entry.path();
        if path.is_dir() {
            files_under(&path, found);
        } else {
            found.push(path);
        }
    }
}

/// A full start, one request and a stop. Afterwards the password is in no
/// file under the app's folders. While the engine ran, it was not in the
/// environment or on the command line of the engine or the supervisor,
/// where another program of the same user could read it.
#[test]
fn the_password_is_written_nowhere_and_shown_to_no_other_program() {
    let folder = scratch_folder("private");
    let settings = settings(&folder);
    let port = free_port().expect("a free port");

    let (mut supervisor, password) =
        start_supervisor(&settings, port).expect("the supervisor starts");
    wait_until_it_answers(port, &password, &mut supervisor).expect("the engine answers");
    let (status, body) = request(port, &password, "/api/info").expect("the engine answers");
    assert_eq!(status, 200);
    assert!(
        !password.is_in(body.as_bytes()),
        "the engine's answer holds it"
    );

    // What the operating system shows other programs about the two
    // processes: their command lines and their environments. Only on
    // systems with `ps`, and only where it is allowed to look.
    if cfg!(unix) {
        let info: serde_json::Value = serde_json::from_str(&body).expect("JSON");
        let engine = info["pid"].as_u64().expect("a process number").to_string();
        let both = format!("{engine},{}", supervisor.id());
        let shown = Command::new("ps")
            .args(["eww", "-o", "pid=,command=", "-p", &both])
            .output()
            .ok()
            .filter(|shown| shown.status.success());
        // A sandbox on a developer's machine may forbid `ps`. The GitHub
        // runs do not, and there this part must not be skipped.
        if std::env::var_os("CI").is_some() {
            assert!(shown.is_some(), "ps could not look at the engine");
        }
        if let Some(shown) = shown {
            let text = String::from_utf8_lossy(&shown.stdout);
            assert!(text.contains(&engine), "ps did not show the engine");
            assert!(
                !password.is_in(&shown.stdout),
                "another program can read it"
            );
            assert!(!text.contains("OPENCODE_SERVER_PASSWORD"));
        }
    }

    stop_supervisor(&mut supervisor);

    let mut files = Vec::new();
    files_under(&folder, &mut files);
    // The engine's data and its log are among them.
    assert!(files.iter().any(|file| file.ends_with("opencode.db")));
    assert!(files.iter().any(|file| file.ends_with("opencode.log")));
    for file in &files {
        let content = fs::read(file).expect("the file can be read");
        assert!(!password.is_in(&content), "it is in {}", file.display());
    }
    fs::remove_dir_all(&folder).ok();
}

#[test]
fn every_start_has_a_new_password_and_the_old_one_stops_working() {
    let folder = scratch_folder("fresh");
    let settings = settings(&folder);

    let port = free_port().expect("a free port");
    let (mut first, old) = start_supervisor(&settings, port).expect("the supervisor starts");
    wait_until_it_answers(port, &old, &mut first).expect("the engine answers");
    stop_supervisor(&mut first);

    let port = free_port().expect("a free port");
    let (mut second, new) = start_supervisor(&settings, port).expect("the supervisor starts");
    wait_until_it_answers(port, &new, &mut second).expect("the engine answers");

    let (status, _) = request(port, &old, "/api/info").expect("the engine answers");
    assert_eq!(status, 401, "the old password still works");
    let (status, _) = request(port, &new, "/api/info").expect("the engine answers");
    assert_eq!(status, 200);

    stop_supervisor(&mut second);
    fs::remove_dir_all(&folder).ok();
}

/// Stops a process from outside, the way a crash or the user would.
fn end_by_force(process: u32) {
    let ended = if cfg!(windows) {
        Command::new("taskkill")
            .args(["/F", "/PID", &process.to_string()])
            .output()
    } else {
        Command::new("kill")
            .args(["-9", &process.to_string()])
            .output()
    };
    assert!(ended.expect("the command runs").status.success());
}

#[test]
fn the_backend_notices_when_the_engine_ends_by_itself() {
    let folder = scratch_folder("dies");
    let mut engine = Engine::start(&settings(&folder)).expect("the engine starts");
    assert!(!engine.has_stopped());

    end_by_force(process_number(&engine));

    let limit = Instant::now() + Duration::from_secs(10);
    while !engine.has_stopped() && Instant::now() < limit {
        sleep(Duration::from_millis(50));
    }
    assert!(engine.has_stopped(), "the backend still thinks it runs");
    // It stays that way, and stopping it afterwards is harmless.
    assert!(engine.has_stopped());
    engine.stop();
    fs::remove_dir_all(&folder).ok();
}

#[test]
fn a_missing_engine_is_reported_at_once_and_plainly() {
    let folder = scratch_folder("missing");
    let mut settings = settings(&folder);
    settings.program = folder.join("no-such-engine");

    let started = Instant::now();
    let problem = Engine::start(&settings).expect_err("there is no engine to start");

    assert!(problem.contains("no-such-engine"), "{problem}");
    assert!(started.elapsed() < Duration::from_secs(10));
    fs::remove_dir_all(&folder).ok();
}

/// Reads a relayed reply to its end and returns its body as text.
fn rest_of(relay: &Relay, id: u64) -> String {
    let mut body = Vec::new();
    loop {
        let piece = relay.read(id).expect("the reply is read");
        if piece.is_empty() {
            return String::from_utf8(body).expect("the engine answers in text");
        }
        body.extend_from_slice(&piece);
    }
}

#[test]
fn a_request_from_the_interface_is_relayed_with_the_password_added() {
    let folder = scratch_folder("relay");
    let mut engine = Engine::start(&settings(&folder)).expect("the engine starts");
    let (port, password) = engine.access();
    let relay = Relay::default();

    // A plain question.
    let info = relay
        .open(port, &password, "GET", "/api/info", None)
        .expect("the request is sent");
    assert_eq!(info.status, 200);
    assert!(info
        .content_type
        .as_deref()
        .is_some_and(|kind| kind.starts_with("application/json")));
    let body = rest_of(&relay, info.id);
    assert!(body.contains(ENGINE_VERSION), "{body}");

    // A request with a body: a new session.
    let session = relay
        .open(port, &password, "POST", "/api/session", Some("{}"))
        .expect("the request is sent");
    assert_eq!(session.status, 200);
    let body = rest_of(&relay, session.id);
    let made: serde_json::Value = serde_json::from_str(&body).expect("the answer is JSON");
    assert!(
        made["data"]["id"].is_string() || made["id"].is_string(),
        "{body}"
    );

    // Replies read to their end are closed by themselves.
    assert_eq!(relay.open_count(), 0);
    // Nothing the interface is given holds the password.
    assert!(!password.is_in(format!("{info:?}{session:?}{body}").as_bytes()));

    engine.stop();
    let _ = fs::remove_dir_all(&folder);
}

#[test]
fn a_reply_that_streams_is_handed_over_as_it_arrives_and_can_be_closed() {
    let folder = scratch_folder("relay-stream");
    let mut engine = Engine::start(&settings(&folder)).expect("the engine starts");
    let (port, password) = engine.access();
    let relay = std::sync::Arc::new(Relay::default());

    // The engine's stream of events never ends by itself.
    let events = relay
        .open(port, &password, "GET", "/api/event", None)
        .expect("the request is sent");
    assert_eq!(events.status, 200);
    assert!(events
        .content_type
        .as_deref()
        .is_some_and(|kind| kind.starts_with("text/event-stream")));

    // Its first piece arrives while the stream is still open.
    let first = relay.read(events.id).expect("the first piece arrives");
    assert!(
        String::from_utf8_lossy(&first).contains("server.connected"),
        "{}",
        String::from_utf8_lossy(&first)
    );
    assert_eq!(relay.open_count(), 1);

    // A read that is waiting ends when the reply is closed from elsewhere.
    let waiting = {
        let relay = std::sync::Arc::clone(&relay);
        std::thread::spawn(move || {
            // Keepalive pieces may come first. Read until it ends or fails.
            loop {
                match relay.read(events.id) {
                    Ok(piece) if !piece.is_empty() => {}
                    _ => return Instant::now(),
                }
            }
        })
    };
    sleep(Duration::from_millis(300));
    let closed = Instant::now();
    relay.close(events.id);
    let ended = waiting.join().expect("the reading thread ends");
    assert!(ended.duration_since(closed) < Duration::from_secs(5));
    assert_eq!(relay.open_count(), 0);

    engine.stop();
    let _ = fs::remove_dir_all(&folder);
}

#[test]
fn the_relay_reaches_nothing_but_the_engines_own_interface() {
    let folder = scratch_folder("relay-refused");
    let mut engine = Engine::start(&settings(&folder)).expect("the engine starts");
    let (port, password) = engine.access();
    let relay = Relay::default();

    for (method, path) in [
        ("GET", "/"),
        ("GET", "/index.html"),
        ("TRACE", "/api/info"),
        ("GET", "/api/info\r\nX-Other: 1"),
        ("POST", "/api/pair"),
    ] {
        let refused = relay
            .open(port, &password, method, path, None)
            .expect_err("the request is refused");
        assert!(!password.is_in(refused.as_bytes()));
    }
    assert_eq!(relay.open_count(), 0);

    // An engine that has stopped is reported, without the password.
    engine.stop();
    let stopped = relay
        .open(port, &password, "GET", "/api/info", None)
        .expect_err("a stopped engine does not answer");
    assert!(!password.is_in(stopped.as_bytes()));

    let _ = fs::remove_dir_all(&folder);
}

#[test]
fn the_app_does_not_read_copy_or_hand_out_the_engines_sign_in() {
    // Decision D38: the engine keeps a sign-in in a file of its own, in its
    // data folder, and the app must not read or copy it. The mark below
    // stands for a sign-in. It is not a secret.
    const MARK: &str = "sign-in-mark-for-this-test-only";
    let folder = scratch_folder("sign-in");
    let settings = settings(&folder);
    let data = settings.home.join("data").join("opencode");
    fs::create_dir_all(&data).expect("the engine's data folder");
    let kept = format!(r#"{{"pretend-provider":{{"type":"api","key":"{MARK}"}}}}"#);
    for name in ["auth.json", "credentials.json"] {
        fs::write(data.join(name), &kept).expect("a pretend sign-in file");
    }

    let mut engine = Engine::start(&settings).expect("the engine starts");
    let (port, password) = engine.access();
    let relay = Relay::default();
    let mut seen = String::new();

    // A session from start to end, through the relay, as the interface does it.
    let opened = relay
        .open(port, &password, "POST", "/api/session", Some("{}"))
        .expect("a session is opened");
    let session = rest_of(&relay, opened.id);
    let id = serde_json::from_str::<serde_json::Value>(&session).expect("JSON")["data"]["id"]
        .as_str()
        .expect("the session has a name")
        .to_owned();
    seen.push_str(&session);
    for (method, path, body) in [
        ("GET", "/api/info".to_owned(), None),
        (
            "POST",
            format!("/api/session/{id}/prompt"),
            Some(r#"{"text":"hello"}"#),
        ),
        ("GET", format!("/api/session/{id}/message"), None),
        ("GET", "/api/session".to_owned(), None),
    ] {
        let opened = relay
            .open(port, &password, method, &path, body)
            .expect("the engine answers");
        seen.push_str(&rest_of(&relay, opened.id));
    }

    // What the engine could tell about a sign-in, or read from its file,
    // is not passed on at all.
    for path in [
        "/api/credential".to_owned(),
        "/api/integration".to_owned(),
        "/api/experimental/secret".to_owned(),
        "/api/fs/read/auth.json".to_owned(),
        format!("/api/fs/read/{}", data.join("auth.json").display()).replace(' ', "%20"),
    ] {
        assert!(
            relay.open(port, &password, "GET", &path, None).is_err(),
            "{path}"
        );
    }
    engine.stop();

    // Nothing the app was handed holds the mark, and neither does the one
    // file the app writes.
    assert!(!seen.contains(MARK));
    let written = fs::read_to_string(settings.home.join("config/opencode/opencode.json"))
        .expect("the settings file");
    assert!(!written.contains(MARK));
    // The app has not changed or moved the files either.
    for name in ["auth.json", "credentials.json"] {
        let now = fs::read_to_string(data.join(name)).unwrap_or_default();
        assert!(now.is_empty() || now == kept, "{name} was changed");
    }
    fs::remove_dir_all(&folder).ok();
}

#[test]
fn when_the_port_it_was_given_is_taken_the_engine_starts_on_another() {
    // The app finds a free port and then gives it to the engine. In between,
    // another program can take it. Here one has.
    let folder = scratch_folder("port-taken");
    let holder = std::net::TcpListener::bind(("127.0.0.1", 0)).expect("a port to hold");
    let taken = holder.local_addr().expect("its address").port();

    // On that port alone the engine cannot start, and says so.
    let problem =
        Engine::start_on_first_of(&settings(&folder), [Ok(taken)]).expect_err("the port is taken");
    assert!(problem.contains("did not start"), "{problem}");

    // Offered another after it, the engine starts there.
    let free = free_port().expect("a free port");
    let mut engine = Engine::start_on_first_of(&settings(&folder), [Ok(taken), Ok(free)])
        .expect("the engine starts on the second port");
    assert_eq!(engine.port(), free);
    assert_eq!(engine.version(), ENGINE_VERSION);

    engine.stop();
    drop(holder);
    fs::remove_dir_all(&folder).ok();
}
