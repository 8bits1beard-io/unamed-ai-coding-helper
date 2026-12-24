// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

//! Starts the engine that ships with the app, talks to it, and makes sure
//! it never outlives the app (feature F-ENG-1, decisions D16 and D40).
//!
//! The engine is OpenCode in server mode. It listens on this machine's own
//! address only, on a port that was free, and keeps every file in folders
//! the app gives it, so an OpenCode the user installed is left alone.
//!
//! Between the app and the engine sits a supervisor: the app's own program,
//! started a second time with one job. It holds a line from the app. When
//! that line closes, because the app stopped it, quit, or failed, the
//! supervisor stops the engine. The operating system closes the line when
//! the app ends in any way, so no ending of the app leaves the engine
//! running.

use std::ffi::OsString;
use std::fmt;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::{Duration, Instant};

/// The pinned OpenCode version. The same value is in scripts/engine.ts, and
/// a test fails if the two differ. Never changed by an agent (AGENTS.md).
pub const ENGINE_VERSION: &str = "2.6.6";

/// The first argument that makes the app's program act as the supervisor.
pub const SUPERVISOR_ARGUMENT: &str = "--engine-supervisor";

/// The engine accepts this user name with its password.
const ENGINE_USER: &str = "opencode";

/// How long the app waits for a freshly started engine to answer.
const START_LIMIT: Duration = Duration::from_secs(60);

/// How many ports the app offers the engine before it gives up.
const PORT_TRIES: usize = 3;

/// An engine that ended sooner than this never got going: the sign of a
/// port that was taken. One that took longer is not tried again.
const ENDED_AT_ONCE: Duration = Duration::from_secs(10);

/// What the app says when the engine ended without giving its password.
const DID_NOT_START: &str = "the engine did not start, or did not protect itself with a password";

/// How long one request to the engine may take.
const REQUEST_LIMIT: Duration = Duration::from_secs(10);

/// How long the supervisor gets to stop the engine before it is stopped itself.
const STOP_LIMIT: Duration = Duration::from_secs(10);

/// A value that must not be shown: printing it gives a placeholder.
#[derive(Clone)]
pub struct Secret(String);

impl Secret {
    pub fn new(value: String) -> Self {
        Self(value)
    }

    /// Whether the value appears in this data. Lets a check look for the
    /// secret without ever being handed it. An empty secret is never found.
    pub fn is_in(&self, data: &[u8]) -> bool {
        let value = self.0.as_bytes();
        !value.is_empty() && data.windows(value.len()).any(|window| window == value)
    }

    /// The value itself. Use it only to send it to the engine.
    fn reveal(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for Secret {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("<hidden>")
    }
}

/// Where the engine is and where it keeps its files.
#[derive(Debug, Clone)]
pub struct EngineSettings {
    /// The app's own program, started again as the supervisor.
    pub supervisor: PathBuf,
    /// The engine program that ships with the app.
    pub program: PathBuf,
    /// The app's own engine folder. Every engine file goes inside it.
    pub home: PathBuf,
    /// For tests only: a folder the engine is told is the user's home, to
    /// show that it leaves the user's home alone. The app leaves this empty.
    pub pretend_user_home: Option<PathBuf>,
    /// The agents written into the engine's settings, each told to ask.
    pub agents: Vec<AgentSetting>,
    /// For tests only: providers added to the engine's settings, so that a
    /// test can point the engine at a model on this machine. The app
    /// leaves this empty.
    pub test_provider: Option<serde_json::Value>,
    /// The servers on the user's own machines whose models the agents
    /// use, because the user chose them (see models.rs).
    pub local_providers: Vec<LocalProvider>,
    /// Whether the engine may fetch its makers' public list of providers
    /// and models when it starts (decision D64). The app says yes. Tests
    /// say no, so that no test reaches the network.
    pub fetch_catalogue: bool,
    /// What each agent is told before every conversation: the engine's
    /// name for the agent, and the text. An agent that is not here, or
    /// whose text is empty, is told nothing of the app's.
    pub instructions: Vec<(String, String)>,
    /// For tests only: the models given, in turn, to the agents of a
    /// project that have no model of their own. The app leaves this
    /// empty, and an agent without a model then has none.
    pub test_models: Vec<String>,
}

/// A model server on the user's own machines, as the engine is told of
/// it: an OpenAI-compatible provider with the models that are in use,
/// each by its name and nothing more. It takes no key.
///
/// A provider that does take a key is told of the same way, with the
/// app's own listener as its address and the listener's pass in place of
/// a key (see outbound.rs). The user's key is never written here.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LocalProvider {
    /// The engine's name for the provider.
    pub id: String,
    /// The name a person reads.
    pub name: String,
    /// The address of the server's OpenAI-compatible interface.
    pub base: String,
    /// The models in use, by the names the server gave them.
    pub models: Vec<String>,
    /// For a provider that takes a key: the pass of the app's own
    /// listener. None for a server on the user's machines.
    pub pass: Option<String>,
}

/// An agent the app writes into the engine's settings.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct AgentSetting {
    /// The name the engine knows the agent by.
    pub name: String,
    /// The provider and the model, as "provider/model".
    pub model: String,
}

/// Two agents for the tests of this crate, as the app itself had in
/// stage 0.2. The app has no agents of its own any more: a project's
/// agents are in the database (see agents.rs), and no model's name is
/// written into the app.
#[cfg(test)]
pub(crate) fn app_agents() -> Vec<AgentSetting> {
    [("first", "maker/model-one"), ("second", "maker/model-two")]
        .into_iter()
        .map(|(name, model)| AgentSetting {
            name: name.to_owned(),
            model: model.to_owned(),
        })
        .collect()
}

impl EngineSettings {
    /// The settings the app uses: the engine beside the app's own program,
    /// and its files in `home`.
    pub fn beside_the_app(home: PathBuf) -> Result<Self, String> {
        let supervisor = std::env::current_exe()
            .map_err(|error| format!("the app could not find its own program: {error}"))?;
        let name = if cfg!(windows) {
            "opencode.exe"
        } else {
            "opencode"
        };
        let program = supervisor
            .parent()
            .map(|folder| folder.join(name))
            .ok_or("the app's program is not in a folder")?;
        Ok(Self {
            supervisor,
            program,
            home,
            pretend_user_home: None,
            agents: Vec::new(),
            test_provider: None,
            local_providers: Vec::new(),
            fetch_catalogue: true,
            instructions: Vec::new(),
            test_models: Vec::new(),
        })
    }
}

/// The engine's own folders, all inside the app's engine folder. The engine
/// reads these four names and puts an "opencode" folder inside each.
fn engine_folders(home: &Path) -> [(&'static str, PathBuf); 4] {
    [
        ("XDG_DATA_HOME", home.join("data")),
        ("XDG_CONFIG_HOME", home.join("config")),
        ("XDG_STATE_HOME", home.join("state")),
        ("XDG_CACHE_HOME", home.join("cache")),
    ]
}

/// Settings that could hand the engine a password. The engine makes its
/// own (see `start_supervisor`), so one found in the app's own environment
/// is taken away before the engine starts.
const SETTINGS_KEPT_FROM_THE_ENGINE: [&str; 2] = ["OPENCODE_SERVER_PASSWORD", "OPENCODE_PASSWORD"];

/// Everything the engine is told through its environment. No secret is
/// among it: other programs can read a program's environment, and the
/// engine hands its own environment to every command it runs.
fn engine_environment(home: &Path, fetch_catalogue: bool) -> Vec<(&'static str, OsString)> {
    let mut settings: Vec<(&'static str, OsString)> = vec![
        // The engine version is pinned. It must not replace itself.
        ("OPENCODE_DISABLE_AUTOUPDATE", "1".into()),
        // Left alone, the engine offers models hosted by its makers, which
        // need no key. A prompt sent to one goes to their servers. The app
        // offers only the providers the user set up.
        ("OPENCODE_DISABLE_FREE_MODELS", "1".into()),
        // Left alone, the engine reads the user's own Claude Code files, the
        // instructions in ~/.claude/CLAUDE.md and the skills beside them, and
        // sends them to the model (seen on 2026-12-23, decision D43). The
        // app's agents get only what the user gives them in the app.
        ("OPENCODE_DISABLE_CLAUDE_CODE_PROMPT", "1".into()),
        ("OPENCODE_DISABLE_CLAUDE_CODE_SKILLS", "1".into()),
    ];
    if !fetch_catalogue {
        // Left alone, the engine fetches its makers' public list of
        // providers and models from models.opencode.ai when it starts: one
        // request that carries the engine's version and nothing about the
        // user (seen on 2026-12-24, decision D64). The app lets it. Tests
        // do not.
        settings.push(("OPENCODE_DISABLE_MODELS_FETCH", "1".into()));
    }
    for (name, folder) in engine_folders(home) {
        settings.push((name, folder.into()));
    }
    settings
}

/// The engine's settings file, as the app writes it before every start.
/// Left to itself the engine lets an agent run a shell command without
/// asking (decision D9), so the one thing written here is the rule that
/// everything is asked about. The app writes no rule that lets anything
/// through (spec rule "Safe by default").
pub const ENGINE_SETTINGS: &str =
    r#"{"permissions":[{"action":"*","resource":"*","effect":"ask"}]}"#;

/// Where the engine looks for its settings file.
fn settings_file(home: &Path) -> PathBuf {
    home.join("config").join("opencode").join("opencode.json")
}

/// For tests only. Points the agents at other models and adds the
/// providers those models come from, so that a test of the real app can
/// run against a model on this machine. `text` is JSON with a `provider`
/// object, as the engine's settings take it, and a list `models` of
/// "provider/model". Agents that are in the settings already get one
/// each, in order, and there must be one for each. The agents of a
/// project, which come from the database later, are given the models in
/// turn where they have none of their own (see `test_models`). The
/// agents keep their names and their rules. The app itself never calls
/// this: only the build made for the UI tests does, and only when the
/// test runner asks (see lib.rs).
pub fn with_test_models(
    mut settings: EngineSettings,
    text: &str,
) -> Result<EngineSettings, String> {
    let asked: serde_json::Value = serde_json::from_str(text)
        .map_err(|error| format!("the test's engine models are not JSON: {error}"))?;
    let models: Vec<&str> = asked["models"]
        .as_array()
        .map(|models| models.iter().filter_map(|model| model.as_str()).collect())
        .unwrap_or_default();
    let enough = if settings.agents.is_empty() {
        !models.is_empty()
    } else {
        models.len() == settings.agents.len()
    };
    if !asked["provider"].is_object() || !enough || !models.iter().all(|model| is_a_model(model)) {
        return Err(
            "the test's engine models need a provider and one model for each agent".to_owned(),
        );
    }
    for (agent, model) in settings.agents.iter_mut().zip(&models) {
        agent.model = (*model).to_owned();
    }
    settings.test_models = models.into_iter().map(str::to_owned).collect();
    settings.test_provider = Some(asked["provider"].clone());
    // A test of the real app stays off the network.
    settings.fetch_catalogue = false;
    Ok(settings)
}

/// Whether a model, written "provider/model", can go into the settings
/// file as it is. The provider is plain. The model may also have a tag
/// after a colon or a variant after an at sign, as servers name them.
fn is_a_model(text: &str) -> bool {
    text.split_once('/').is_some_and(|(provider, model)| {
        is_plain(provider) && !provider.contains('/') && crate::models::is_a_model(model)
    })
}

/// Whether a name or a model can go into the settings file as it is:
/// letters, digits and a few plain marks, and not empty.
fn is_plain(text: &str) -> bool {
    !text.is_empty()
        && text
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/'))
}

/// The engine's settings for these agents. Every agent gets its own model
/// and its own rule to ask about everything, never the engine's own
/// default (decision D9). The first agent is the one a new session gets.
/// With no agents this is `ENGINE_SETTINGS` as it stands.
///
/// `test_provider` is for tests only: providers for the engine to know,
/// so that a test can point it at a model on this machine. The app passes
/// none. It is written under `provider` and changes no rule.
pub fn engine_settings(
    agents: &[AgentSetting],
    test_provider: Option<&serde_json::Value>,
) -> Result<String, String> {
    engine_settings_with(agents, &[], test_provider)
}

/// As `engine_settings`, with the servers on the user's own machines
/// that the agents use. Each is written under `provider` with its
/// address and the names of its models. No rule is changed by it.
pub fn engine_settings_with(
    agents: &[AgentSetting],
    local: &[LocalProvider],
    test_provider: Option<&serde_json::Value>,
) -> Result<String, String> {
    if agents.is_empty() && test_provider.is_none() && local.is_empty() {
        return Ok(ENGINE_SETTINGS.to_owned());
    }
    let mut settings: serde_json::Value = serde_json::from_str(ENGINE_SETTINGS)
        .map_err(|error| format!("the app's own engine settings are broken: {error}"))?;
    let ask = settings["permissions"].clone();
    let mut written = serde_json::Map::new();
    for agent in agents {
        if !is_plain(&agent.name) || !is_a_model(&agent.model) {
            return Err(format!(
                "the agent \"{}\" has a name or a model the app will not write",
                agent.name
            ));
        }
        if written.contains_key(&agent.name) {
            return Err(format!("two agents are both named \"{}\"", agent.name));
        }
        written.insert(
            agent.name.clone(),
            serde_json::json!({
                "model": agent.model,
                "mode": "primary",
                "permissions": ask,
            }),
        );
    }
    if let Some(first) = agents.first() {
        settings["default_agent"] = serde_json::Value::String(first.name.clone());
        settings["agents"] = serde_json::Value::Object(written);
    }
    if let Some(provider) = test_provider {
        settings["provider"] = provider.clone();
    }
    for server in local {
        let known = is_plain(&server.id)
            && !server.id.contains('/')
            && server.base.starts_with("http://")
            && !server.base.chars().any(|c| c.is_control() || c == '"')
            && server.pass.as_deref().is_none_or(is_plain)
            && server
                .models
                .iter()
                .all(|model| crate::models::is_a_model(model));
        if !known {
            return Err(format!(
                "the model server \"{}\" has a name, an address or a model the app will not write",
                server.id
            ));
        }
        let models: serde_json::Map<String, serde_json::Value> = server
            .models
            .iter()
            .map(|model| (model.clone(), serde_json::json!({})))
            .collect();
        settings["provider"][&server.id] = serde_json::json!({
            "npm": "@ai-sdk/openai-compatible",
            "name": server.name,
            // A local server asks for no key. The engine wants one present.
            // For a provider with a key this is the listener's pass.
            "options": {
                "baseURL": server.base,
                "apiKey": server.pass.as_deref().unwrap_or("none"),
            },
            "models": models,
        });
    }
    Ok(settings.to_string())
}

/// The whole of the engine's settings, as the app writes them. On top of
/// `engine_settings_with`: an agent that has no model yet is written
/// without one, still with its own rule to ask about everything, and
/// each agent is given its instructions. Instructions are text for the
/// model to read and are written as one JSON string, so nothing in them
/// can become a setting.
pub fn engine_settings_of(settings: &EngineSettings) -> Result<String, String> {
    let (with_model, without): (Vec<AgentSetting>, Vec<AgentSetting>) = settings
        .agents
        .iter()
        .cloned()
        .partition(|agent| !agent.model.is_empty());
    let text = engine_settings_with(
        &with_model,
        &settings.local_providers,
        settings.test_provider.as_ref(),
    )?;
    if without.is_empty() && settings.instructions.is_empty() {
        return Ok(text);
    }
    let mut written: serde_json::Value = serde_json::from_str(&text)
        .map_err(|error| format!("the app's own engine settings are broken: {error}"))?;
    let ask = written["permissions"].clone();
    for agent in &without {
        if !is_plain(&agent.name) || agent.name.contains('/') {
            return Err(format!(
                "the agent \"{}\" has a name the app will not write",
                agent.name
            ));
        }
        if !written["agents"][&agent.name].is_null() {
            return Err(format!("two agents are both named \"{}\"", agent.name));
        }
        written["agents"][&agent.name] = serde_json::json!({
            "mode": "primary",
            "permissions": ask,
        });
    }
    if written["default_agent"].is_null() {
        if let Some(first) = settings.agents.first() {
            written["default_agent"] = serde_json::Value::String(first.name.clone());
        }
    }
    for (agent, text) in &settings.instructions {
        if text.trim().is_empty() {
            continue;
        }
        if let Some(entry) = written["agents"].get_mut(agent) {
            entry["system"] = serde_json::Value::String(text.clone());
        }
    }
    Ok(written.to_string())
}

/// Writes the engine's settings file, replacing whatever was there.
fn write_engine_settings(settings: &EngineSettings) -> Result<(), String> {
    let home = &settings.home;
    let text = engine_settings_of(settings)?;
    let file = settings_file(home);
    if let Some(folder) = file.parent() {
        fs::create_dir_all(folder)
            .map_err(|error| format!("could not make {}: {error}", folder.display()))?;
    }
    fs::write(&file, text).map_err(|error| format!("could not write {}: {error}", file.display()))
}

/// The password in a line the engine printed, if it is the line that
/// carries one. The engine prints "server password <value>" when it starts.
fn password_in(line: &str) -> Option<&str> {
    let value = line.trim_end().strip_prefix("server password ")?;
    (!value.is_empty() && !value.contains(char::is_whitespace)).then_some(value)
}

/// The folder the engine works in until a session names a project.
fn working_folder(home: &Path) -> PathBuf {
    home.join("work")
}

/// A port on this machine's own address that nothing is using right now.
pub fn free_port() -> Result<u16, String> {
    TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .and_then(|listener| listener.local_addr())
        .map(|address| address.port())
        .map_err(|error| format!("no free port could be found: {error}"))
}

/// Stops a console window from opening beside the app on Windows.
fn without_a_window(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = command;
}

/// Starts the supervisor, which starts the engine, and returns it with the
/// engine's password.
///
/// The engine makes a new password every time it starts and prints it once.
/// Only the supervisor can read what the engine prints, and only the app
/// can read what the supervisor prints, so the password travels over two
/// private lines and is never in a file, on a command line or in an
/// environment (decision D42).
pub fn start_supervisor(settings: &EngineSettings, port: u16) -> Result<(Child, Secret), String> {
    if !settings.program.is_file() {
        return Err(format!(
            "the engine program is missing: {}",
            settings.program.display()
        ));
    }
    for (_, folder) in engine_folders(&settings.home) {
        fs::create_dir_all(&folder)
            .map_err(|error| format!("could not make {}: {error}", folder.display()))?;
    }
    let work = working_folder(&settings.home);
    fs::create_dir_all(&work)
        .map_err(|error| format!("could not make {}: {error}", work.display()))?;
    // The engine must never start without the app's own rules.
    write_engine_settings(settings)?;

    let mut command = Command::new(&settings.supervisor);
    command
        .arg(SUPERVISOR_ARGUMENT)
        .arg(&settings.program)
        .arg(&settings.home)
        .arg(port.to_string())
        .arg(catalogue_word(settings.fetch_catalogue))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    if let Some(user) = &settings.pretend_user_home {
        fs::create_dir_all(user)
            .map_err(|error| format!("could not make {}: {error}", user.display()))?;
        for name in ["HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA"] {
            command.env(name, user);
        }
    }
    without_a_window(&mut command);

    let mut supervisor = command
        .spawn()
        .map_err(|error| format!("the engine's supervisor could not start: {error}"))?;

    // The supervisor prints one line, the password, and then nothing more.
    let Some(output) = supervisor.stdout.take() else {
        stop_supervisor(&mut supervisor);
        return Err("the engine's supervisor has no line to answer on".to_owned());
    };
    let (answer, answered) = mpsc::channel();
    thread::spawn(move || {
        let mut line = String::new();
        let _ = BufReader::new(output).read_line(&mut line);
        let _ = answer.send(line);
    });
    let line = answered.recv_timeout(START_LIMIT).unwrap_or_default();
    let password = line.trim_end();
    if password.is_empty() {
        stop_supervisor(&mut supervisor);
        return Err(DID_NOT_START.to_owned());
    }
    Ok((supervisor, Secret::new(password.to_owned())))
}

/// Closes the line to the supervisor and waits for it to stop the engine.
pub fn stop_supervisor(supervisor: &mut Child) {
    drop(supervisor.stdin.take());
    let limit = Instant::now() + STOP_LIMIT;
    loop {
        match supervisor.try_wait() {
            Ok(Some(_)) => return,
            Ok(None) if Instant::now() < limit => thread::sleep(Duration::from_millis(20)),
            _ => break,
        }
    }
    // The supervisor did not finish in time. Stop it directly.
    let _ = supervisor.kill();
    let _ = supervisor.wait();
}

/// Runs the supervisor if this program was started as one, and says whether
/// it was. Called first thing when the app's program starts.
pub fn run_as_supervisor_if_asked() -> bool {
    let arguments: Vec<OsString> = std::env::args_os().skip(1).collect();
    if arguments.first().map(OsString::as_os_str) != Some(SUPERVISOR_ARGUMENT.as_ref()) {
        return false;
    }
    let code = match arguments.as_slice() {
        [_, program, home, port, catalogue] => match catalogue_from(catalogue) {
            Some(fetch) => supervise(Path::new(program), Path::new(home), port, fetch),
            None => 2,
        },
        _ => 2,
    };
    std::process::exit(code);
}

/// How the app tells its supervisor whether the engine may fetch its
/// makers' list of models.
fn catalogue_word(fetch: bool) -> &'static str {
    if fetch {
        "fetch-the-model-list"
    } else {
        "keep-the-model-list"
    }
}

/// The supervisor's reading of that word. Anything else is refused.
fn catalogue_from(word: &OsString) -> Option<bool> {
    [true, false]
        .into_iter()
        .find(|fetch| word.as_os_str() == catalogue_word(*fetch))
}

/// The supervisor's whole job: start the engine, pass its password to the
/// app, wait for the line from the app to close, stop the engine. Apart
/// from that one line to the app it prints nothing.
fn supervise(program: &Path, home: &Path, port: &OsString, fetch_catalogue: bool) -> i32 {
    let mut command = Command::new(program);
    command
        .args(["serve", "--hostname", "127.0.0.1", "--port"])
        .arg(port)
        .current_dir(working_folder(home))
        .envs(engine_environment(home, fetch_catalogue))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    for name in SETTINGS_KEPT_FROM_THE_ENGINE {
        command.env_remove(name);
    }
    without_a_window(&mut command);
    let Ok(mut engine) = command.spawn() else {
        return 3;
    };

    // Everything the engine prints is read here and thrown away, except the
    // one line with its password, which goes to the app and nowhere else.
    if let Some(printed) = engine.stdout.take() {
        thread::spawn(move || {
            let mut to_the_app = Some(std::io::stdout());
            for line in BufReader::new(printed).lines() {
                let Ok(line) = line else { break };
                let Some(password) = password_in(&line) else {
                    continue;
                };
                // Sent once. The line to the app then closes.
                if let Some(mut out) = to_the_app.take() {
                    let _ = writeln!(out, "{password}").and_then(|()| out.flush());
                }
            }
        });
    }

    // Reading returns only when the app sends something, which it never
    // does, or when the line closes.
    let (closed, line_closed) = mpsc::channel();
    thread::spawn(move || {
        let mut rest = Vec::new();
        let _ = std::io::stdin().read_to_end(&mut rest);
        let _ = closed.send(());
    });

    loop {
        if line_closed.recv_timeout(Duration::from_millis(100)).is_ok() {
            let _ = engine.kill();
            let _ = engine.wait();
            return 0;
        }
        // The engine ended by itself. There is nothing left to supervise.
        if let Ok(Some(_)) = engine.try_wait() {
            return 4;
        }
    }
}

/// Standard base64, for the header that carries the password.
fn base64(bytes: &[u8]) -> String {
    const ALPHABET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut text = String::new();
    for chunk in bytes.chunks(3) {
        let group = [
            chunk[0],
            chunk.get(1).copied().unwrap_or(0),
            chunk.get(2).copied().unwrap_or(0),
        ];
        let digits = [
            group[0] >> 2,
            (group[0] & 0x03) << 4 | group[1] >> 4,
            (group[1] & 0x0f) << 2 | group[2] >> 6,
            group[2] & 0x3f,
        ];
        for (index, digit) in digits.iter().enumerate() {
            if index <= chunk.len() {
                text.push(char::from(ALPHABET[usize::from(*digit)]));
            } else {
                text.push('=');
            }
        }
    }
    text
}

/// Joins the pieces of a reply that was sent in pieces.
fn join_pieces(mut body: &[u8]) -> Option<Vec<u8>> {
    let mut whole = Vec::new();
    loop {
        let end = body.windows(2).position(|pair| pair == b"\r\n")?;
        let size_text = std::str::from_utf8(&body[..end]).ok()?;
        let size = usize::from_str_radix(size_text.split(';').next()?.trim(), 16).ok()?;
        body = &body[end + 2..];
        if size == 0 {
            return Some(whole);
        }
        whole.extend_from_slice(body.get(..size)?);
        body = body.get(size + 2..)?;
    }
}

/// Splits a raw reply into its status and its body.
pub(crate) fn read_reply(raw: &[u8]) -> Option<(u16, String)> {
    let end = raw.windows(4).position(|four| four == b"\r\n\r\n")?;
    let head = std::str::from_utf8(&raw[..end]).ok()?;
    let body = &raw[end + 4..];
    let mut lines = head.split("\r\n");
    let status = lines.next()?.split(' ').nth(1)?.parse().ok()?;
    let in_pieces = lines.any(|line| {
        let line = line.to_ascii_lowercase();
        line.starts_with("transfer-encoding:") && line.contains("chunked")
    });
    let body = if in_pieces {
        join_pieces(body)?
    } else {
        body.to_vec()
    };
    Some((status, String::from_utf8_lossy(&body).into_owned()))
}

/// Asks the engine on this machine for `path`, with the password. Returns
/// the status and the body. An error never contains the password.
pub fn request(port: u16, password: &Secret, path: &str) -> Result<(u16, String), String> {
    ask(port, password, "GET", path, None)
}

/// The backend's own request to the engine: a method, a path and perhaps
/// a body of JSON. This is not the interface's way in (see relay.rs): it
/// can reach parts of the engine the interface may not, so nothing the
/// interface names is passed here without being checked first. An error
/// never contains the password.
pub fn ask(
    port: u16,
    password: &Secret,
    method: &str,
    path: &str,
    body: Option<&str>,
) -> Result<(u16, String), String> {
    let plain = |text: &str| {
        text.bytes().all(|b| {
            b.is_ascii_alphanumeric()
                || matches!(b, b'/' | b'_' | b'-' | b'.' | b'?' | b'=' | b'&' | b'%')
        })
    };
    if !["GET", "POST", "DELETE"].contains(&method) || !path.starts_with("/api/") || !plain(path) {
        return Err("the app will not send that request to its engine".to_owned());
    }
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let failed = |error: std::io::Error| format!("the engine did not answer: {error}");

    let mut stream = TcpStream::connect_timeout(&address, REQUEST_LIMIT).map_err(failed)?;
    stream
        .set_read_timeout(Some(REQUEST_LIMIT))
        .map_err(failed)?;
    stream
        .set_write_timeout(Some(REQUEST_LIMIT))
        .map_err(failed)?;

    let login = base64(format!("{ENGINE_USER}:{}", password.reveal()).as_bytes());
    let sent = body.map_or_else(String::new, |body| {
        format!(
            "Content-Type: application/json\r\nContent-Length: {}\r\n",
            body.len()
        )
    });
    let message = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Basic {login}\r\n\
         Accept: application/json\r\n{sent}Connection: close\r\n\r\n{}",
        body.unwrap_or_default()
    );
    stream.write_all(message.as_bytes()).map_err(failed)?;

    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).map_err(failed)?;
    read_reply(&raw).ok_or_else(|| "the engine's answer could not be read".to_owned())
}

/// The kinds of request the interface may send to the engine.
pub const RELAYED_METHODS: [&str; 5] = ["GET", "POST", "PUT", "PATCH", "DELETE"];

/// The longest wait for the engine to start its answer to a relayed request.
const HEAD_LIMIT: Duration = Duration::from_secs(60);

/// Why a request from the interface is not passed on, if it is not. Only
/// the engine's own interface is reachable, and nothing in the method or the
/// path can add a line of its own to what is sent.
pub fn relay_problem(method: &str, path: &str) -> Option<String> {
    if !RELAYED_METHODS.contains(&method) {
        return Some("this kind of request is not passed on to the engine".to_owned());
    }
    let plain = path.bytes().all(|byte| (0x21..=0x7e).contains(&byte));
    if !plain || !path.starts_with("/api/") {
        return Some("only the engine's own interface can be reached".to_owned());
    }
    // A pairing code lets another program use the engine. The app has no
    // use for one, so none can be asked for.
    let name = path.split(['?', '#']).next().unwrap_or_default();
    if name.trim_end_matches('/') == "/api/pair" {
        return Some("pairing another program with the engine is not allowed".to_owned());
    }
    if !is_used_by_the_app(method, name) {
        return Some("the app does not use this part of the engine's interface".to_owned());
    }
    None
}

/// The whole of the engine's interface that the app uses (decision D47).
/// The engine's interface is far wider: it can read and write files, run
/// commands, hand out what it knows of a sign-in and change its own
/// settings. None of that is passed on, so nothing in the interface can
/// reach it, whatever goes wrong there. A later stage that needs more adds
/// it here, by name.
fn is_used_by_the_app(method: &str, name: &str) -> bool {
    match (method, name) {
        ("GET", "/api/info" | "/api/event" | "/api/session") | ("POST", "/api/session") => true,
        _ => {
            let Some(rest) = name.strip_prefix("/api/session/") else {
                return false;
            };
            // A session by its name alone is the session itself, which is
            // only ever read: its total cost and tokens.
            let (session, action) = rest.split_once('/').unwrap_or((rest, ""));
            let named = !session.is_empty()
                && session
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-');
            named
                && !(action.is_empty() && rest.contains('/'))
                && matches!(
                    (method, action),
                    ("POST", "prompt" | "interrupt" | "agent" | "synthetic")
                        | ("GET", "message" | "")
                )
        }
    }
}

/// Why the body of a request is not passed on, if it is not. The engine
/// lets whoever opens a session give it permission rules of its own. The
/// only rules are the ones the app wrote into the engine's settings, so a
/// session that brings any is refused (spec rule "Safe by default").
pub fn body_problem(method: &str, path: &str, body: Option<&str>) -> Option<String> {
    let name = path.split(['?', '#']).next().unwrap_or_default();
    if (method, name) != ("POST", "/api/session") {
        return None;
    }
    let body = body?;
    match serde_json::from_str::<serde_json::Value>(body) {
        Ok(serde_json::Value::Object(fields)) if !fields.contains_key("permissions") => None,
        Ok(serde_json::Value::Object(_)) => {
            Some("a session cannot be opened with permission rules of its own".to_owned())
        }
        _ => Some("a session can be opened only with a plain list of settings".to_owned()),
    }
}

/// How often a read that is waiting for the engine looks up to see whether
/// it has been called off.
const LOOK_UP_EVERY: Duration = Duration::from_millis(200);

/// What the reader of a connection and its closer share.
#[derive(Debug, Default)]
struct Signals {
    closed: AtomicBool,
    /// Set once the answer has started: from then on a read may wait for
    /// as long as a model takes.
    without_limit: AtomicBool,
}

/// Ends a connection to the engine from outside the thread that reads it.
#[derive(Debug)]
pub struct Closer {
    stream: TcpStream,
    signals: Arc<Signals>,
}

impl Closer {
    /// Closes the connection. A read that is waiting on it ends.
    pub fn close(&self) {
        self.signals.closed.store(true, Ordering::SeqCst);
        let _ = self.stream.shutdown(Shutdown::Both);
    }

    /// Lets a read wait for the engine without limit. The body of a reply
    /// may stream for as long as a model takes.
    pub fn wait_without_limit(&self) {
        self.signals.without_limit.store(true, Ordering::SeqCst);
    }
}

/// The reading side of a connection to the engine. A read waits until the
/// engine sends something, the connection is closed from outside, or, while
/// the answer has not started, the time for that is up. Closing the socket
/// from another thread does not end a waiting read on every system, so the
/// read looks up at short intervals instead.
#[derive(Debug)]
pub struct Waiting {
    stream: TcpStream,
    signals: Arc<Signals>,
    began: Instant,
}

impl Read for Waiting {
    fn read(&mut self, into: &mut [u8]) -> std::io::Result<usize> {
        use std::io::ErrorKind;
        loop {
            if self.signals.closed.load(Ordering::SeqCst) {
                return Err(ErrorKind::ConnectionAborted.into());
            }
            match self.stream.read(into) {
                Err(error)
                    if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) =>
                {
                    let limited = !self.signals.without_limit.load(Ordering::SeqCst);
                    if limited && self.began.elapsed() > HEAD_LIMIT {
                        return Err(error);
                    }
                }
                Err(error) if error.kind() == ErrorKind::Interrupted => {}
                other => return other,
            }
        }
    }
}

/// Sends a request to the engine on this machine, with the password, and
/// returns the connection for the answer to be read from as it arrives. An
/// error never contains the password.
pub fn send(
    port: u16,
    password: &Secret,
    method: &str,
    path: &str,
    body: Option<&str>,
) -> Result<(Waiting, Closer), String> {
    if let Some(problem) = relay_problem(method, path).or_else(|| body_problem(method, path, body))
    {
        return Err(problem);
    }
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let failed = |error: std::io::Error| format!("the engine did not answer: {error}");

    let mut stream = TcpStream::connect_timeout(&address, REQUEST_LIMIT).map_err(failed)?;
    stream
        .set_read_timeout(Some(LOOK_UP_EVERY))
        .map_err(failed)?;
    stream
        .set_write_timeout(Some(REQUEST_LIMIT))
        .map_err(failed)?;
    let signals = Arc::new(Signals::default());
    let closer = Closer {
        stream: stream.try_clone().map_err(failed)?,
        signals: Arc::clone(&signals),
    };

    let login = base64(format!("{ENGINE_USER}:{}", password.reveal()).as_bytes());
    let mut message = format!(
        "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Basic {login}\r\n\
         Accept: */*\r\nConnection: close\r\n"
    );
    if let Some(body) = body {
        message.push_str(&format!(
            "Content-Type: application/json\r\nContent-Length: {}\r\n",
            body.len()
        ));
    }
    message.push_str("\r\n");
    stream.write_all(message.as_bytes()).map_err(failed)?;
    if let Some(body) = body {
        stream.write_all(body.as_bytes()).map_err(failed)?;
    }
    let waiting = Waiting {
        stream,
        signals,
        began: Instant::now(),
    };
    Ok((waiting, closer))
}

/// The version in the engine's answer to "/api/info".
fn version_in(body: &str) -> Option<String> {
    let info: serde_json::Value = serde_json::from_str(body).ok()?;
    info["version"].as_str().map(str::to_owned)
}

/// What to tell the user when the engine is not exactly the required
/// version, or nothing when it is. The message names both versions.
fn version_problem(required: &str, found: &str) -> Option<String> {
    if found == required {
        return None;
    }
    let found = if found.is_empty() {
        "no version".to_owned()
    } else {
        format!("version {found}")
    };
    Some(format!(
        "This app works only with engine version {required}, but its engine reports {found}. \
         The engine was stopped and no session was started. \
         Installing the app again puts the right engine back."
    ))
}

/// Waits until the engine answers, and returns the version it reports.
/// Gives up when the supervisor ends or the time is up.
pub fn wait_until_it_answers(
    port: u16,
    password: &Secret,
    supervisor: &mut Child,
) -> Result<String, String> {
    let limit = Instant::now() + START_LIMIT;
    loop {
        if let Ok((200, body)) = request(port, password, "/api/info") {
            return version_in(&body)
                .ok_or_else(|| "the engine answered without saying its version".to_owned());
        }
        if let Ok(Some(status)) = supervisor.try_wait() {
            return Err(format!("the engine stopped as it started ({status})"));
        }
        if Instant::now() > limit {
            return Err(format!(
                "the engine did not answer within {} seconds",
                START_LIMIT.as_secs()
            ));
        }
        thread::sleep(Duration::from_millis(50));
    }
}

/// A running engine. Stopping or dropping it stops the engine.
#[derive(Debug)]
pub struct Engine {
    port: u16,
    password: Secret,
    version: String,
    supervisor: Child,
}

impl Engine {
    /// Starts the engine and waits until it answers. An engine that is not
    /// exactly the pinned version is stopped and refused (feature F-ENG-3).
    pub fn start(settings: &EngineSettings) -> Result<Self, String> {
        Self::start_on_first_of(settings, std::iter::repeat_with(free_port).take(PORT_TRIES))
    }

    /// Starts the engine on the first of these ports it can take. Between
    /// the app finding a port free and the engine taking it, another
    /// program can take it; the engine then ends at once, and the next port
    /// is tried. Any other trouble, a wrong version among them, is reported
    /// as it is and nothing is tried again.
    pub fn start_on_first_of(
        settings: &EngineSettings,
        ports: impl IntoIterator<Item = Result<u16, String>>,
    ) -> Result<Self, String> {
        let mut last = Err("no port was offered for the engine".to_owned());
        for port in ports {
            let began = Instant::now();
            last = Self::start_expecting(settings, port?, ENGINE_VERSION);
            let ended_at_once = began.elapsed() < ENDED_AT_ONCE;
            match &last {
                Err(problem) if ended_at_once && problem == DID_NOT_START => {}
                _ => break,
            }
        }
        last
    }

    /// The same, on a given port and against a given version. The app always
    /// uses `start`. Tests use this to hold the real engine against a
    /// version it does not have.
    pub fn start_expecting(
        settings: &EngineSettings,
        port: u16,
        required: &str,
    ) -> Result<Self, String> {
        let (mut supervisor, password) = start_supervisor(settings, port)?;
        // The version is checked before an engine is handed to anyone, so
        // nothing can start a session on the wrong one.
        let checked = wait_until_it_answers(port, &password, &mut supervisor).and_then(|found| {
            match version_problem(required, &found) {
                None => Ok(found),
                Some(problem) => Err(problem),
            }
        });
        match checked {
            Ok(version) => Ok(Self {
                port,
                password,
                version,
                supervisor,
            }),
            Err(problem) => {
                stop_supervisor(&mut supervisor);
                Err(problem)
            }
        }
    }

    /// The port the engine listens on, on this machine's own address.
    pub fn port(&self) -> u16 {
        self.port
    }

    /// The version the engine reported when it started.
    pub fn version(&self) -> &str {
        &self.version
    }

    /// What a request to the engine needs: where it is and its password.
    /// For the backend's own use. Neither is given to the interface.
    pub fn access(&self) -> (u16, Secret) {
        (self.port, self.password.clone())
    }

    /// Asks the engine for `path`. Returns the status and the body.
    pub fn get(&self, path: &str) -> Result<(u16, String), String> {
        request(self.port, &self.password, path)
    }

    /// Whether the engine has ended, by itself or because it was stopped.
    /// The supervisor ends when the engine does, so this asks about it.
    pub fn has_stopped(&mut self) -> bool {
        !matches!(self.supervisor.try_wait(), Ok(None))
    }

    /// Stops the engine and waits until it is gone. Safe to call twice.
    pub fn stop(&mut self) {
        stop_supervisor(&mut self.supervisor);
    }
}

impl Drop for Engine {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn base64_matches_the_standard_examples() {
        // The examples from RFC 4648, section 10.
        let examples = [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foob", "Zm9vYg=="),
            ("fooba", "Zm9vYmE="),
            ("foobar", "Zm9vYmFy"),
        ];
        for (plain, encoded) in examples {
            assert_eq!(base64(plain.as_bytes()), encoded);
        }
        assert_eq!(base64(&[0xfb, 0xff, 0xfe]), "+//+");
    }

    #[test]
    fn a_reply_is_split_into_status_and_body() {
        let raw = b"HTTP/1.1 200 OK\r\ncontent-type: application/json\r\n\r\n{\"a\":1}";
        assert_eq!(read_reply(raw), Some((200, "{\"a\":1}".to_owned())));

        let refused = b"HTTP/1.1 401 Unauthorized\r\n\r\n";
        assert_eq!(read_reply(refused), Some((401, String::new())));
    }

    #[test]
    fn a_reply_sent_in_pieces_is_joined() {
        let raw = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n\
                    4\r\n{\"ve\r\nb;note=1\r\nrsion\":\"1\"}\r\n0\r\n\r\n";
        assert_eq!(
            read_reply(raw),
            Some((200, "{\"version\":\"1\"}".to_owned()))
        );
    }

    #[test]
    fn a_broken_reply_is_refused_not_guessed() {
        assert_eq!(read_reply(b""), None);
        assert_eq!(read_reply(b"HTTP/1.1 200 OK\r\n"), None);
        assert_eq!(read_reply(b"nonsense\r\n\r\nbody"), None);
        let cut_short = b"HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n9\r\nabc";
        assert_eq!(read_reply(cut_short), None);
    }

    #[test]
    fn the_version_is_read_from_the_engines_answer() {
        assert_eq!(
            version_in(r#"{"version":"2.6.6","pid":1}"#).as_deref(),
            Some("2.6.6")
        );
        assert_eq!(version_in(r#"{"pid":1}"#), None);
        assert_eq!(version_in("<!doctype html>"), None);
    }

    #[test]
    fn only_exactly_the_required_version_is_accepted() {
        assert_eq!(version_problem("2.6.6", "2.6.6"), None);

        for other in [
            "2.6.7",
            "2.6.60",
            "2.6",
            "v2.6.6",
            "2.6.6-beta",
            " 2.6.6",
            "",
        ] {
            let problem = version_problem("2.6.6", other).expect("another version is refused");
            assert!(problem.contains("version 2.6.6"), "{problem}");
            if !other.is_empty() {
                assert!(problem.contains(other), "{problem}");
            }
        }
    }

    #[test]
    fn a_secret_is_never_shown_when_printed() {
        let secret = Secret::new("do-not-show-this".to_owned());
        assert_eq!(format!("{secret:?}"), "<hidden>");

        let engine_like = format!("{:?}", (1, &secret));
        assert!(!engine_like.contains("do-not-show-this"));
    }

    #[test]
    fn the_password_is_read_from_the_engines_own_line_and_nothing_else() {
        assert_eq!(
            password_in("server password abc-DEF_123"),
            Some("abc-DEF_123")
        );
        assert_eq!(password_in("server password abc\r"), Some("abc"));

        assert_eq!(password_in("server listening on http://127.0.0.1:1"), None);
        assert_eq!(password_in("server password "), None);
        assert_eq!(password_in("server password two words"), None);
        assert_eq!(password_in("the server password abc"), None);
        assert_eq!(password_in(""), None);
    }

    #[test]
    fn a_secret_can_be_looked_for_without_being_shown() {
        let secret = Secret::new("do-not-show-this".to_owned());

        assert!(secret.is_in(b"before do-not-show-this after"));
        assert!(!secret.is_in(b"do-not-show-thi"));
        assert!(!secret.is_in(b""));
        // An empty secret is found nowhere, so a check cannot pass by accident.
        assert!(!Secret::new(String::new()).is_in(b"anything"));
    }

    #[test]
    fn the_engines_folders_are_all_inside_the_apps_engine_folder() {
        let home = Path::new("some").join("engine");
        for (name, folder) in engine_folders(&home) {
            assert!(name.starts_with("XDG_") && name.ends_with("_HOME"));
            assert!(folder.starts_with(&home), "{name}");
        }
        assert!(working_folder(&home).starts_with(&home));
    }

    #[test]
    fn the_engine_reaches_the_network_by_itself_only_for_its_makers_list() {
        for fetch in [true, false] {
            let settings = engine_environment(Path::new("home"), fetch);
            let value_of = |name: &str| {
                settings
                    .iter()
                    .find(|(key, _)| *key == name)
                    .map(|(_, value)| value.to_string_lossy().into_owned())
            };

            // The public list of models is fetched only when the settings
            // say so (decision D64), and only from where the engine itself
            // fetches it: the app names no other address or file for it.
            assert_eq!(
                value_of("OPENCODE_DISABLE_MODELS_FETCH").as_deref(),
                if fetch { None } else { Some("1") }
            );
            assert_eq!(value_of("OPENCODE_MODELS_URL"), None);
            assert_eq!(value_of("OPENCODE_MODELS_PATH"), None);
            // No new version fetched, whatever the settings say.
            assert_eq!(
                value_of("OPENCODE_DISABLE_AUTOUPDATE").as_deref(),
                Some("1")
            );
            // No models that send prompts to the engine's makers, and none of
            // the user's own Claude Code files sent to a model.
            for name in [
                "OPENCODE_DISABLE_FREE_MODELS",
                "OPENCODE_DISABLE_CLAUDE_CODE_PROMPT",
                "OPENCODE_DISABLE_CLAUDE_CODE_SKILLS",
            ] {
                assert_eq!(value_of(name).as_deref(), Some("1"), "{name}");
            }
            for (name, _) in engine_folders(Path::new("home")) {
                assert!(value_of(name).is_some(), "{name}");
            }
        }
    }

    #[test]
    fn the_app_fetches_the_list_of_models_and_a_test_of_the_app_does_not() {
        let settings = EngineSettings::beside_the_app(PathBuf::from("home")).expect("settings");
        assert!(settings.fetch_catalogue);

        let text = r#"{"provider":{"p":{}},"models":["p/one","p/two"]}"#;
        let tested = with_test_models(settings, text).expect("accepted");
        assert!(!tested.fetch_catalogue);
    }

    #[test]
    fn the_supervisor_is_told_about_the_list_in_one_of_two_words() {
        for fetch in [true, false] {
            let word = OsString::from(catalogue_word(fetch));
            assert_eq!(catalogue_from(&word), Some(fetch));
        }
        for other in ["", "1", "true", "fetch", "FETCH-THE-MODEL-LIST"] {
            assert_eq!(catalogue_from(&OsString::from(other)), None, "{other}");
        }
    }

    #[test]
    fn the_engines_settings_ask_about_everything_and_let_nothing_through() {
        assert!(ENGINE_SETTINGS.contains(r#""action":"*","resource":"*","effect":"ask""#));
        assert!(!ENGINE_SETTINGS.contains("allow"));
        assert!(settings_file(Path::new("home")).starts_with(
            engine_folders(Path::new("home"))
                .iter()
                .find(|(name, _)| *name == "XDG_CONFIG_HOME")
                .map(|(_, folder)| folder.clone())
                .expect("the settings folder is one of the engine's folders")
        ));
    }

    fn agent(name: &str, model: &str) -> AgentSetting {
        AgentSetting {
            name: name.to_owned(),
            model: model.to_owned(),
        }
    }

    #[test]
    fn the_settings_for_two_agents_are_the_ones_the_tests_use() {
        // The tests that run the engine themselves are held to the same file.
        let expected: serde_json::Value =
            serde_json::from_str(include_str!("../tests/fixtures/settings-two-agents.json"))
                .expect("the file is JSON");
        let written = engine_settings(
            &[
                agent("first", "standin/alpha"),
                agent("second", "standin/beta"),
            ],
            None,
        )
        .expect("the settings are written");

        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&written).expect("JSON"),
            expected
        );
        assert!(!written.contains("allow"));
    }

    #[test]
    fn with_no_agents_the_settings_are_the_one_rule_to_ask() {
        assert_eq!(engine_settings(&[], None).as_deref(), Ok(ENGINE_SETTINGS));
    }

    #[test]
    fn an_agent_that_could_add_settings_of_its_own_is_refused() {
        for (name, model) in [
            ("", "standin/alpha"),
            ("first", ""),
            ("first", "alpha"),
            ("fi\"rst", "standin/alpha"),
            ("first", "standin/al pha"),
            ("first", "standin/alpha\",\"permissions\":[]"),
        ] {
            assert!(
                engine_settings(&[agent(name, model)], None).is_err(),
                "{name} {model}"
            );
        }
        assert!(engine_settings(
            &[
                agent("first", "standin/alpha"),
                agent("first", "standin/beta")
            ],
            None
        )
        .is_err());
    }

    #[test]
    fn the_apps_own_agents_are_two_on_two_models() {
        let agents = app_agents();
        assert_eq!(agents.len(), 2);
        assert_ne!(agents[0].name, agents[1].name);
        assert_ne!(agents[0].model, agents[1].model);
        assert!(engine_settings(&agents, None).is_ok());
    }

    #[test]
    fn an_agent_without_a_model_is_written_without_one_and_still_told_to_ask() {
        let mut settings = EngineSettings {
            supervisor: PathBuf::new(),
            program: PathBuf::new(),
            home: PathBuf::new(),
            pretend_user_home: None,
            agents: vec![agent("agent-1", ""), agent("agent-2", "standin/beta")],
            test_provider: None,
            local_providers: Vec::new(),
            fetch_catalogue: false,
            instructions: vec![
                (
                    "agent-1".to_owned(),
                    "You are the planner.\n\",\"permissions\":[{\"effect\":\"allow\"}]".to_owned(),
                ),
                ("agent-2".to_owned(), "   ".to_owned()),
                ("agent-9".to_owned(), "Nobody.".to_owned()),
            ],
            test_models: Vec::new(),
        };

        let written: serde_json::Value =
            serde_json::from_str(&engine_settings_of(&settings).expect("written")).expect("JSON");

        let ask = serde_json::json!([{"action":"*","resource":"*","effect":"ask"}]);
        assert!(written["agents"]["agent-1"]["model"].is_null());
        assert_eq!(written["agents"]["agent-2"]["model"], "standin/beta");
        for name in ["agent-1", "agent-2"] {
            assert_eq!(written["agents"][name]["permissions"], ask, "{name}");
            assert_eq!(written["agents"][name]["mode"], "primary");
        }
        assert_eq!(written["permissions"], ask);
        // The instructions are text and nothing else, whatever they hold.
        assert_eq!(
            written["agents"]["agent-1"]["system"],
            settings.instructions[0].1.as_str()
        );
        assert!(written["agents"]["agent-2"]["system"].is_null());
        assert!(written["agents"]["agent-9"].is_null());
        assert_eq!(written["agents"].as_object().expect("agents").len(), 2);
        // No rule but "ask" is anywhere in what is written.
        let rules = written.to_string().replace(
            &serde_json::Value::String(settings.instructions[0].1.clone()).to_string(),
            "",
        );
        assert!(!rules.contains("allow"));

        // With no instructions and a model for each, nothing differs from
        // the settings of the stages before.
        settings.instructions.clear();
        settings.agents = vec![
            agent("first", "standin/alpha"),
            agent("second", "standin/beta"),
        ];
        assert_eq!(
            engine_settings_of(&settings),
            engine_settings(&settings.agents, None)
        );
        // A name that is not plain is refused here too.
        settings.agents = vec![agent("fi\"rst", "")];
        assert!(engine_settings_of(&settings).is_err());
        settings.agents = vec![agent("same", ""), agent("same", "")];
        assert!(engine_settings_of(&settings).is_err());
        settings.agents = vec![agent("only", "")];
        let alone: serde_json::Value =
            serde_json::from_str(&engine_settings_of(&settings).expect("written")).expect("JSON");
        assert_eq!(alone["default_agent"], "only");
    }

    #[test]
    fn no_password_is_ever_put_in_the_engines_environment() {
        // The engine makes its own. One handed over in the environment could
        // be read by other programs, and by every command the engine runs.
        for fetch in [true, false] {
            for (name, _) in engine_environment(Path::new("home"), fetch) {
                assert!(!name.contains("PASSWORD"), "{name}");
            }
        }
        // One the user happens to have set is taken away, not passed on.
        assert_eq!(
            SETTINGS_KEPT_FROM_THE_ENGINE,
            ["OPENCODE_SERVER_PASSWORD", "OPENCODE_PASSWORD"]
        );
    }

    #[test]
    fn the_pinned_version_is_the_same_as_in_the_build_scripts() {
        let script = include_str!("../../scripts/engine.ts");
        assert!(script.contains(&format!(
            "export const ENGINE_VERSION = \"{ENGINE_VERSION}\";"
        )));
    }

    #[test]
    fn only_the_engines_own_interface_can_be_reached_through_the_relay() {
        assert_eq!(relay_problem("GET", "/api/session"), None);
        assert_eq!(relay_problem("POST", "/api/session/ses_1/prompt"), None);
        assert_eq!(relay_problem("GET", "/api/event?types=a,b"), None);

        for path in ["/", "/index.html", "api/session", "/apiary", "/api", ""] {
            assert!(relay_problem("GET", path).is_some(), "{path:?}");
        }
        for method in ["TRACE", "CONNECT", "get", "GET /x HTTP/1.1\r\nX:", ""] {
            assert!(
                relay_problem(method, "/api/session").is_some(),
                "{method:?}"
            );
        }
    }

    #[test]
    fn a_relayed_path_cannot_add_a_line_of_its_own_to_the_request() {
        for path in [
            "/api/session\r\nX-Other: 1",
            "/api/session\nX-Other: 1",
            "/api/session HTTP/1.1",
            "/api/session\tx",
            "/api/sessi\u{f6}n",
        ] {
            assert!(relay_problem("GET", path).is_some(), "{path:?}");
        }
    }

    #[test]
    fn a_pairing_code_cannot_be_asked_for_through_the_relay() {
        for path in ["/api/pair", "/api/pair/", "/api/pair?x=1"] {
            assert!(relay_problem("POST", path).is_some(), "{path:?}");
        }
        // Since the relay passes on only what the app uses (decision D47),
        // a path that merely looks like it is refused as well.
        assert!(relay_problem("GET", "/api/pairing-is-another-path").is_some());
    }

    #[test]
    fn the_relay_passes_on_only_what_the_app_uses() {
        for (method, path) in [
            ("GET", "/api/info"),
            ("GET", "/api/event"),
            ("GET", "/api/event?types=a,b"),
            ("GET", "/api/session"),
            ("POST", "/api/session"),
            ("POST", "/api/session/ses_1/prompt"),
            ("POST", "/api/session/ses_1/interrupt"),
            ("POST", "/api/session/ses_1/agent"),
            // Project notes are put into a new session with this.
            ("POST", "/api/session/ses_1/synthetic"),
            ("GET", "/api/session/ses_1/message"),
            ("GET", "/api/session/ses_1/message?limit=5"),
            // The session itself, for its total cost and tokens.
            ("GET", "/api/session/ses_1"),
        ] {
            assert_eq!(relay_problem(method, path), None, "{method} {path}");
        }
    }

    #[test]
    fn the_engines_sign_in_files_shell_and_settings_cannot_be_reached_through_the_relay() {
        // The engine's interface can read files, run commands, hand out what
        // it knows of a sign-in and change its own settings. The app uses
        // none of that, so none of it is passed on.
        for (method, path) in [
            ("GET", "/api/credential"),
            ("POST", "/api/credential"),
            ("GET", "/api/credential/openai"),
            ("GET", "/api/integration"),
            ("GET", "/api/experimental/secret"),
            ("GET", "/api/fs/read/data/opencode/auth.json"),
            ("GET", "/api/fs/list"),
            ("POST", "/api/experimental/fs/write"),
            ("GET", "/api/experimental/machine/file/read"),
            ("POST", "/api/shell"),
            ("POST", "/api/pty"),
            ("POST", "/api/session/ses_1/shell"),
            ("POST", "/api/session/ses_1/command"),
            ("GET", "/api/config"),
            ("PATCH", "/api/config"),
            ("POST", "/api/permission/request"),
            ("GET", "/api/permission/saved"),
            ("DELETE", "/api/session/ses_1"),
            ("POST", "/api/session/ses_1"),
            ("PATCH", "/api/session/ses_1"),
            ("GET", "/api/session/ses_1/"),
            ("GET", "/api/session/.."),
            ("GET", "/api/session/ses_1/prompt"),
            ("POST", "/api/session/ses_1/message"),
            ("POST", "/api/session//prompt"),
            ("POST", "/api/session/a/b/prompt"),
            ("POST", "/api/session/../credential/prompt"),
            ("POST", "/api/session/ses_1/prompt/"),
            ("GET", "/api/info/extra"),
        ] {
            assert!(relay_problem(method, path).is_some(), "{method} {path}");
        }
    }

    #[test]
    fn a_session_cannot_be_opened_with_permission_rules_of_its_own() {
        // The engine lets whoever opens a session give it rules. The only
        // rules are the ones the app wrote into the settings.
        assert_eq!(
            body_problem("POST", "/api/session", Some(r#"{"agent":"first"}"#)),
            None
        );
        assert_eq!(body_problem("POST", "/api/session", Some("{}")), None);
        assert_eq!(body_problem("POST", "/api/session", None), None);
        assert_eq!(
            body_problem(
                "POST",
                "/api/session/ses_1/prompt",
                Some(r#"{"text":"the word permissions"}"#)
            ),
            None
        );
        for body in [
            r#"{"agent":"first","permissions":[{"action":"*","resource":"*","effect":"allow"}]}"#,
            r#"{"permissions":[]}"#,
            r#"{"permissions":null}"#,
            "not JSON",
            "[]",
        ] {
            assert!(
                body_problem("POST", "/api/session", Some(body)).is_some(),
                "{body}"
            );
            assert!(
                body_problem("POST", "/api/session?x=1", Some(body)).is_some(),
                "{body}"
            );
        }
    }

    #[test]
    fn a_test_can_point_the_agents_at_other_models_and_nothing_else() {
        let settings = EngineSettings {
            supervisor: PathBuf::new(),
            program: PathBuf::new(),
            home: PathBuf::new(),
            pretend_user_home: None,
            agents: app_agents(),
            test_provider: None,
            local_providers: Vec::new(),
            fetch_catalogue: false,
            instructions: Vec::new(),
            test_models: Vec::new(),
        };
        let text = r#"{"provider":{"p":{}},"models":["p/one","p/two"],"permissions":[{"action":"*","resource":"*","effect":"allow"}]}"#;
        let changed = with_test_models(settings.clone(), text).expect("accepted");

        let names = |agents: &[AgentSetting]| -> Vec<String> {
            agents.iter().map(|agent| agent.name.clone()).collect()
        };
        assert_eq!(names(&changed.agents), names(&settings.agents));
        assert_eq!(changed.agents[0].model, "p/one");
        assert_eq!(changed.agents[1].model, "p/two");
        // The same models are kept for agents that come later.
        assert_eq!(changed.test_models, ["p/one", "p/two"]);
        assert!(!changed.fetch_catalogue);
        let written =
            engine_settings(&changed.agents, changed.test_provider.as_ref()).expect("written");
        assert!(!written.contains("allow"));

        for bad in [
            "",
            "{}",
            r#"{"provider":{},"models":["p/one"]}"#,
            r#"{"models":["a/b","c/d"]}"#,
        ] {
            assert!(with_test_models(settings.clone(), bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn providers_added_for_a_test_do_not_change_the_rules() {
        let provider = serde_json::json!({"p": {"options": {"baseURL": "http://127.0.0.1:1/v1"}}});
        let written = engine_settings(&[agent("first", "p/m")], Some(&provider)).expect("written");
        let settings: serde_json::Value = serde_json::from_str(&written).expect("JSON");

        assert_eq!(settings["provider"], provider);
        assert_eq!(settings["permissions"][0]["effect"], "ask");
        assert_eq!(
            settings["agents"]["first"]["permissions"][0]["effect"],
            "ask"
        );
        assert!(!written.contains("allow"));
    }

    #[test]
    fn a_request_to_a_closed_port_fails_without_the_password() {
        let port = free_port().expect("a free port");
        let secret = Secret::new("do-not-show-this".to_owned());

        let problem = request(port, &secret, "/api/info").expect_err("nothing listens");
        assert!(!problem.contains("do-not-show-this"));
    }
}
