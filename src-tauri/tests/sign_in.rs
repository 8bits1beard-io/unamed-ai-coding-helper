// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! The ChatGPT sign-in against the real engine (feature F-PROV-2), as far
//! as it goes without anyone signing in: the engine offers it, starts it
//! with an address at OpenAI, reports it as pending, and drops it when
//! told to. Nothing here reaches the network: the engine only makes the
//! address, and the test does not open it.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};

use app_lib::engine::{ask, Engine, EngineSettings};
use app_lib::sign_in::{self, State};

const APP: &str = env!("CARGO_BIN_EXE_app");

static COUNTER: AtomicU32 = AtomicU32::new(0);

fn scratch_folder(name: &str) -> PathBuf {
    let folder = std::env::temp_dir().join(format!(
        "sign-in-test-{}-{}-{name}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::SeqCst)
    ));
    fs::create_dir_all(&folder).expect("a scratch folder can be made");
    folder
}

fn settings(folder: &Path) -> EngineSettings {
    let name = if cfg!(windows) {
        "opencode.exe"
    } else {
        "opencode"
    };
    EngineSettings {
        supervisor: PathBuf::from(APP),
        program: Path::new(APP)
            .parent()
            .expect("the app is in a folder")
            .join(name),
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

#[test]
fn the_engine_starts_a_chatgpt_sign_in_at_openai_and_drops_it_when_told() {
    let folder = scratch_folder("attempt");
    let mut engine = Engine::start(&settings(&folder)).expect("the engine starts");
    let (port, password) = engine.access();
    let ask =
        |method: &str, path: &str, body: Option<&str>| ask(port, &password, method, path, body);

    // Nobody is signed in, and the engine lists no OpenAI model.
    assert_eq!(sign_in::signed_in(&ask), Ok(false));
    assert_eq!(sign_in::models(&ask), Ok(Vec::new()));

    let attempt = sign_in::start(&ask).expect("the sign-in starts");
    assert!(
        sign_in::is_a_sign_in_page(&attempt.address),
        "{}",
        attempt.address
    );
    assert!(attempt.address.starts_with("https://auth.openai.com/"));
    assert!(!attempt.instructions.is_empty());
    assert_eq!(sign_in::state(&ask, &attempt.id), Ok(State::Pending));

    // Cancelled, it is gone, and the app is as it was.
    assert_eq!(sign_in::cancel(&ask, &attempt.id), Ok(()));
    assert!(matches!(
        sign_in::state(&ask, &attempt.id),
        Ok(State::Ended(_))
    ));
    assert_eq!(sign_in::cancel(&ask, &attempt.id), Ok(()));
    assert_eq!(sign_in::signed_in(&ask), Ok(false));
    // Signing out with nobody signed in is not an error.
    assert_eq!(sign_in::sign_out(&ask), Ok(()));

    engine.stop();
    fs::remove_dir_all(&folder).ok();
}

#[test]
fn the_backends_own_request_goes_to_the_engines_interface_and_nowhere_else() {
    let folder = scratch_folder("ask");
    let mut engine = Engine::start(&settings(&folder)).expect("the engine starts");
    let (port, password) = engine.access();

    let (status, body) = ask(port, &password, "GET", "/api/info", None).expect("answered");
    assert_eq!(status, 200);
    assert!(body.contains("version"));

    for (method, path) in [
        ("PUT", "/api/info"),
        ("GET", "/elsewhere"),
        ("GET", "api/info"),
        ("GET", "/api/info HTTP/1.1\r\nX-Added: yes"),
        ("GET", "/api/info\r\n"),
        ("GET", "/api/a b"),
    ] {
        let refused = ask(port, &password, method, path, None).expect_err("refused");
        assert_eq!(refused, "the app will not send that request to its engine");
    }

    engine.stop();
    fs::remove_dir_all(&folder).ok();
}
