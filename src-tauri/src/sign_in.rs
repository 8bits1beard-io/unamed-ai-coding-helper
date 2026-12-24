// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! Signing in with a ChatGPT plan, through the engine's own OpenAI
//! sign-in (feature F-PROV-2).
//!
//! The app starts the sign-in and watches how it ends. The sign-in itself
//! happens between the user's browser, OpenAI and the engine. The app is
//! given an address to open and, later, one word: done, or why not. What
//! the sign-in gives the engine never passes through the app, and the app
//! never asks the engine for it (decision D38). The user's password is
//! typed into OpenAI's own page and nowhere else.

use std::time::{Duration, Instant};

/// The engine's name for OpenAI.
pub const OPENAI: &str = "openai";

/// The engine's name for the way of signing in that uses a ChatGPT plan.
const WAY: &str = "chatgpt-token-sharing";

/// The only places a sign-in may send the user's browser.
const SIGN_IN_HOSTS: [&str; 2] = ["auth.openai.com", "chatgpt.com"];

/// How long the app waits for the engine to know its providers. It reads
/// them when it is first asked, which takes a moment.
const READY_LIMIT: Duration = Duration::from_secs(20);

/// A request to the engine: a method, a path, perhaps a body. Returns the
/// status and the body of the answer.
pub type Ask<'a> = &'a dyn Fn(&str, &str, Option<&str>) -> Result<(u16, String), String>;

/// A sign-in that was started and has not ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Attempt {
    /// The engine's name for it.
    pub id: String,
    /// The address for the user's browser.
    pub address: String,
    /// What the engine says the user should do.
    pub instructions: String,
}

/// How a sign-in stands.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum State {
    /// The user has not finished in the browser yet.
    Pending,
    /// The user is signed in.
    Complete,
    /// It ended without a sign-in, and why.
    Ended(String),
}

/// Whether a name the engine gave can be part of an address as it is.
fn is_a_name(text: &str) -> bool {
    !text.is_empty()
        && text.len() <= 100
        && text
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// Whether an address is one of OpenAI's sign-in pages: `https`, one of
/// the known hosts, and no character that could do anything but name a
/// page.
pub fn is_a_sign_in_page(address: &str) -> bool {
    let Some(rest) = address.strip_prefix("https://") else {
        return false;
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or_default();
    SIGN_IN_HOSTS.contains(&host)
        && address.len() <= 4000
        && address.chars().all(|c| {
            c.is_ascii_graphic() && !matches!(c, '"' | '\'' | '<' | '>' | '\\' | '`' | '|' | '^')
        })
}

fn json(body: &str) -> Result<serde_json::Value, String> {
    serde_json::from_str(body)
        .map_err(|_| "The engine answered in a way the app cannot read.".to_owned())
}

/// The sentence the engine gave with a refusal, if it gave one.
fn reason(body: &str) -> String {
    json(body)
        .ok()
        .and_then(|said| said["message"].as_str().map(str::to_owned))
        .map(|message| {
            message
                .chars()
                .filter(|c| !c.is_control())
                .take(300)
                .collect()
        })
        .unwrap_or_else(|| "it gave no reason".to_owned())
}

/// What the engine knows of OpenAI, once it knows its providers.
fn openai(ask: Ask<'_>, limit: Duration) -> Result<serde_json::Value, String> {
    let until = Instant::now() + limit;
    loop {
        let (status, body) = ask("GET", &format!("/api/integration/{OPENAI}"), None)?;
        match status {
            200 => return Ok(json(&body)?["data"].clone()),
            // The engine has not read its providers yet.
            404 if Instant::now() < until => std::thread::sleep(Duration::from_millis(250)),
            404 => return Err("The engine does not offer a sign-in for OpenAI.".to_owned()),
            _ => {
                return Err(format!(
                    "The engine refused (status {status}): {}.",
                    reason(&body)
                ))
            }
        }
    }
}

/// Whether the engine holds a sign-in for OpenAI. The app learns that
/// much and nothing about the sign-in itself.
pub fn signed_in(ask: Ask<'_>) -> Result<bool, String> {
    signed_in_within(ask, READY_LIMIT)
}

fn signed_in_within(ask: Ask<'_>, limit: Duration) -> Result<bool, String> {
    Ok(openai(ask, limit)?["connections"]
        .as_array()
        .is_some_and(|connections| !connections.is_empty()))
}

/// Starts a sign-in. Returns the address for the user's browser.
pub fn start(ask: Ask<'_>) -> Result<Attempt, String> {
    start_within(ask, READY_LIMIT)
}

fn start_within(ask: Ask<'_>, limit: Duration) -> Result<Attempt, String> {
    let offered = openai(ask, limit)?["methods"]
        .as_array()
        .is_some_and(|ways| ways.iter().any(|way| way["id"] == WAY));
    if !offered {
        return Err("The engine does not offer a sign-in with a ChatGPT plan.".to_owned());
    }
    let asked = serde_json::json!({ "methodID": WAY }).to_string();
    let (status, body) = ask(
        "POST",
        &format!("/api/integration/{OPENAI}/connect/oauth"),
        Some(&asked),
    )?;
    if status != 200 {
        return Err(format!(
            "The engine could not start the sign-in (status {status}): {}.",
            reason(&body)
        ));
    }
    let started = json(&body)?["data"].clone();
    let id = started["attemptID"].as_str().unwrap_or_default();
    let address = started["url"].as_str().unwrap_or_default();
    if !is_a_name(id) {
        return Err("The engine answered in a way the app cannot read.".to_owned());
    }
    if !is_a_sign_in_page(address) {
        // The sign-in goes no further. The engine is told to drop it.
        let _ = cancel(ask, id);
        return Err(
            "The engine gave an address for the sign-in that is not OpenAI's, so the app stopped the sign-in."
                .to_owned(),
        );
    }
    Ok(Attempt {
        id: id.to_owned(),
        address: address.to_owned(),
        instructions: started["instructions"]
            .as_str()
            .unwrap_or_default()
            .chars()
            .filter(|c| !c.is_control())
            .take(300)
            .collect(),
    })
}

/// How a sign-in stands now.
pub fn state(ask: Ask<'_>, attempt: &str) -> Result<State, String> {
    if !is_a_name(attempt) {
        return Err("There is no such sign-in.".to_owned());
    }
    let (status, body) = ask(
        "GET",
        &format!("/api/integration/{OPENAI}/connect/oauth/{attempt}"),
        None,
    )?;
    match status {
        200 => {
            let said = json(&body)?["data"].clone();
            Ok(match said["status"].as_str() {
                Some("pending") => State::Pending,
                Some("complete") => State::Complete,
                Some("expired") => State::Ended(
                    "The sign-in ran out of time before it was finished. Start it again."
                        .to_owned(),
                ),
                Some("failed") => State::Ended(format!(
                    "The sign-in failed: {}.",
                    said["message"]
                        .as_str()
                        .unwrap_or("no reason was given")
                        .chars()
                        .filter(|c| !c.is_control())
                        .take(300)
                        .collect::<String>()
                )),
                _ => State::Ended("The sign-in ended in a way the app does not know.".to_owned()),
            })
        }
        404 => Ok(State::Ended(
            "The sign-in is no longer open. Start it again.".to_owned(),
        )),
        _ => Err(format!(
            "The engine refused (status {status}): {}.",
            reason(&body)
        )),
    }
}

/// Drops a sign-in that has not ended. Dropping one that is gone is not
/// an error.
pub fn cancel(ask: Ask<'_>, attempt: &str) -> Result<(), String> {
    if !is_a_name(attempt) {
        return Err("There is no such sign-in.".to_owned());
    }
    let (status, body) = ask(
        "DELETE",
        &format!("/api/integration/{OPENAI}/connect/oauth/{attempt}"),
        None,
    )?;
    match status {
        200 | 204 | 404 => Ok(()),
        _ => Err(format!(
            "The engine refused (status {status}): {}.",
            reason(&body)
        )),
    }
}

/// Signs out: the engine forgets every sign-in it holds for OpenAI. The
/// app names each by the number the engine gave it and never reads one.
pub fn sign_out(ask: Ask<'_>) -> Result<(), String> {
    let known = openai(ask, READY_LIMIT)?;
    for connection in known["connections"].as_array().into_iter().flatten() {
        let Some(id) = connection["id"].as_str().filter(|id| is_a_name(id)) else {
            // A key in the engine's environment, say. The app set none.
            continue;
        };
        let (status, body) = ask("DELETE", &format!("/api/credential/{id}"), None)?;
        if !matches!(status, 200 | 204 | 404) {
            return Err(format!(
                "The engine refused (status {status}): {}.",
                reason(&body)
            ));
        }
    }
    Ok(())
}

/// The OpenAI models the engine lists now, by name. There are none until
/// the user is signed in.
pub fn models(ask: Ask<'_>) -> Result<Vec<String>, String> {
    let (status, body) = ask("GET", "/api/model", None)?;
    if status != 200 {
        return Err(format!(
            "The engine refused (status {status}): {}.",
            reason(&body)
        ));
    }
    Ok(json(&body)?["data"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|model| model["providerID"] == OPENAI)
        .filter_map(|model| model["id"].as_str().map(str::to_owned))
        .collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    /// Stands for what a sign-in gives the engine. It is not a secret.
    const MARK: &str = "sign-in-mark-for-this-test-only";

    const PAGE: &str =
        "https://auth.openai.com/api/accounts/authorize?client_id=app&state=abc&code_challenge=xyz";

    /// A pretend engine. It keeps every request, and answers with the
    /// first rule that fits.
    struct Pretend {
        asked: RefCell<Vec<String>>,
        rules: Vec<(&'static str, &'static str, u16, String)>,
    }

    impl Pretend {
        fn new(rules: Vec<(&'static str, &'static str, u16, String)>) -> Self {
            Self {
                asked: RefCell::new(Vec::new()),
                rules,
            }
        }

        fn ask(
            &self,
            method: &str,
            path: &str,
            body: Option<&str>,
        ) -> Result<(u16, String), String> {
            self.asked
                .borrow_mut()
                .push(format!("{method} {path} {}", body.unwrap_or("")));
            self.rules
                .iter()
                .find(|(m, p, _, _)| *m == method && path.starts_with(p))
                .map(|(_, _, status, body)| (*status, body.clone()))
                .ok_or_else(|| "the engine did not answer".to_owned())
        }
    }

    fn openai_with(connections: &str) -> String {
        format!(
            r#"{{"data":{{"id":"openai","name":"OpenAI","methods":[{{"type":"key"}},{{"id":"chatgpt-token-sharing","type":"oauth","label":"Sign in with ChatGPT"}}],"connections":{connections}}}}}"#
        )
    }

    fn started(address: &str) -> String {
        serde_json::json!({ "data": {
            "attemptID": "con_abc123",
            "url": address,
            "instructions": "Complete authorization in your browser.",
            "mode": "auto",
        }})
        .to_string()
    }

    #[test]
    fn a_sign_in_starts_with_an_address_at_openai_and_ends_complete() {
        let engine = Pretend::new(vec![
            ("GET", "/api/integration/openai/connect/oauth/", 200, r#"{"data":{"status":"complete"}}"#.to_owned()),
            ("GET", "/api/integration/openai", 200, openai_with("[]")),
            ("POST", "/api/integration/openai/connect/oauth", 200, started(PAGE)),
            ("GET", "/api/model", 200, r#"{"data":[{"id":"gpt-a","providerID":"openai"},{"id":"other","providerID":"elsewhere"},{"id":"gpt-b","providerID":"openai"}]}"#.to_owned()),
        ]);
        let ask = |m: &str, p: &str, b: Option<&str>| engine.ask(m, p, b);

        let attempt = start(&ask).expect("started");

        assert_eq!(attempt.id, "con_abc123");
        assert_eq!(attempt.address, PAGE);
        assert_eq!(
            attempt.instructions,
            "Complete authorization in your browser."
        );
        assert_eq!(state(&ask, &attempt.id), Ok(State::Complete));
        // The spec's test: once the flow completes, the provider's models
        // are in the list, exactly as the engine gives them.
        assert_eq!(
            models(&ask),
            Ok(vec!["gpt-a".to_owned(), "gpt-b".to_owned()])
        );
        // The way asked for is the ChatGPT plan, and nothing else was sent.
        let asked = engine.asked.borrow();
        assert!(asked.contains(
            &r#"POST /api/integration/openai/connect/oauth {"methodID":"chatgpt-token-sharing"}"#
                .to_owned()
        ));
        // The app never asks the engine for what a sign-in holds.
        assert!(asked.iter().all(|line| !line.contains("/api/credential")));
    }

    #[test]
    fn a_sign_in_that_is_pending_failed_expired_or_gone_says_so() {
        for (status, body, expected) in [
            (200, r#"{"data":{"status":"pending"}}"#, State::Pending),
            (
                200,
                r#"{"data":{"status":"failed","message":"access_denied"}}"#,
                State::Ended("The sign-in failed: access_denied.".to_owned()),
            ),
            (
                200,
                r#"{"data":{"status":"expired"}}"#,
                State::Ended(
                    "The sign-in ran out of time before it was finished. Start it again."
                        .to_owned(),
                ),
            ),
            (
                404,
                r#"{"message":"OAuth attempt not found"}"#,
                State::Ended("The sign-in is no longer open. Start it again.".to_owned()),
            ),
        ] {
            let engine = Pretend::new(vec![(
                "GET",
                "/api/integration/openai/connect/oauth/",
                status,
                body.to_owned(),
            )]);
            let ask = |m: &str, p: &str, b: Option<&str>| engine.ask(m, p, b);
            assert_eq!(state(&ask, "con_abc123"), Ok(expected));
        }
        let engine = Pretend::new(vec![(
            "GET",
            "/api/integration/openai/connect/oauth/",
            500,
            r#"{"message":"broken"}"#.to_owned(),
        )]);
        let ask = |m: &str, p: &str, b: Option<&str>| engine.ask(m, p, b);
        assert_eq!(
            state(&ask, "con_abc123"),
            Err("The engine refused (status 500): broken.".to_owned())
        );
    }

    #[test]
    fn a_sign_in_is_cancelled_by_its_name_and_a_name_that_is_not_one_goes_nowhere() {
        let engine = Pretend::new(vec![(
            "DELETE",
            "/api/integration/openai/connect/oauth/",
            204,
            String::new(),
        )]);
        let ask = |m: &str, p: &str, b: Option<&str>| engine.ask(m, p, b);

        assert_eq!(cancel(&ask, "con_abc123"), Ok(()));
        for name in ["", "../credential", "a/b", "a?b=c", "a b"] {
            assert!(cancel(&ask, name).is_err(), "{name}");
            assert!(state(&ask, name).is_err(), "{name}");
        }
        assert_eq!(
            *engine.asked.borrow(),
            ["DELETE /api/integration/openai/connect/oauth/con_abc123 "]
        );
    }

    #[test]
    fn an_address_that_is_not_openais_stops_the_sign_in() {
        for address in [
            "https://example.com/authorize",
            "http://auth.openai.com/authorize",
            "https://auth.openai.com.example.com/authorize",
            "https://auth.openai.com@example.com/authorize",
            "https://auth.openai.com:8443/authorize",
            "https://auth.openai.com/authorize?a=\"b\"",
            "https://auth.openai.com/a b",
            "file:///etc/passwd",
            "",
        ] {
            assert!(!is_a_sign_in_page(address), "{address}");
            let engine = Pretend::new(vec![
                ("GET", "/api/integration/openai", 200, openai_with("[]")),
                (
                    "POST",
                    "/api/integration/openai/connect/oauth",
                    200,
                    started(address),
                ),
                (
                    "DELETE",
                    "/api/integration/openai/connect/oauth/",
                    204,
                    String::new(),
                ),
            ]);
            let ask = |m: &str, p: &str, b: Option<&str>| engine.ask(m, p, b);

            let problem = start(&ask).expect_err("refused");

            assert!(problem.contains("not OpenAI's"), "{problem}");
            // The engine was told to drop what it had started.
            assert!(engine
                .asked
                .borrow()
                .contains(&"DELETE /api/integration/openai/connect/oauth/con_abc123 ".to_owned()));
        }
        assert!(is_a_sign_in_page(PAGE));
        assert!(is_a_sign_in_page("https://chatgpt.com/auth/device"));
    }

    #[test]
    fn an_engine_that_offers_no_such_sign_in_or_refuses_says_why() {
        let none = Pretend::new(vec![(
            "GET",
            "/api/integration/openai",
            200,
            r#"{"data":{"id":"openai","methods":[{"type":"key"}],"connections":[]}}"#.to_owned(),
        )]);
        let ask = |m: &str, p: &str, b: Option<&str>| none.ask(m, p, b);
        assert_eq!(
            start(&ask),
            Err("The engine does not offer a sign-in with a ChatGPT plan.".to_owned())
        );

        let unknown = Pretend::new(vec![(
            "GET",
            "/api/integration/openai",
            404,
            "{}".to_owned(),
        )]);
        let ask = |m: &str, p: &str, b: Option<&str>| unknown.ask(m, p, b);
        assert_eq!(
            start_within(&ask, Duration::from_millis(300)),
            Err("The engine does not offer a sign-in for OpenAI.".to_owned())
        );
        // It was asked more than once: the engine may still be reading.
        assert!(unknown.asked.borrow().len() > 1);

        let refuses = Pretend::new(vec![
            ("GET", "/api/integration/openai", 200, openai_with("[]")),
            (
                "POST",
                "/api/integration/openai/connect/oauth",
                400,
                r#"{"message":"Proxy refused to open a tunnel"}"#.to_owned(),
            ),
        ]);
        let ask = |m: &str, p: &str, b: Option<&str>| refuses.ask(m, p, b);
        assert_eq!(
            start(&ask),
            Err("The engine could not start the sign-in (status 400): Proxy refused to open a tunnel.".to_owned())
        );
    }

    #[test]
    fn signed_in_is_one_word_and_signing_out_names_the_sign_in_without_reading_it() {
        let connections = format!(
            r#"[{{"type":"credential","id":"cred_1","label":"ChatGPT","method":"oauth","experimental":{{"identity":"{MARK}"}}}},{{"type":"env","name":"OPENAI_API_KEY"}}]"#
        );
        let engine = Pretend::new(vec![
            (
                "GET",
                "/api/integration/openai",
                200,
                openai_with(&connections),
            ),
            ("DELETE", "/api/credential/", 204, String::new()),
        ]);
        let ask = |m: &str, p: &str, b: Option<&str>| engine.ask(m, p, b);

        assert_eq!(signed_in(&ask), Ok(true));
        assert_eq!(sign_out(&ask), Ok(()));

        let asked = engine.asked.borrow();
        assert_eq!(
            asked.last().map(String::as_str),
            Some("DELETE /api/credential/cred_1 ")
        );
        // Never a request that would return what a sign-in holds.
        assert!(asked
            .iter()
            .all(|line| !line.starts_with("GET /api/credential")));

        let empty = Pretend::new(vec![(
            "GET",
            "/api/integration/openai",
            200,
            openai_with("[]"),
        )]);
        let ask = |m: &str, p: &str, b: Option<&str>| empty.ask(m, p, b);
        assert_eq!(signed_in(&ask), Ok(false));
        assert_eq!(sign_out(&ask), Ok(()));
        assert_eq!(empty.asked.borrow().len(), 2);
    }

    #[test]
    fn nothing_a_sign_in_holds_is_in_anything_these_functions_return() {
        // An engine that, wrongly, says far too much everywhere.
        let loud = format!(
            r#"{{"data":{{"status":"complete","access":"{MARK}","url":"{PAGE}","attemptID":"con_abc123","instructions":"Go on.","token":"{MARK}","methods":[{{"id":"chatgpt-token-sharing"}}],"connections":[{{"id":"cred_1","value":{{"access":"{MARK}"}}}}]}}}}"#
        );
        let engine = Pretend::new(vec![
            (
                "GET",
                "/api/model",
                200,
                format!(
                    r#"{{"data":[{{"id":"gpt-a","providerID":"openai","settings":{{"apiKey":"{MARK}"}}}}]}}"#
                ),
            ),
            ("GET", "/api/", 200, loud.clone()),
            ("POST", "/api/", 200, loud.clone()),
            ("DELETE", "/api/", 204, String::new()),
        ]);
        let ask = |m: &str, p: &str, b: Option<&str>| engine.ask(m, p, b);

        let said = format!(
            "{:?} {:?} {:?} {:?} {:?}",
            start(&ask),
            state(&ask, "con_abc123"),
            signed_in(&ask),
            models(&ask),
            sign_out(&ask),
        );

        assert!(!said.contains(MARK), "{said}");
        assert!(said.contains("gpt-a"));
    }
}
