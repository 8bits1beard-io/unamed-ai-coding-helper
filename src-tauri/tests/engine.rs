// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! Starts the real engine the way the app does and checks that it answers,
//! stays on this machine, keeps to its own folders, and is gone afterwards
//! (feature F-ENG-1, task T0.2-02).
//!
//! The engine is the program that the build put beside the app's own.

use std::fs;
use std::net::{TcpStream, UdpSocket};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicU32, Ordering};
use std::thread::sleep;
use std::time::{Duration, Instant};

use app_lib::engine::{
    free_port, request, start_supervisor, wait_until_it_answers, Engine, EngineSettings, Secret,
    ENGINE_VERSION,
};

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
    let password = Secret::new("a-password-used-by-one-test".to_owned());
    let port = free_port().expect("a free port");

    let mut supervisor =
        start_supervisor(&settings, port, &password).expect("the supervisor starts");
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
