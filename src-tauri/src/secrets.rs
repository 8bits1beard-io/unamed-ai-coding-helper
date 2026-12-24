// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! Secrets in the operating system's keychain (feature F-PROV-1).
//!
//! A key or a token is kept in the macOS Keychain or the Windows
//! Credential Manager, under the app's own name, and nowhere else: not in
//! a file, not in the database, not in a log. This file is the only one
//! that talks to the keychain, and it runs on the backend side only.
//!
//! A secret is held in a type of its own that cannot be printed, compared
//! or sent to the interface. Its text is read in one place, by one name.

/// The most a secret can hold, in bytes. The Windows Credential Manager
/// takes 2560 bytes and stores two for most characters.
pub const MOST_SECRET: usize = 1024;

/// The most a secret's name can hold, in bytes.
pub const MOST_NAME: usize = 64;

/// A key or a token. It has no way to be shown: nothing is derived for it.
/// (The engine's server password has a type of its own in engine.rs.)
pub struct Credential(String);

impl Credential {
    /// Takes a secret as it was given. One that is empty, too long, or
    /// holds a character no key has, is refused, and the message does not
    /// repeat it.
    pub fn new(text: String) -> Result<Self, String> {
        if text.is_empty() {
            return Err("There is nothing to save: the key is empty.".to_owned());
        }
        if text.len() > MOST_SECRET {
            return Err(format!(
                "The key is too long to save. The keychain takes at most {MOST_SECRET} characters."
            ));
        }
        if text.chars().any(char::is_control) {
            return Err(
                "The key holds a character that no key has, such as a line break. Paste the key alone."
                    .to_owned(),
            );
        }
        Ok(Self(text))
    }

    /// The text of the secret. The only way to it.
    pub fn expose(&self) -> &str {
        &self.0
    }
}

/// The app's part of the operating system's keychain.
pub struct Keychain {
    service: String,
}

/// Says what went wrong without anything of the secret. The keychain's
/// own error can carry the bytes it was given, so it is never passed on
/// whole.
fn failed(error: &keyring::Error) -> String {
    match error {
        keyring::Error::NoStorageAccess(reason) => format!(
            "The system's keychain could not be opened: {reason}. Unlock it and try again."
        ),
        keyring::Error::PlatformFailure(reason) => {
            format!("The system's keychain reported a problem: {reason}.")
        }
        keyring::Error::TooLong(..) => {
            "The system's keychain refused this as too long.".to_owned()
        }
        keyring::Error::BadEncoding(..) => {
            "What the system's keychain holds under this name is not text, so the app did not write it."
                .to_owned()
        }
        _ => "The system's keychain could not do this.".to_owned(),
    }
}

/// A name is a few plain characters, so that it means the same on both
/// systems and nothing in it can be taken for something else.
fn checked(name: &str) -> Result<&str, String> {
    let plain = !name.is_empty()
        && name.len() <= MOST_NAME
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.');
    if plain {
        Ok(name)
    } else {
        Err(
            "A secret is kept under a short name of small letters, digits, dots and dashes."
                .to_owned(),
        )
    }
}

impl Keychain {
    /// The keychain entries that belong to `service`, the app's own name.
    pub fn new(service: &str) -> Self {
        Self {
            service: service.to_owned(),
        }
    }

    fn entry(&self, name: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(&self.service, checked(name)?).map_err(|error| failed(&error))
    }

    /// Saves a secret under a name, in place of any that was there.
    pub fn save(&self, name: &str, secret: &Credential) -> Result<(), String> {
        self.entry(name)?
            .set_password(secret.expose())
            .map_err(|error| failed(&error))
    }

    /// The secret kept under a name, or none.
    pub fn find(&self, name: &str) -> Result<Option<Credential>, String> {
        match self.entry(name)?.get_password() {
            Ok(text) => Ok(Some(Credential(text))),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(error) => Err(failed(&error)),
        }
    }

    /// Whether a secret is kept under a name. This much the interface may
    /// know.
    pub fn has(&self, name: &str) -> Result<bool, String> {
        Ok(self.find(name)?.is_some())
    }

    /// Removes the secret kept under a name. Removing one that is not
    /// there is not an error.
    pub fn remove(&self, name: &str) -> Result<(), String> {
        match self.entry(name)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(error) => Err(failed(&error)),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn secret(text: &str) -> Credential {
        Credential::new(text.to_owned()).unwrap_or_else(|why| panic!("{why}"))
    }

    #[test]
    fn a_secret_that_cannot_be_one_is_refused_without_being_repeated() {
        let too_long = "x".repeat(MOST_SECRET + 1);
        for bad in [
            "",
            "two\nlines-of-secret-text",
            "nul\0inside-secret",
            too_long.as_str(),
        ] {
            let Err(why) = Credential::new(bad.to_owned()) else {
                panic!("a secret of {} bytes was taken", bad.len());
            };
            if !bad.is_empty() {
                assert!(!why.contains(bad), "{why}");
                assert!(
                    !why.contains("secret-text") && !why.contains("inside-secret"),
                    "{why}"
                );
            }
        }
    }

    #[test]
    fn a_name_that_is_not_plain_is_refused_before_the_keychain_is_asked() {
        let keychain = Keychain::new("io.github.8bits1beard-io.agents-app.test.names");
        let too_long = "n".repeat(MOST_NAME + 1);
        for bad in [
            "",
            "With Capitals",
            "a/b",
            "a b",
            "a\0b",
            "naïve",
            too_long.as_str(),
        ] {
            assert!(keychain.find(bad).is_err(), "{bad:?}");
            assert!(keychain.has(bad).is_err(), "{bad:?}");
            assert!(keychain.remove(bad).is_err(), "{bad:?}");
            assert!(keychain.save(bad, &secret("unused")).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn a_keychain_error_is_reported_without_the_bytes_it_carries() {
        let carried = b"sk-carried-inside-the-error".to_vec();
        let message = failed(&keyring::Error::BadEncoding(carried));

        assert!(!message.contains("sk-carried"), "{message}");
        assert!(!message.contains("115"), "{message}");

        let message = failed(&keyring::Error::TooLong("sk-carried".to_owned(), 7));
        assert!(!message.contains("sk-carried"), "{message}");
    }
}
