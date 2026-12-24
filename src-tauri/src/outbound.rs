// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! The way out to model providers that ask for a key (features F-PROV-1
//! and F-PROV-5, decision D60).
//!
//! A user's key never enters the engine. The engine is told that each such
//! provider lives at an address on this machine, which is this listener,
//! and is given a pass in place of a key. The pass is made new every time
//! the app starts and is worth nothing anywhere else. A request that
//! carries the pass is sent on to the provider's real address with the
//! user's key, read from the keychain at that moment, put where the pass
//! was. The answer is passed back as it arrives.
//!
//! The key goes to the one address kept for that provider and nowhere
//! else: a redirect is not followed. No error says the key.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use ureq::http;

use crate::secrets::Credential;

/// The longest address of a provider the app will keep.
const MOST_ADDRESS: usize = 300;

/// The most the head of a request from the engine may hold.
const MOST_HEAD: usize = 64 * 1024;

/// The most the body of a request from the engine may hold. A prompt with
/// pictures in it can be large.
const MOST_BODY: usize = 64 * 1024 * 1024;

/// How long the engine may take over each piece of its own request.
const ENGINE_LIMIT: Duration = Duration::from_secs(30);

/// How long a provider may take to accept a connection.
const CONNECT_LIMIT: Duration = Duration::from_secs(20);

/// How long a provider may stay silent in the middle of an answer. Models
/// that think before they write can be quiet for minutes.
const SILENCE_LIMIT: Duration = Duration::from_secs(600);

/// Headers that belong to one connection and are not passed on, in either
/// direction. The lengths are worked out again on each side.
const NOT_PASSED_ON: [&str; 12] = [
    // Not asked for, so that the answer comes as plain text and the key
    // can be seen in it and taken out (see `WithoutKey`).
    "accept-encoding",
    "connection",
    "content-length",
    "expect",
    "host",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
];

/// A provider's real address: `http` or `https`, a host, perhaps a port
/// and a path. Nothing else: no name or password, no question mark.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Upstream {
    text: String,
}

impl Upstream {
    /// Reads an address as the user typed it or as the app kept it.
    pub fn parse(text: &str) -> Result<Self, String> {
        let text = text.trim().trim_end_matches('/');
        let wrong = |why: &str| Err(format!("That address cannot be used: {why}."));
        if text.len() > MOST_ADDRESS {
            return wrong("it is too long");
        }
        let Some(rest) = text
            .strip_prefix("https://")
            .or_else(|| text.strip_prefix("http://"))
        else {
            return wrong("it must begin with http:// or https://");
        };
        if rest.contains('@') {
            return wrong("it must not hold a name or a password");
        }
        if rest.contains('?') || rest.contains('#') {
            return wrong("it must not hold a question mark or a hash");
        }
        let (place, path) = match rest.find('/') {
            Some(at) => rest.split_at(at),
            None => (rest, ""),
        };
        let (host, port) = match place.rfind(':') {
            Some(at) if !place.ends_with(']') => (&place[..at], Some(&place[at + 1..])),
            _ => (place, None),
        };
        let host_is_plain = !host.is_empty()
            && !host.starts_with(['-', '.'])
            && host
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.'));
        let host_is_bracketed = host.len() > 2
            && host.starts_with('[')
            && host.ends_with(']')
            && host[1..host.len() - 1]
                .chars()
                .all(|c| c.is_ascii_hexdigit() || matches!(c, ':' | '.'));
        if !host_is_plain && !host_is_bracketed {
            return wrong(
                "the name of the server is missing or has a character that is not allowed",
            );
        }
        if let Some(port) = port {
            if port.is_empty()
                || port.len() > 5
                || !port.chars().all(|c| c.is_ascii_digit())
                || !port.parse::<u32>().is_ok_and(|n| (1..=65535).contains(&n))
            {
                return wrong("the port is not a number from 1 to 65535");
            }
        }
        if !path
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '/' | '-' | '.' | '_' | '~' | '%'))
        {
            return wrong("its path has a character that is not allowed");
        }
        if text.parse::<http::Uri>().is_err() {
            return wrong("it is not written as an address");
        }
        Ok(Self {
            text: text.to_owned(),
        })
    }

    /// The address written out, with no slash at its end.
    pub fn text(&self) -> &str {
        &self.text
    }

    /// Whether what is sent to this address is encrypted on the way.
    pub fn is_encrypted(&self) -> bool {
        self.text.starts_with("https://")
    }

    /// The address of something under this one.
    fn under(&self, rest: &str) -> String {
        format!("{}/{}", self.text, rest.trim_start_matches('/'))
    }
}

/// Where the keys come from: the keychain in the app, a list in a test.
/// It is asked with a provider's name each time a request goes out, so a
/// key that was removed stops working at once.
pub type Keys = Arc<dyn Fn(&str) -> Result<Option<Credential>, String> + Send + Sync>;

type Routes = Arc<Mutex<HashMap<String, Upstream>>>;

/// The listener. Dropping it closes it.
pub struct Outbound {
    port: u16,
    pass: Arc<Credential>,
    routes: Routes,
    closed: Arc<AtomicBool>,
}

/// A pass: 64 characters from the system's own source of randomness.
fn new_pass() -> Result<Credential, String> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes)
        .map_err(|error| format!("the system gave no random numbers: {error}"))?;
    let text: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    Credential::new(format!("pass-{text}"))
}

/// Whether a provider's name can be part of an address as it is.
pub fn is_a_route(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 64
        && name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

impl Outbound {
    /// Starts listening, on this machine's own address only.
    pub fn start(keys: Keys) -> Result<Self, String> {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
            .map_err(|error| format!("the app could not listen for its engine: {error}"))?;
        let port = listener
            .local_addr()
            .map_err(|error| format!("the app could not listen for its engine: {error}"))?
            .port();
        let pass = Arc::new(new_pass()?);
        let routes: Routes = Routes::default();
        let closed = Arc::new(AtomicBool::new(false));
        let agent = agent();

        let (for_pass, for_routes, for_closed) =
            (Arc::clone(&pass), Arc::clone(&routes), Arc::clone(&closed));
        thread::spawn(move || {
            for stream in listener.incoming() {
                if for_closed.load(Ordering::SeqCst) {
                    break;
                }
                let Ok(stream) = stream else { continue };
                let (pass, routes, keys, agent) = (
                    Arc::clone(&for_pass),
                    Arc::clone(&for_routes),
                    Arc::clone(&keys),
                    agent.clone(),
                );
                thread::spawn(move || serve(stream, &pass, &routes, &keys, &agent));
            }
        });

        Ok(Self {
            port,
            pass,
            routes,
            closed,
        })
    }

    /// The providers there are now and the real address of each, in place
    /// of those there were.
    pub fn set_routes(&self, routes: impl IntoIterator<Item = (String, Upstream)>) {
        let routes: HashMap<String, Upstream> = routes
            .into_iter()
            .filter(|(name, _)| is_a_route(name))
            .collect();
        if let Ok(mut kept) = self.routes.lock() {
            *kept = routes;
        }
    }

    /// The address the engine is given for a provider.
    pub fn address_of(&self, provider: &str) -> String {
        format!("http://127.0.0.1:{}/{provider}", self.port)
    }

    /// The pass the engine is given in place of a key. It opens this
    /// listener and nothing else.
    pub fn pass(&self) -> &str {
        self.pass.expose()
    }

    pub fn port(&self) -> u16 {
        self.port
    }
}

impl Drop for Outbound {
    fn drop(&mut self) {
        self.closed.store(true, Ordering::SeqCst);
        // The listener is waiting for a connection. This one lets it see
        // that it is closed.
        let _ = TcpStream::connect_timeout(
            &SocketAddr::from((Ipv4Addr::LOCALHOST, self.port)),
            Duration::from_secs(1),
        );
    }
}

/// How the app makes its own requests to providers: the system's TLS and
/// the system's list of trusted certificates, a status that is not 200
/// handed back as it is, and no redirect followed, so that a key goes
/// only to the address it was saved for.
pub fn agent() -> ureq::Agent {
    use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
    ureq::Agent::config_builder()
        .tls_config(
            TlsConfig::builder()
                .provider(TlsProvider::NativeTls)
                .root_certs(RootCerts::PlatformVerifier)
                .build(),
        )
        .http_status_as_error(false)
        .max_redirects(0)
        .timeout_connect(Some(CONNECT_LIMIT))
        .timeout_recv_response(Some(SILENCE_LIMIT))
        .timeout_per_read(Some(SILENCE_LIMIT))
        .build()
        .new_agent()
}

/// What the engine asked for.
struct Asked {
    method: String,
    /// The provider's name, from the first part of the path.
    provider: String,
    /// The rest of the path, with its question mark and what follows.
    rest: String,
    headers: Vec<(String, String)>,
    body: Vec<u8>,
}

/// A refusal: a status and a sentence for the engine to show.
type Refused = (u16, String);

fn refused(status: u16, message: &str) -> Refused {
    (status, message.to_owned())
}

/// Reads one line of a request's head, without its end.
fn head_line(reader: &mut impl BufRead, left: &mut usize) -> Result<String, Refused> {
    let mut line = Vec::new();
    let read = reader
        .take(*left as u64 + 1)
        .read_until(b'\n', &mut line)
        .map_err(|_| refused(400, "The request could not be read."))?;
    if read == 0 || read > *left || !line.ends_with(b"\n") {
        return Err(refused(431, "The request's head is too long or cut short."));
    }
    *left -= read;
    String::from_utf8(line)
        .map(|line| line.trim_end_matches(['\r', '\n']).to_owned())
        .map_err(|_| refused(400, "The request could not be read."))
}

/// Reads a body sent in pieces, each with its length before it.
fn body_in_pieces(reader: &mut impl BufRead) -> Result<Vec<u8>, Refused> {
    let cut_short = || refused(400, "The request's body was cut short.");
    let mut body = Vec::new();
    loop {
        let mut left = 100;
        let line = head_line(reader, &mut left)?;
        let size = usize::from_str_radix(line.split(';').next().unwrap_or("").trim(), 16)
            .map_err(|_| cut_short())?;
        if body.len() + size > MOST_BODY {
            return Err(refused(
                413,
                "The request is larger than the app passes on.",
            ));
        }
        if size == 0 {
            // Anything after the last piece is not needed.
            return Ok(body);
        }
        let start = body.len();
        body.resize(start + size, 0);
        reader
            .read_exact(&mut body[start..])
            .map_err(|_| cut_short())?;
        let mut end = [0u8; 2];
        reader.read_exact(&mut end).map_err(|_| cut_short())?;
    }
}

/// Reads the engine's request from the connection.
fn read_request(stream: &TcpStream) -> Result<Asked, Refused> {
    let mut reader = BufReader::new(stream);
    let mut left = MOST_HEAD;
    let first = head_line(&mut reader, &mut left)?;
    let mut parts = first.split(' ');
    let (Some(method), Some(target), Some(version), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(refused(400, "The request could not be read."));
    };
    let method_is_plain = !method.is_empty() && method.bytes().all(|b| b.is_ascii_uppercase());
    if !method_is_plain || !version.starts_with("HTTP/1.") {
        return Err(refused(400, "The request could not be read."));
    }
    let nowhere = || refused(404, "The app knows no provider at this address.");
    let path = target.strip_prefix('/').ok_or_else(nowhere)?;
    let (provider, rest) = path.split_once('/').ok_or_else(nowhere)?;
    if !is_a_route(provider) || rest.chars().any(|c| c.is_control() || c == ' ') {
        return Err(nowhere());
    }

    let mut headers = Vec::new();
    loop {
        let line = head_line(&mut reader, &mut left)?;
        if line.is_empty() {
            break;
        }
        let (name, value) = line
            .split_once(':')
            .ok_or_else(|| refused(400, "The request could not be read."))?;
        headers.push((name.trim().to_ascii_lowercase(), value.trim().to_owned()));
    }

    let value_of = |name: &str| {
        headers
            .iter()
            .find(|(header, _)| header == name)
            .map(|(_, value)| value.as_str())
    };
    let body = if value_of("transfer-encoding").is_some_and(|value| value.contains("chunked")) {
        body_in_pieces(&mut reader)?
    } else if let Some(length) = value_of("content-length") {
        let length: usize = length
            .parse()
            .map_err(|_| refused(400, "The request could not be read."))?;
        if length > MOST_BODY {
            return Err(refused(
                413,
                "The request is larger than the app passes on.",
            ));
        }
        let mut body = vec![0; length];
        reader
            .read_exact(&mut body)
            .map_err(|_| refused(400, "The request's body was cut short."))?;
        body
    } else {
        Vec::new()
    };

    Ok(Asked {
        method: method.to_owned(),
        provider: provider.to_owned(),
        rest: rest.to_owned(),
        headers,
        body,
    })
}

/// Sends the engine's request on to the provider, with the key where the
/// pass was. Refuses, without reaching the provider, a request that does
/// not carry the pass, names no known provider, or has no key saved.
fn send_on(
    asked: Asked,
    pass: &Credential,
    routes: &Routes,
    keys: &Keys,
    agent: &ureq::Agent,
) -> Result<(http::Response<ureq::Body>, Credential), Refused> {
    let pass = pass.expose();
    let carries_the_pass =
        asked.headers.iter().any(|(_, value)| value.contains(pass)) || asked.rest.contains(pass);
    if !carries_the_pass {
        return Err(refused(
            401,
            "This request did not come from the app's own engine.",
        ));
    }
    let upstream = routes
        .lock()
        .ok()
        .and_then(|routes| routes.get(&asked.provider).cloned())
        .ok_or_else(|| refused(404, "The app knows no provider at this address."))?;
    let credential = keys(&asked.provider)
        .map_err(|problem| (500, problem))?
        .ok_or_else(|| {
            refused(
                401,
                "No key is saved for this provider. Save one on the Providers screen.",
            )
        })?;
    let key = credential.expose();
    // No part of an error may say the key. The address can hold it, where
    // a provider takes its key after a question mark.
    let without_key = |text: String| text.replace(key, "(the key)");

    let address = upstream.under(&asked.rest.replace(pass, key));
    let mut request = http::Request::builder()
        .method(asked.method.as_str())
        .uri(address.as_str());
    for (name, value) in &asked.headers {
        if NOT_PASSED_ON.contains(&name.as_str()) {
            continue;
        }
        request = request.header(name.as_str(), value.replace(pass, key));
    }
    let could_not_be_sent = |error: http::Error| {
        (
            502,
            without_key(format!(
                "The request to the provider could not be written: {error}."
            )),
        )
    };
    let did_not_answer = |error: ureq::Error| {
        (
            502,
            without_key(format!("The provider did not answer: {error}.")),
        )
    };
    let answer = if asked.body.is_empty() {
        let request = request.body(()).map_err(could_not_be_sent)?;
        agent.run(request).map_err(did_not_answer)?
    } else {
        let request = request.body(asked.body).map_err(could_not_be_sent)?;
        agent.run(request).map_err(did_not_answer)?
    };
    // The key goes along, so that it can be taken out of the answer.
    Ok((answer, credential))
}

/// What stands where the key was, in anything a provider sends back.
const IN_PLACE_OF_THE_KEY: &[u8] = b"(the key)";

/// Takes the key out of a provider's answer as it passes. A provider may
/// repeat the key it was sent, in an error for example, and the engine
/// shows and keeps what a provider says. The answer arrives in pieces and
/// the key may lie across two of them, so the end of each piece is held
/// back for as long as it could be the beginning of the key.
struct WithoutKey<'a> {
    key: &'a [u8],
    held: Vec<u8>,
}

impl<'a> WithoutKey<'a> {
    fn new(key: &'a str) -> Self {
        Self {
            key: key.as_bytes(),
            held: Vec::new(),
        }
    }

    /// Takes the next piece and returns what can be passed on now.
    fn pass(&mut self, piece: &[u8]) -> Vec<u8> {
        if self.key.is_empty() {
            return piece.to_vec();
        }
        self.held.extend_from_slice(piece);
        let mut out = Vec::with_capacity(self.held.len());
        let mut from = 0;
        while let Some(at) = find(&self.held[from..], self.key) {
            out.extend_from_slice(&self.held[from..from + at]);
            out.extend_from_slice(IN_PLACE_OF_THE_KEY);
            from += at + self.key.len();
        }
        // The longest end of what is left that the key could begin with.
        let rest = &self.held[from..];
        let most = rest.len().min(self.key.len() - 1);
        let keep = (1..=most)
            .rev()
            .find(|&length| rest.ends_with(&self.key[..length]))
            .unwrap_or(0);
        out.extend_from_slice(&rest[..rest.len() - keep]);
        self.held = rest[rest.len() - keep..].to_vec();
        out
    }

    /// A whole text at once, with the key taken out.
    fn whole(mut self, text: &[u8]) -> Vec<u8> {
        let mut out = self.pass(text);
        out.extend_from_slice(&self.end());
        out
    }

    /// The answer has ended: what was held back was not the key.
    fn end(&mut self) -> Vec<u8> {
        std::mem::take(&mut self.held)
    }
}

/// Where `needle` first is in `hay`.
fn find(hay: &[u8], needle: &[u8]) -> Option<usize> {
    hay.windows(needle.len())
        .position(|window| window == needle)
}

/// Tells the engine why its request went no further, the way providers
/// word an error, so that the engine shows the sentence to the user.
fn write_refusal(mut stream: &TcpStream, (status, message): Refused) {
    let body = serde_json::json!({ "error": { "message": message, "type": "app" } }).to_string();
    let _ = write!(
        stream,
        "HTTP/1.1 {status} Refused\r\nContent-Type: application/json\r\n\
         Content-Length: {}\r\nConnection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.flush();
}

/// Passes the provider's answer back to the engine, each piece as it
/// arrives, so that a reply shows while it is being written. The key is
/// taken out of it wherever the provider repeats it.
fn write_answer(mut stream: &TcpStream, answer: http::Response<ureq::Body>, key: &str) {
    let (parts, body) = answer.into_parts();
    let mut head = format!(
        "HTTP/1.1 {} {}\r\n",
        parts.status.as_u16(),
        parts.status.canonical_reason().unwrap_or("Answered")
    )
    .into_bytes();
    for (name, value) in &parts.headers {
        if NOT_PASSED_ON.contains(&name.as_str()) {
            continue;
        }
        head.extend_from_slice(name.as_str().as_bytes());
        head.extend_from_slice(b": ");
        head.extend_from_slice(&WithoutKey::new(key).whole(value.as_bytes()));
        head.extend_from_slice(b"\r\n");
    }
    // The end of the connection is the end of the answer.
    head.extend_from_slice(b"Connection: close\r\n\r\n");
    if stream.write_all(&head).is_err() {
        return;
    }
    let mut reader = body.into_reader();
    let mut piece = [0u8; 8192];
    let mut without = WithoutKey::new(key);
    loop {
        match reader.read(&mut piece) {
            Ok(0) | Err(_) => break,
            Ok(read) => {
                let clean = without.pass(&piece[..read]);
                if stream.write_all(&clean).is_err() || stream.flush().is_err() {
                    return;
                }
            }
        }
    }
    let _ = stream.write_all(&without.end());
    let _ = stream.flush();
}

/// One connection from the engine: one request and its answer.
fn serve(stream: TcpStream, pass: &Credential, routes: &Routes, keys: &Keys, agent: &ureq::Agent) {
    let _ = stream.set_read_timeout(Some(ENGINE_LIMIT));
    let _ = stream.set_write_timeout(Some(ENGINE_LIMIT));
    let _ = stream.set_nodelay(true);
    match read_request(&stream).and_then(|asked| send_on(asked, pass, routes, keys, agent)) {
        Ok((answer, key)) => write_answer(&stream, answer, key.expose()),
        Err(refusal) => write_refusal(&stream, refusal),
    }
    let _ = stream.shutdown(Shutdown::Both);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc;

    const KEY: &str = "sk-stand-in-0123456789-not-a-real-key";

    /// What a pretend provider saw of one request.
    #[derive(Debug, Clone)]
    struct Seen {
        first_line: String,
        headers: Vec<(String, String)>,
        body: String,
    }

    impl Seen {
        fn header(&self, name: &str) -> Option<&str> {
            self.headers
                .iter()
                .find(|(header, _)| header == name)
                .map(|(_, value)| value.as_str())
        }
    }

    /// A pretend provider on this machine. It answers each request with
    /// what `answer` writes, and reports what it saw.
    fn provider(
        answer: impl Fn(&Seen, &mut TcpStream) + Send + 'static,
    ) -> (Upstream, mpsc::Receiver<Seen>) {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).expect("a port");
        let port = listener.local_addr().expect("an address").port();
        let (tell, told) = mpsc::channel();
        thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut reader = BufReader::new(stream.try_clone().expect("a second handle"));
                let mut first_line = String::new();
                if reader.read_line(&mut first_line).unwrap_or(0) == 0 {
                    continue;
                }
                let mut headers = Vec::new();
                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).expect("a header");
                    let line = line.trim_end();
                    if line.is_empty() {
                        break;
                    }
                    let (name, value) = line.split_once(':').expect("a header");
                    headers.push((name.to_ascii_lowercase(), value.trim().to_owned()));
                }
                let length = headers
                    .iter()
                    .find(|(name, _)| name == "content-length")
                    .and_then(|(_, value)| value.parse::<usize>().ok())
                    .unwrap_or(0);
                let mut body = vec![0; length];
                reader.read_exact(&mut body).expect("the body");
                let seen = Seen {
                    first_line: first_line.trim_end().to_owned(),
                    headers,
                    body: String::from_utf8_lossy(&body).into_owned(),
                };
                answer(&seen, &mut stream);
                let _ = tell.send(seen);
                let _ = stream.shutdown(Shutdown::Both);
            }
        });
        (
            Upstream::parse(&format!("http://127.0.0.1:{port}/v1")).expect("an address"),
            told,
        )
    }

    fn plain_answer(status: &str, body: &str) -> String {
        format!(
            "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
            body.len()
        )
    }

    fn keys_of(list: &[(&str, &str)]) -> Keys {
        let list: Vec<(String, String)> = list
            .iter()
            .map(|(name, key)| ((*name).to_owned(), (*key).to_owned()))
            .collect();
        Arc::new(move |provider: &str| {
            list.iter()
                .find(|(name, _)| name == provider)
                .map(|(_, key)| Credential::new(key.clone()))
                .transpose()
        })
    }

    /// Sends raw text to the listener and returns everything it answers.
    fn ask(outbound: &Outbound, request: &str) -> String {
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, outbound.port())).expect("open");
        stream.write_all(request.as_bytes()).expect("sent");
        let mut answer = String::new();
        let _ = stream.read_to_string(&mut answer);
        answer
    }

    fn post(outbound: &Outbound, path: &str, bearer: &str, body: &str) -> String {
        ask(
            outbound,
            &format!(
                "POST {path} HTTP/1.1\r\nHost: 127.0.0.1\r\nAuthorization: Bearer {bearer}\r\n\
                 Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            ),
        )
    }

    #[test]
    fn a_request_with_the_pass_reaches_the_provider_with_the_key_in_its_place() {
        let (upstream, told) = provider(|_, stream| {
            let _ = stream.write_all(plain_answer("200 OK", r#"{"ok":true}"#).as_bytes());
        });
        let outbound = Outbound::start(keys_of(&[("standin", KEY)])).expect("listening");
        outbound.set_routes([("standin".to_owned(), upstream)]);

        let answer = post(
            &outbound,
            "/standin/chat/completions?stream=true",
            outbound.pass(),
            r#"{"model":"alpha"}"#,
        );

        assert!(answer.starts_with("HTTP/1.1 200 "), "{answer}");
        assert!(answer.ends_with(r#"{"ok":true}"#), "{answer}");
        let seen = told
            .recv_timeout(Duration::from_secs(5))
            .expect("the provider was asked");
        assert_eq!(
            seen.first_line,
            "POST /v1/chat/completions?stream=true HTTP/1.1"
        );
        assert_eq!(
            seen.header("authorization"),
            Some(format!("Bearer {KEY}").as_str())
        );
        assert_eq!(seen.header("content-type"), Some("application/json"));
        assert_eq!(seen.body, r#"{"model":"alpha"}"#);
        // The pass itself goes no further than this machine.
        assert!(!format!("{seen:?}").contains(outbound.pass()));
        // The key does not come back to the engine.
        assert!(!answer.contains(KEY));
    }

    #[test]
    fn the_key_is_put_wherever_the_engine_put_the_pass() {
        let (upstream, told) = provider(|_, stream| {
            let _ = stream.write_all(plain_answer("200 OK", "{}").as_bytes());
        });
        let outbound = Outbound::start(keys_of(&[("other", KEY)])).expect("listening");
        outbound.set_routes([("other".to_owned(), upstream)]);

        // Some providers take the key in a header of their own.
        let answer = ask(
            &outbound,
            &format!(
                "GET /other/models HTTP/1.1\r\nHost: 127.0.0.1\r\nx-api-key: {}\r\n\r\n",
                outbound.pass()
            ),
        );

        assert!(answer.starts_with("HTTP/1.1 200 "), "{answer}");
        let seen = told
            .recv_timeout(Duration::from_secs(5))
            .expect("the provider was asked");
        assert_eq!(seen.first_line, "GET /v1/models HTTP/1.1");
        assert_eq!(seen.header("x-api-key"), Some(KEY));
    }

    #[test]
    fn a_request_without_the_pass_never_reaches_the_provider() {
        let (upstream, told) = provider(|_, stream| {
            let _ = stream.write_all(plain_answer("200 OK", "{}").as_bytes());
        });
        let outbound = Outbound::start(keys_of(&[("standin", KEY)])).expect("listening");
        outbound.set_routes([("standin".to_owned(), upstream)]);

        for bearer in ["", "none", "pass-0000", KEY] {
            let answer = post(&outbound, "/standin/chat/completions", bearer, "{}");
            assert!(answer.starts_with("HTTP/1.1 401 "), "{bearer}: {answer}");
            assert!(!answer.contains(KEY), "{answer}");
        }
        assert!(told.recv_timeout(Duration::from_millis(300)).is_err());
    }

    #[test]
    fn a_provider_the_app_does_not_know_or_has_no_key_for_is_refused() {
        let (upstream, told) = provider(|_, stream| {
            let _ = stream.write_all(plain_answer("200 OK", "{}").as_bytes());
        });
        let outbound = Outbound::start(keys_of(&[])).expect("listening");
        outbound.set_routes([("standin".to_owned(), upstream)]);

        let unknown = post(
            &outbound,
            "/elsewhere/chat/completions",
            outbound.pass(),
            "{}",
        );
        assert!(unknown.starts_with("HTTP/1.1 404 "), "{unknown}");

        let no_key = post(
            &outbound,
            "/standin/chat/completions",
            outbound.pass(),
            "{}",
        );
        assert!(no_key.starts_with("HTTP/1.1 401 "), "{no_key}");
        assert!(no_key.contains("No key is saved"), "{no_key}");

        for path in [
            "/",
            "/standin",
            "http://example.com/standin/x",
            "/Stand_In/x",
        ] {
            let answer = post(&outbound, path, outbound.pass(), "{}");
            assert!(answer.starts_with("HTTP/1.1 404 "), "{path}: {answer}");
        }
        assert!(told.recv_timeout(Duration::from_millis(300)).is_err());
    }

    #[test]
    fn a_key_that_is_removed_stops_working_at_once() {
        let (upstream, _told) = provider(|_, stream| {
            let _ = stream.write_all(plain_answer("200 OK", "{}").as_bytes());
        });
        let there = Arc::new(AtomicBool::new(true));
        let asked = Arc::clone(&there);
        let keys: Keys = Arc::new(move |_| {
            if asked.load(Ordering::SeqCst) {
                Credential::new(KEY.to_owned()).map(Some)
            } else {
                Ok(None)
            }
        });
        let outbound = Outbound::start(keys).expect("listening");
        outbound.set_routes([("standin".to_owned(), upstream)]);

        let with = post(
            &outbound,
            "/standin/chat/completions",
            outbound.pass(),
            "{}",
        );
        assert!(with.starts_with("HTTP/1.1 200 "), "{with}");
        there.store(false, Ordering::SeqCst);
        let without = post(
            &outbound,
            "/standin/chat/completions",
            outbound.pass(),
            "{}",
        );
        assert!(without.starts_with("HTTP/1.1 401 "), "{without}");
    }

    #[test]
    fn the_providers_own_refusal_is_passed_back_as_it_is() {
        let (upstream, _told) = provider(|_, stream| {
            let _ = stream.write_all(
                plain_answer(
                    "401 Unauthorized",
                    r#"{"error":{"message":"Incorrect API key provided."}}"#,
                )
                .as_bytes(),
            );
        });
        let outbound = Outbound::start(keys_of(&[("standin", KEY)])).expect("listening");
        outbound.set_routes([("standin".to_owned(), upstream)]);

        let answer = post(
            &outbound,
            "/standin/chat/completions",
            outbound.pass(),
            "{}",
        );

        assert!(answer.starts_with("HTTP/1.1 401 "), "{answer}");
        assert!(answer.contains("Incorrect API key provided."), "{answer}");
    }

    #[test]
    fn a_provider_that_repeats_the_key_does_not_get_it_back_to_the_engine() {
        // The pretend provider says the key it was sent in its error, in
        // the body and in a header, as some do.
        let (upstream, _told) = provider(|seen, stream| {
            let sent = seen
                .header("authorization")
                .unwrap_or_default()
                .trim_start_matches("Bearer ")
                .to_owned();
            let body = format!(
                r#"{{"error":{{"message":"Incorrect API key provided: {sent}. Was it {sent}?"}}}}"#
            );
            let _ = stream.write_all(
                format!(
                    "HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\n\
                     X-Key-Seen: {sent}\r\nContent-Length: {}\r\n\r\n{body}",
                    body.len()
                )
                .as_bytes(),
            );
        });
        let outbound = Outbound::start(keys_of(&[("standin", KEY)])).expect("listening");
        outbound.set_routes([("standin".to_owned(), upstream)]);

        let answer = post(
            &outbound,
            "/standin/chat/completions",
            outbound.pass(),
            "{}",
        );

        assert!(answer.starts_with("HTTP/1.1 401 "), "{answer}");
        assert!(!answer.contains(KEY), "{answer}");
        // The provider's own words are kept, with the key's place marked.
        assert!(
            answer.contains("Incorrect API key provided: (the key). Was it (the key)?"),
            "{answer}"
        );
        assert!(
            answer.to_lowercase().contains("x-key-seen: (the key)"),
            "{answer}"
        );
    }

    #[test]
    fn a_key_that_arrives_in_two_pieces_of_a_streamed_answer_is_still_taken_out() {
        let (upstream, _told) = provider(|_, stream| {
            let (first, second) = KEY.split_at(KEY.len() / 2);
            let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\n");
            let _ = stream.write_all(format!("data: before {first}").as_bytes());
            let _ = stream.flush();
            thread::sleep(Duration::from_millis(200));
            let _ = stream.write_all(format!("{second} after\n\n").as_bytes());
            let _ = stream.flush();
        });
        let outbound = Outbound::start(keys_of(&[("standin", KEY)])).expect("listening");
        outbound.set_routes([("standin".to_owned(), upstream)]);

        let answer = post(
            &outbound,
            "/standin/chat/completions",
            outbound.pass(),
            "{}",
        );

        assert!(!answer.contains(KEY), "{answer}");
        assert!(
            answer.ends_with("data: before (the key) after\n\n"),
            "{answer}"
        );
    }

    #[test]
    fn the_key_is_taken_out_however_the_answer_is_cut_into_pieces() {
        let text = format!(
            "a{KEY}b{KEY}{KEY}c sk-stand-in-012 almost {}",
            &KEY[..KEY.len() - 1]
        );
        let expected = format!(
            "a(the key)b(the key)(the key)c sk-stand-in-012 almost {}",
            &KEY[..KEY.len() - 1]
        );
        for size in 1..=text.len() {
            let mut without = WithoutKey::new(KEY);
            let mut out = Vec::new();
            for piece in text.as_bytes().chunks(size) {
                out.extend(without.pass(piece));
                // Nothing passed on so far holds the key.
                assert!(find(&out, KEY.as_bytes()).is_none());
            }
            out.extend(without.end());
            assert_eq!(String::from_utf8_lossy(&out), expected, "pieces of {size}");
        }
        // What is not the key is passed on at once, not held back.
        let mut without = WithoutKey::new(KEY);
        assert_eq!(without.pass(b"data: hello\n\n"), b"data: hello\n\n");
    }

    #[test]
    fn a_redirect_is_not_followed_so_the_key_goes_nowhere_else() {
        let (elsewhere, told_elsewhere) = provider(|_, stream| {
            let _ = stream.write_all(plain_answer("200 OK", "{}").as_bytes());
        });
        let target = elsewhere.under("chat/completions");
        let (upstream, _told) = provider(move |_, stream| {
            let _ = stream.write_all(
                format!("HTTP/1.1 307 Temporary Redirect\r\nLocation: {target}\r\nContent-Length: 0\r\n\r\n")
                    .as_bytes(),
            );
        });
        let outbound = Outbound::start(keys_of(&[("standin", KEY)])).expect("listening");
        outbound.set_routes([("standin".to_owned(), upstream)]);

        let answer = post(
            &outbound,
            "/standin/chat/completions",
            outbound.pass(),
            "{}",
        );

        assert!(answer.starts_with("HTTP/1.1 307 "), "{answer}");
        assert!(told_elsewhere
            .recv_timeout(Duration::from_millis(300))
            .is_err());
    }

    #[test]
    fn an_answer_is_passed_back_piece_by_piece_as_it_arrives() {
        let (go_on, wait) = mpsc::channel::<()>();
        let (upstream, _told) = provider(move |_, stream| {
            let _ = stream.write_all(
                b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\
                  Transfer-Encoding: chunked\r\n\r\n",
            );
            let _ = stream.write_all(b"d\r\ndata: first\n\n\r\n");
            let _ = stream.flush();
            // The second piece is held back until the test has seen the first.
            let _ = wait.recv_timeout(Duration::from_secs(10));
            let _ = stream.write_all(b"e\r\ndata: second\n\n\r\n0\r\n\r\n");
        });
        let outbound = Outbound::start(keys_of(&[("standin", KEY)])).expect("listening");
        outbound.set_routes([("standin".to_owned(), upstream)]);

        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, outbound.port())).expect("open");
        stream
            .set_read_timeout(Some(Duration::from_secs(10)))
            .expect("a limit");
        write!(
            stream,
            "POST /standin/chat/completions HTTP/1.1\r\nAuthorization: Bearer {}\r\n\
             Content-Length: 2\r\n\r\n{{}}",
            outbound.pass()
        )
        .expect("sent");

        let mut so_far = String::new();
        let mut piece = [0u8; 1024];
        while !so_far.contains("data: first") {
            let read = stream.read(&mut piece).expect("the first piece arrives");
            assert!(read > 0, "the answer ended early: {so_far}");
            so_far.push_str(&String::from_utf8_lossy(&piece[..read]));
        }
        assert!(!so_far.contains("data: second"));
        assert!(so_far.contains("text/event-stream"), "{so_far}");

        go_on.send(()).expect("the provider goes on");
        let mut rest = String::new();
        let _ = stream.read_to_string(&mut rest);
        assert!(rest.contains("data: second"), "{rest}");
    }

    #[test]
    fn a_body_sent_in_pieces_is_put_together() {
        let (upstream, told) = provider(|_, stream| {
            let _ = stream.write_all(plain_answer("200 OK", "{}").as_bytes());
        });
        let outbound = Outbound::start(keys_of(&[("standin", KEY)])).expect("listening");
        outbound.set_routes([("standin".to_owned(), upstream)]);

        let answer = ask(
            &outbound,
            &format!(
                "POST /standin/chat/completions HTTP/1.1\r\nAuthorization: Bearer {}\r\n\
                 Transfer-Encoding: chunked\r\n\r\n5\r\nhello\r\n7\r\n, there\r\n0\r\n\r\n",
                outbound.pass()
            ),
        );

        assert!(answer.starts_with("HTTP/1.1 200 "), "{answer}");
        let seen = told
            .recv_timeout(Duration::from_secs(5))
            .expect("the provider was asked");
        assert_eq!(seen.body, "hello, there");
    }

    #[test]
    fn a_provider_that_is_not_there_gives_an_error_without_the_key() {
        // A port that nothing listens on.
        let port = {
            let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).expect("a port");
            listener.local_addr().expect("an address").port()
        };
        let upstream = Upstream::parse(&format!("http://127.0.0.1:{port}")).expect("an address");
        let outbound = Outbound::start(keys_of(&[("standin", KEY)])).expect("listening");
        outbound.set_routes([("standin".to_owned(), upstream)]);

        // The pass is in the address here, so the key is too.
        let answer = ask(
            &outbound,
            &format!(
                "GET /standin/models?key={} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
                outbound.pass()
            ),
        );

        assert!(answer.starts_with("HTTP/1.1 502 "), "{answer}");
        assert!(answer.contains("did not answer"), "{answer}");
        assert!(!answer.contains(KEY), "{answer}");
        assert!(!answer.contains(outbound.pass()), "{answer}");
    }

    #[test]
    fn every_start_has_a_new_pass_and_the_listener_closes_when_dropped() {
        let first = Outbound::start(keys_of(&[])).expect("listening");
        let second = Outbound::start(keys_of(&[])).expect("listening");
        assert_ne!(first.pass(), second.pass());
        assert_eq!(first.pass().len(), "pass-".len() + 64);
        assert_eq!(
            first.address_of("openai"),
            format!("http://127.0.0.1:{}/openai", first.port())
        );

        let port = first.port();
        drop(first);
        let limit = std::time::Instant::now() + Duration::from_secs(5);
        let closed = loop {
            let open = TcpStream::connect_timeout(
                &SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
                Duration::from_millis(200),
            )
            .is_ok();
            if !open || std::time::Instant::now() > limit {
                break !open;
            }
            thread::sleep(Duration::from_millis(50));
        };
        assert!(closed, "the listener is still open");
    }

    #[test]
    fn an_address_is_http_or_https_with_a_host_and_nothing_hidden_in_it() {
        for (typed, kept) in [
            ("https://api.example.com/v1", "https://api.example.com/v1"),
            ("https://api.example.com/v1/", "https://api.example.com/v1"),
            ("  http://192.168.1.20:8080  ", "http://192.168.1.20:8080"),
            ("http://localhost:1234/v1", "http://localhost:1234/v1"),
            ("https://[::1]:8443/api", "https://[::1]:8443/api"),
            ("https://example.com", "https://example.com"),
        ] {
            assert_eq!(Upstream::parse(typed).expect(typed).text(), kept);
        }
        for typed in [
            "",
            "api.example.com/v1",
            "ftp://example.com",
            "file:///etc/passwd",
            "https://",
            "https:///v1",
            "https://user:secret@example.com/v1",
            "https://example.com/v1?key=abc",
            "https://example.com/v1#part",
            "https://example.com:0/v1",
            "https://example.com:99999/v1",
            "https://example.com:port/v1",
            "https://exa mple.com/v1",
            "https://example.com/a b",
            "https://example.com/\"v1\"",
            "https://-example.com",
        ] {
            assert!(Upstream::parse(typed).is_err(), "{typed}");
        }
        assert!(Upstream::parse(&format!("https://example.com/{}", "a".repeat(300))).is_err());
        assert!(Upstream::parse("https://example.com")
            .expect("ok")
            .is_encrypted());
        assert!(!Upstream::parse("http://example.com")
            .expect("ok")
            .is_encrypted());
    }

    #[test]
    fn a_provider_is_named_in_small_letters_digits_and_dashes() {
        for name in ["openai", "custom-12", "a"] {
            assert!(is_a_route(name), "{name}");
        }
        for name in ["", "Open", "a/b", "a.b", "a b", "ä", &"a".repeat(65)] {
            assert!(!is_a_route(name), "{name}");
        }
    }
}
