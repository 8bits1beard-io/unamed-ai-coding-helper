// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! Carries the interface's requests to the engine and the engine's replies
//! back, a piece at a time (decision D44).
//!
//! The interface runs the engine's client package but is never given the
//! engine's address or its password. It names a method, a path and a body.
//! The backend adds the address and the password, sends the request, and
//! hands the reply back in pieces as the interface asks for them, so that a
//! reply which streams for minutes is seen as it arrives.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};
use std::net::TcpStream;
use std::sync::{Arc, Mutex};

use crate::engine::{self, Closer, Secret};

/// The most bytes handed over in one piece.
const PIECE_LIMIT: usize = 64 * 1024;

/// The most replies that may be open at once. A screen needs a handful.
const OPEN_LIMIT: usize = 64;

/// How much of a reply's body is still to come.
#[derive(Debug, PartialEq)]
enum Rest {
    /// The reply said how long it is. This many bytes are left.
    Counted(usize),
    /// The reply comes in pieces that each say their own length.
    Pieces {
        left_in_piece: usize,
    },
    /// The reply ends when the connection does.
    UntilClosed,
    Finished,
}

/// A reply from the engine whose body is read as it arrives.
#[derive(Debug)]
pub struct Reply<R: Read> {
    source: BufReader<R>,
    status: u16,
    content_type: Option<String>,
    rest: Rest,
}

fn broken() -> String {
    "the engine's answer could not be read".to_owned()
}

fn ended_early() -> String {
    "the engine's answer stopped before its end".to_owned()
}

impl<R: Read> Reply<R> {
    /// Reads the head of a reply. The body is left for `next`.
    pub fn begin(source: R) -> Result<Self, String> {
        let mut source = BufReader::new(source);
        let mut line = String::new();
        source.read_line(&mut line).map_err(|_| broken())?;
        let status = line
            .split(' ')
            .nth(1)
            .and_then(|code| code.trim().parse().ok())
            .ok_or_else(broken)?;

        let mut content_type = None;
        let mut rest = Rest::UntilClosed;
        loop {
            line.clear();
            if source.read_line(&mut line).map_err(|_| broken())? == 0 {
                return Err(ended_early());
            }
            let header = line.trim_end();
            if header.is_empty() {
                break;
            }
            let (name, value) = header.split_once(':').ok_or_else(broken)?;
            let value = value.trim();
            match name.to_ascii_lowercase().as_str() {
                "content-type" => content_type = Some(value.to_owned()),
                "content-length" => {
                    // A reply that says it comes in pieces is read that way.
                    if !matches!(rest, Rest::Pieces { .. }) {
                        rest = Rest::Counted(value.parse().map_err(|_| broken())?);
                    }
                }
                "transfer-encoding" if value.to_ascii_lowercase().contains("chunked") => {
                    rest = Rest::Pieces { left_in_piece: 0 };
                }
                _ => {}
            }
        }
        // These kinds of reply never have a body, whatever their head says.
        if matches!(status, 100..=199 | 204 | 304) {
            rest = Rest::Finished;
        }
        Ok(Self {
            source,
            status,
            content_type,
            rest,
        })
    }

    pub fn status(&self) -> u16 {
        self.status
    }

    pub fn content_type(&self) -> Option<&str> {
        self.content_type.as_deref()
    }

    fn read_up_to(&mut self, limit: usize) -> Result<Vec<u8>, String> {
        let mut bytes = vec![0; limit.min(PIECE_LIMIT)];
        let count = self
            .source
            .read(&mut bytes)
            .map_err(|error| format!("the engine's answer stopped: {error}"))?;
        bytes.truncate(count);
        Ok(bytes)
    }

    /// The length of the next piece, from the line that announces it.
    fn next_piece_length(&mut self) -> Result<usize, String> {
        let mut line = String::new();
        loop {
            line.clear();
            if self.source.read_line(&mut line).map_err(|_| broken())? == 0 {
                return Err(ended_early());
            }
            // The line that ends the piece before comes first.
            if !line.trim().is_empty() {
                break;
            }
        }
        let digits = line.split(';').next().unwrap_or_default().trim();
        usize::from_str_radix(digits, 16).map_err(|_| broken())
    }

    /// The next bytes of the body, as soon as any have arrived. `None` at
    /// the end. Never an empty piece.
    pub fn next_piece(&mut self) -> Result<Option<Vec<u8>>, String> {
        loop {
            match self.rest {
                Rest::Finished | Rest::Counted(0) => {
                    self.rest = Rest::Finished;
                    return Ok(None);
                }
                Rest::Counted(left) => {
                    let bytes = self.read_up_to(left)?;
                    if bytes.is_empty() {
                        return Err(ended_early());
                    }
                    self.rest = Rest::Counted(left - bytes.len());
                    return Ok(Some(bytes));
                }
                Rest::Pieces { left_in_piece: 0 } => {
                    let length = self.next_piece_length()?;
                    if length == 0 {
                        self.rest = Rest::Finished;
                        return Ok(None);
                    }
                    self.rest = Rest::Pieces {
                        left_in_piece: length,
                    };
                }
                Rest::Pieces { left_in_piece } => {
                    let bytes = self.read_up_to(left_in_piece)?;
                    if bytes.is_empty() {
                        return Err(ended_early());
                    }
                    self.rest = Rest::Pieces {
                        left_in_piece: left_in_piece - bytes.len(),
                    };
                    return Ok(Some(bytes));
                }
                Rest::UntilClosed => {
                    let bytes = self.read_up_to(PIECE_LIMIT)?;
                    if bytes.is_empty() {
                        self.rest = Rest::Finished;
                        return Ok(None);
                    }
                    return Ok(Some(bytes));
                }
            }
        }
    }
}

/// What the interface is told when a reply opens. It holds no secret.
#[derive(Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Opened {
    /// The name by which the interface asks for the reply's pieces.
    pub id: u64,
    pub status: u16,
    pub content_type: Option<String>,
}

struct Open {
    reply: Arc<Mutex<Reply<TcpStream>>>,
    closer: Closer,
}

#[derive(Default)]
struct Table {
    last: u64,
    open: HashMap<u64, Open>,
}

/// The replies that are open between the interface and the engine.
#[derive(Default)]
pub struct Relay {
    table: Mutex<Table>,
}

impl Relay {
    fn table(&self) -> std::sync::MutexGuard<'_, Table> {
        // A thread that failed while holding the table leaves it usable.
        self.table
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Sends a request to the engine on `port` and opens its reply.
    pub fn open(
        &self,
        port: u16,
        password: &Secret,
        method: &str,
        path: &str,
        body: Option<&str>,
    ) -> Result<Opened, String> {
        if self.table().open.len() >= OPEN_LIMIT {
            return Err("too many requests to the engine are open at once".to_owned());
        }
        let (stream, closer) = engine::send(port, password, method, path, body)?;
        let reply = Reply::begin(stream)?;
        closer.wait_without_limit()?;
        let status = reply.status();
        let content_type = reply.content_type().map(str::to_owned);

        let mut table = self.table();
        table.last += 1;
        let id = table.last;
        table.open.insert(
            id,
            Open {
                reply: Arc::new(Mutex::new(reply)),
                closer,
            },
        );
        Ok(Opened {
            id,
            status,
            content_type,
        })
    }

    /// The next piece of an open reply, waiting until there is one. An
    /// empty piece means the reply has ended, and it is then closed.
    pub fn read(&self, id: u64) -> Result<Vec<u8>, String> {
        let reply = self
            .table()
            .open
            .get(&id)
            .map(|open| Arc::clone(&open.reply))
            .ok_or_else(|| "this reply from the engine is not open".to_owned())?;
        // The table is not held while waiting, so other replies go on.
        let next = reply
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .next_piece();
        match next {
            Ok(Some(bytes)) => Ok(bytes),
            Ok(None) => {
                self.close(id);
                Ok(Vec::new())
            }
            Err(problem) => {
                self.close(id);
                Err(problem)
            }
        }
    }

    /// Closes a reply, read to its end or not. A read that is waiting for
    /// it ends. Safe to call for a reply that is already closed.
    pub fn close(&self, id: u64) {
        if let Some(open) = self.table().open.remove(&id) {
            open.closer.close();
        }
    }

    /// Closes every open reply.
    pub fn close_all(&self) {
        let open: Vec<Open> = self.table().open.drain().map(|(_, open)| open).collect();
        for open in open {
            open.closer.close();
        }
    }

    /// How many replies are open.
    pub fn open_count(&self) -> usize {
        self.table().open.len()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A source that hands its bytes over a few at a time, as a network does.
    struct Trickle {
        bytes: Vec<u8>,
        at: usize,
        step: usize,
    }

    impl Read for Trickle {
        fn read(&mut self, into: &mut [u8]) -> std::io::Result<usize> {
            let count = self.step.min(into.len()).min(self.bytes.len() - self.at);
            into[..count].copy_from_slice(&self.bytes[self.at..self.at + count]);
            self.at += count;
            Ok(count)
        }
    }

    fn reply(raw: &str, step: usize) -> Result<Reply<Trickle>, String> {
        Reply::begin(Trickle {
            bytes: raw.as_bytes().to_vec(),
            at: 0,
            step,
        })
    }

    fn whole_body(reply: &mut Reply<Trickle>) -> Result<String, String> {
        let mut body = Vec::new();
        while let Some(bytes) = reply.next_piece()? {
            assert!(!bytes.is_empty(), "a piece is never empty");
            body.extend_from_slice(&bytes);
        }
        Ok(String::from_utf8(body).expect("the test bodies are text"))
    }

    #[test]
    fn the_head_gives_the_status_and_the_kind_of_content() {
        let reply = reply(
            "HTTP/1.1 201 Created\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}",
            7,
        )
        .expect("the reply is read");
        assert_eq!(reply.status(), 201);
        assert_eq!(reply.content_type(), Some("application/json"));
    }

    #[test]
    fn a_counted_body_is_read_to_its_length_and_no_further() {
        for step in [1, 3, 1000] {
            let mut reply = reply(
                "HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhelloEXTRA",
                step,
            )
            .expect("the reply is read");
            assert_eq!(whole_body(&mut reply).as_deref(), Ok("hello"));
            assert_eq!(reply.next_piece(), Ok(None), "the end is reported again");
        }
    }

    #[test]
    fn a_body_in_pieces_is_handed_over_as_the_pieces_arrive() {
        let raw = "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n\
                   6\r\ndata: \r\nb;note=1\r\none\n\ndata: \r\n3\r\ntwo\r\n0\r\n\r\n";
        for step in [1, 2, 5, 1000] {
            let mut reply = reply(raw, step).expect("the reply is read");
            assert_eq!(
                whole_body(&mut reply).as_deref(),
                Ok("data: one\n\ndata: two")
            );
        }

        // The first piece can be read before the rest has been sent.
        let mut early = reply(
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nfirst\r\n",
            1000,
        )
        .expect("the reply is read");
        assert_eq!(early.next_piece(), Ok(Some(b"first".to_vec())));
    }

    #[test]
    fn a_body_with_no_length_ends_when_the_connection_does() {
        let mut reply = reply("HTTP/1.1 200 OK\r\n\r\nall of it", 4).expect("the reply is read");
        assert_eq!(whole_body(&mut reply).as_deref(), Ok("all of it"));
    }

    #[test]
    fn a_reply_with_no_content_has_no_body() {
        let mut reply = reply("HTTP/1.1 204 No Content\r\n\r\n", 4).expect("the reply is read");
        assert_eq!(reply.next_piece(), Ok(None));
    }

    #[test]
    fn a_body_that_stops_early_is_an_error_not_a_short_body() {
        let mut counted =
            reply("HTTP/1.1 200 OK\r\nContent-Length: 50\r\n\r\nshort", 1000).expect("read");
        assert!(whole_body(&mut counted).is_err());

        let mut in_pieces = reply(
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nfirst\r\n9\r\nsec",
            1000,
        )
        .expect("read");
        assert!(whole_body(&mut in_pieces).is_err());

        let mut no_end = reply(
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n5\r\nfirst\r\n",
            1000,
        )
        .expect("read");
        assert!(whole_body(&mut no_end).is_err());
    }

    #[test]
    fn a_broken_head_is_refused_not_guessed() {
        assert!(reply("not a reply at all", 1000).is_err());
        assert!(reply("HTTP/1.1 200 OK\r\nContent-Length: 5", 1000).is_err());
        assert!(reply("HTTP/1.1 200 OK\r\nContent-Length: many\r\n\r\n", 1000).is_err());
        assert!(reply(
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nzz\r\n",
            1000
        )
        .and_then(|mut reply| reply.next_piece())
        .is_err());
    }

    #[test]
    fn a_reply_that_is_not_open_cannot_be_read_and_can_be_closed() {
        let relay = Relay::default();
        assert!(relay.read(7).is_err());
        relay.close(7);
        relay.close_all();
        assert_eq!(relay.open_count(), 0);
    }
}
