// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! The app's secrets in the real keychain of the system the tests run on
//! (feature F-PROV-1).
//!
//! These tests write to the keychain, so they are not part of
//! `npm run check`: the sandbox the agent works in does not let a command
//! write to Joshua's keychain, and it should not. They run with
//! `npm run test:keychain`, which the checks job on GitHub does on macOS
//! and on Windows (decision D59). Each test uses entries of its own and
//! removes them when it ends.

use app_lib::secrets::{Credential, Keychain, MOST_SECRET};
use std::sync::atomic::{AtomicU32, Ordering};

/// A part of the real keychain that only one test uses, emptied when
/// the test ends, however it ends.
struct Trial {
    service: String,
    names: Vec<&'static str>,
}

static TRIALS: AtomicU32 = AtomicU32::new(0);

impl Trial {
    fn new(names: &[&'static str]) -> Self {
        let service = format!(
            "io.github.8bits1beard-io.agents-app.test.{}.{}",
            std::process::id(),
            TRIALS.fetch_add(1, Ordering::SeqCst)
        );
        Self {
            service,
            names: names.to_vec(),
        }
    }

    fn open(&self) -> Keychain {
        Keychain::new(&self.service)
    }
}

impl Drop for Trial {
    fn drop(&mut self) {
        for name in &self.names {
            let _ = self.open().remove(name);
        }
    }
}

fn secret(text: &str) -> Credential {
    Credential::new(text.to_owned()).unwrap_or_else(|why| panic!("{why}"))
}

fn text_of(found: Result<Option<Credential>, String>) -> Option<String> {
    found
        .unwrap_or_else(|why| panic!("{why}"))
        .map(|secret| secret.expose().to_owned())
}

#[test]
fn a_saved_secret_is_read_back_by_a_second_opening_and_is_gone_once_removed() {
    let trial = Trial::new(&["provider.one"]);
    trial
        .open()
        .save("provider.one", &secret("sk-test-not-a-real-key-1"))
        .unwrap();

    let second = trial.open();
    assert_eq!(
        text_of(second.find("provider.one")).as_deref(),
        Some("sk-test-not-a-real-key-1")
    );
    assert_eq!(second.has("provider.one"), Ok(true));

    second.remove("provider.one").unwrap();
    assert_eq!(text_of(trial.open().find("provider.one")), None);
    assert_eq!(trial.open().has("provider.one"), Ok(false));
}

#[test]
fn a_secret_that_is_not_there_is_not_there_and_that_is_not_an_error() {
    let trial = Trial::new(&["never-saved"]);

    assert_eq!(text_of(trial.open().find("never-saved")), None);
    assert_eq!(trial.open().has("never-saved"), Ok(false));
    // Removing it is not an error either.
    assert_eq!(trial.open().remove("never-saved"), Ok(()));
}

#[test]
fn saving_again_replaces_the_secret() {
    let trial = Trial::new(&["provider.one"]);
    let keychain = trial.open();
    keychain.save("provider.one", &secret("first")).unwrap();
    keychain.save("provider.one", &secret("second")).unwrap();

    assert_eq!(
        text_of(trial.open().find("provider.one")).as_deref(),
        Some("second")
    );
}

#[test]
fn each_name_has_a_secret_of_its_own_and_so_has_each_service() {
    let trial = Trial::new(&["provider.one", "provider.two"]);
    let other = Trial::new(&["provider.one"]);
    trial.open().save("provider.one", &secret("one")).unwrap();
    trial.open().save("provider.two", &secret("two")).unwrap();

    assert_eq!(
        text_of(trial.open().find("provider.one")).as_deref(),
        Some("one")
    );
    assert_eq!(
        text_of(trial.open().find("provider.two")).as_deref(),
        Some("two")
    );
    assert_eq!(text_of(other.open().find("provider.one")), None);

    trial.open().remove("provider.one").unwrap();
    assert_eq!(
        text_of(trial.open().find("provider.two")).as_deref(),
        Some("two")
    );
}

#[test]
fn a_secret_keeps_every_character_a_key_can_have() {
    let trial = Trial::new(&["provider.one"]);
    let odd = "sk-ant_api03/AbC+dEf=~!@#$%^&*() ü 鍵";
    trial.open().save("provider.one", &secret(odd)).unwrap();

    assert_eq!(
        text_of(trial.open().find("provider.one")).as_deref(),
        Some(odd)
    );
}

#[test]
fn the_longest_secret_is_kept_whole() {
    let trial = Trial::new(&["provider.one"]);
    let long = "k".repeat(MOST_SECRET);
    trial.open().save("provider.one", &secret(&long)).unwrap();

    assert_eq!(text_of(trial.open().find("provider.one")), Some(long));
}
