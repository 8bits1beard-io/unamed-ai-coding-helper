// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

use std::sync::{Arc, Mutex};

use tauri::Manager;

pub mod agents;
pub mod claude_code;
pub mod engine;
pub mod local;
pub mod models;
pub mod notes;
pub mod outbound;
pub mod projects;
pub mod providers;
pub mod relay;
pub mod secrets;
pub mod sign_in;
pub mod store;
pub mod turns;

use engine::{AgentSetting, Engine, EngineSettings};
use projects::{ChosenFolder, Project, ProjectList};
use relay::{Opened, Relay};
use store::Store;

// The test driver lets another program control the app, so it must never be
// in a build that users install.
#[cfg(all(feature = "ui-test", not(debug_assertions)))]
compile_error!("the `ui-test` feature is for debug builds only");

/// The label of the app's one window, as declared in tauri.conf.json.
const MAIN_WINDOW_LABEL: &str = "main";

/// The title for the app's window: the product name from the one definition.
fn window_title(config: &tauri::Config) -> Option<&str> {
    config.product_name.as_deref()
}

/// What the app knows about its engine. The engine starts in the background,
/// so the window does not wait for it.
#[derive(Debug, Default)]
enum EngineState {
    #[default]
    Starting,
    Running(Engine),
    Failed(String),
    Stopped,
}

/// The engine's state, shared between the app's threads.
type SharedEngine = Arc<Mutex<EngineState>>;

/// What the interface is told about the engine. It holds no secret.
#[derive(Debug, PartialEq, serde::Serialize)]
struct EngineStatus {
    /// "starting", "running", "failed" or "stopped".
    state: &'static str,
    /// The version the engine reported, once it is running.
    version: Option<String>,
    /// Why it failed, in plain words.
    message: Option<String>,
}

fn status_of(state: &EngineState) -> EngineStatus {
    let (state, version, message) = match state {
        EngineState::Starting => ("starting", None, None),
        EngineState::Running(engine) => ("running", Some(engine.version().to_owned()), None),
        EngineState::Failed(problem) => ("failed", None, Some(problem.clone())),
        EngineState::Stopped => ("stopped", None, None),
    };
    EngineStatus {
        state,
        version,
        message,
    }
}

/// The engine can end by itself after a good start. The state must then
/// stop saying that it runs.
fn notice_an_engine_that_ended(state: &mut EngineState) {
    if let EngineState::Running(engine) = state {
        if engine.has_stopped() {
            *state = EngineState::Failed("the engine stopped by itself".to_owned());
        }
    }
}

/// Tells the interface whether the engine is running.
#[tauri::command]
fn engine_status(engine: tauri::State<'_, SharedEngine>) -> EngineStatus {
    match engine.lock() {
        Ok(mut state) => {
            notice_an_engine_that_ended(&mut state);
            status_of(&state)
        }
        Err(_) => status_of(&EngineState::Failed(
            "the app lost track of the engine".to_owned(),
        )),
    }
}

/// Starts the engine in the background and records how it went. If the app
/// was already told to stop by then, the engine is stopped at once.
fn start_engine(shared: SharedEngine, settings: Result<EngineSettings, String>) {
    std::thread::spawn(move || {
        let started = settings.and_then(|settings| Engine::start(&settings));
        let Ok(mut state) = shared.lock() else {
            // Dropping `started` stops the engine.
            return;
        };
        if matches!(*state, EngineState::Starting) {
            *state = match started {
                Ok(engine) => EngineState::Running(engine),
                Err(problem) => EngineState::Failed(problem),
            };
        }
    });
}

/// The replies open between the interface and the engine.
/// The agents the engine was started with. It holds no secret.
type SharedAgents = Arc<Mutex<Vec<AgentSetting>>>;

/// Tells the interface which agents there are and which model each uses.
#[tauri::command]
fn engine_agents(agents: tauri::State<'_, SharedAgents>) -> Vec<AgentSetting> {
    agents
        .lock()
        .map(|agents| agents.clone())
        .unwrap_or_default()
}

type SharedRelay = Arc<Relay>;

/// The name of the app's database file, in the app's data folder. It is
/// beside the engine's folder, not inside it.
const DATABASE_FILE: &str = "app.sqlite";

/// The app's database, or why it could not be opened.
type SharedStore = Arc<Mutex<Result<Store, String>>>;

/// Why the app cannot use its database, in plain words, or nothing when it
/// can.
fn storage_problem_of(store: &SharedStore) -> Option<String> {
    match store.lock() {
        Ok(store) => store.as_ref().err().cloned(),
        Err(_) => Some("The app lost track of its database.".to_owned()),
    }
}

/// Does `work` with the database, or says why there is none.
fn with_store<T>(
    store: &SharedStore,
    work: impl FnOnce(&Store) -> Result<T, String>,
) -> Result<T, String> {
    let store = store
        .lock()
        .map_err(|_| "The app lost track of its database.".to_owned())?;
    match &*store {
        Ok(store) => work(store),
        Err(problem) => Err(problem.clone()),
    }
}

/// The app's own data folder, which no project may touch.
struct DataFolder(std::path::PathBuf);

/// The folder the user chose last, until a project is made of it.
type SharedChoice = Arc<ChosenFolder>;

/// Opens the system's own window for choosing a folder and waits for the
/// user. Gives nothing if they close it without choosing.
#[cfg(not(feature = "ui-test"))]
async fn ask_for_a_folder(window: &tauri::WebviewWindow) -> Option<std::path::PathBuf> {
    rfd::AsyncFileDialog::new()
        .set_title("Choose the project's folder")
        .set_parent(window)
        .pick_folder()
        .await
        .map(|folder| folder.path().to_owned())
}

/// The UI tests cannot work the system's folder window. The build made
/// for them, and only that build, takes the folders from the program that
/// starts it: one for each time the window would have opened, in turn.
// The folder window's crate is not used in that build.
#[cfg(feature = "ui-test")]
use rfd as _;

#[cfg(feature = "ui-test")]
#[allow(clippy::unused_async)]
async fn ask_for_a_folder(_window: &tauri::WebviewWindow) -> Option<std::path::PathBuf> {
    static ASKED: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let folders = std::env::var_os("UI_TEST_PROJECT_FOLDERS")?;
    let turn = ASKED.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    std::env::split_paths(&folders).nth(turn)
}

/// Lets the user choose a folder for a new project. The interface is told
/// which folder it was, to show it, and cannot name one itself.
#[tauri::command]
async fn project_choose_folder(
    window: tauri::WebviewWindow,
    chosen: tauri::State<'_, SharedChoice>,
) -> Result<Option<String>, String> {
    let Some(folder) = ask_for_a_folder(&window).await else {
        return Ok(None);
    };
    let shown = folder.display().to_string();
    *chosen
        .lock()
        .map_err(|_| "The app lost track of the folder you chose.".to_owned())? = Some(folder);
    Ok(Some(shown))
}

/// Makes a project, with this name, of the folder the user chose.
///
/// The project is given its four starter agents (feature F-AGT-2). The
/// engine does not know them until it is started again, which the
/// interface asks for next (see `engine_take_agents`).
#[tauri::command]
fn project_add(
    name: String,
    store: tauri::State<'_, SharedStore>,
    chosen: tauri::State<'_, SharedChoice>,
    data: tauri::State<'_, DataFolder>,
) -> Result<Project, String> {
    with_store(&store, |store| {
        let project = projects::add_chosen(store, &chosen, &name, &data.0)?;
        store.give_starters(project.id)?;
        Ok(project)
    })
}

/// Starts the engine again with the agents as the database has them
/// now, once it has finished starting. Asked for after a project was
/// added. Open replies are closed by it, so the interface does not ask
/// while one is arriving.
#[tauri::command]
async fn engine_take_agents(
    store: tauri::State<'_, SharedStore>,
    restarting: tauri::State<'_, SharedRestarting>,
    keyed: tauri::State<'_, SharedKeyed>,
) -> Result<(), String> {
    let (store, restarting, keyed) = (
        Arc::clone(&store),
        Arc::clone(&restarting),
        Arc::clone(&keyed),
    );
    while_asking_servers(move || restarting.with_what_is_stored(&store, &keyed)).await
}

/// An agent as the interface is shown it.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
struct AgentShown {
    id: i64,
    /// The name the engine knows it by, which a message is sent to.
    engine: String,
    /// The name the user gave it.
    name: String,
    role: String,
    instructions: String,
    /// The model it uses now, as "provider/model", or empty for none.
    model: String,
}

fn shown(agent: agents::Agent, running: &[AgentSetting]) -> AgentShown {
    let engine = agent.engine_name();
    AgentShown {
        model: running
            .iter()
            .find(|known| known.name == engine)
            .map(|known| known.model.clone())
            .unwrap_or_default(),
        id: agent.id,
        engine,
        name: agent.name,
        role: agent.role,
        instructions: agent.instructions,
    }
}

/// A project's agents (features F-AGT-1 and F-AGT-3), each with the
/// model the engine was started with for it.
#[tauri::command]
fn agents_list(
    project: i64,
    store: tauri::State<'_, SharedStore>,
    running: tauri::State<'_, SharedAgents>,
) -> Result<Vec<AgentShown>, String> {
    let running = running
        .lock()
        .map(|agents| agents.clone())
        .unwrap_or_default();
    with_store(&store, |store| {
        Ok(store
            .agents_of(project)?
            .into_iter()
            .map(|agent| shown(agent, &running))
            .collect())
    })
}

/// Adds an agent to a project and starts the engine again so that it
/// knows the agent (feature F-AGT-3).
#[tauri::command]
async fn agent_add(
    project: i64,
    name: String,
    role: String,
    instructions: String,
    store: tauri::State<'_, SharedStore>,
    restarting: tauri::State<'_, SharedRestarting>,
    keyed: tauri::State<'_, SharedKeyed>,
) -> Result<AgentShown, String> {
    let (store, restarting, keyed) = (
        Arc::clone(&store),
        Arc::clone(&restarting),
        Arc::clone(&keyed),
    );
    while_asking_servers(move || {
        restarting.ready()?;
        let added = with_store(&store, |store| {
            store.add_agent(project, &name, &role, &instructions)
        })?;
        restarting.with_what_is_stored(&store, &keyed)?;
        Ok(shown(added, &[]))
    })
    .await
}

/// Changes an agent's name, role and instructions. The engine is started
/// again only if the instructions changed: it knows nothing of the name
/// or the role.
#[tauri::command]
async fn agent_change(
    id: i64,
    name: String,
    role: String,
    instructions: String,
    store: tauri::State<'_, SharedStore>,
    restarting: tauri::State<'_, SharedRestarting>,
    keyed: tauri::State<'_, SharedKeyed>,
) -> Result<bool, String> {
    let (store, restarting, keyed) = (
        Arc::clone(&store),
        Arc::clone(&restarting),
        Arc::clone(&keyed),
    );
    while_asking_servers(move || {
        let before = with_store(&store, |store| store.agent(id))?
            .ok_or_else(|| "There is no such agent.".to_owned())?;
        let told_anew = before.instructions != instructions;
        if told_anew {
            restarting.ready()?;
        }
        with_store(&store, |store| {
            store.change_agent(id, &name, &role, &instructions)
        })?;
        if told_anew {
            restarting.with_what_is_stored(&store, &keyed)?;
        }
        Ok(told_anew)
    })
    .await
}

/// Removes an agent and starts the engine again without it. What the
/// agent said stays in the conversation.
#[tauri::command]
async fn agent_remove(
    id: i64,
    store: tauri::State<'_, SharedStore>,
    restarting: tauri::State<'_, SharedRestarting>,
    keyed: tauri::State<'_, SharedKeyed>,
) -> Result<(), String> {
    let (store, restarting, keyed) = (
        Arc::clone(&store),
        Arc::clone(&restarting),
        Arc::clone(&keyed),
    );
    while_asking_servers(move || {
        restarting.ready()?;
        with_store(&store, |store| store.remove_agent(id))?;
        restarting.with_what_is_stored(&store, &keyed)
    })
    .await
}

/// Tells the interface which projects there are and which one is open.
#[tauri::command]
fn projects_list(store: tauri::State<'_, SharedStore>) -> Result<ProjectList, String> {
    with_store(&store, projects::list)
}

/// Remembers which project is open.
#[tauri::command]
fn project_open(id: i64, store: tauri::State<'_, SharedStore>) -> Result<(), String> {
    with_store(&store, |store| store.open_project(id))
}

/// A project's conversation as it was saved, with its session and usage.
#[tauri::command]
fn conversation_load(
    project: i64,
    store: tauri::State<'_, SharedStore>,
) -> Result<turns::Conversation, String> {
    with_store(&store, |store| store.conversation(project))
}

/// Saves a message as it is sent, before the engine is asked.
#[tauri::command]
fn turn_begin(
    project: i64,
    agent: String,
    model: String,
    question: String,
    store: tauri::State<'_, SharedStore>,
) -> Result<i64, String> {
    with_store(&store, |store| {
        store.begin_turn(project, &agent, &model, &question)
    })
}

/// Saves what has come back so far, or how the turn ended.
#[tauri::command]
fn turn_save(
    turn: i64,
    progress: turns::Progress,
    store: tauri::State<'_, SharedStore>,
) -> Result<(), String> {
    with_store(&store, |store| store.save_turn(turn, &progress))
}

/// Saves which session of the engine a project's conversation runs in.
#[tauri::command]
fn session_remember(
    project: i64,
    session: String,
    agent: String,
    store: tauri::State<'_, SharedStore>,
) -> Result<(), String> {
    with_store(&store, |store| {
        store.remember_session(project, &session, &agent)
    })
}

/// A project's notes. A project without notes has the empty text.
#[tauri::command]
fn notes_load(project: i64, store: tauri::State<'_, SharedStore>) -> Result<String, String> {
    with_store(&store, |store| store.notes(project))
}

/// Saves a project's notes as they are now.
#[tauri::command]
fn notes_save(
    project: i64,
    notes: String,
    store: tauri::State<'_, SharedStore>,
) -> Result<(), String> {
    with_store(&store, |store| store.set_notes(project, &notes))
}

/// The engine's settings as the app makes them when it starts, before
/// the user's choices of models are put in. Kept so that the engine can
/// be started again when a choice changes.
struct BaseSettings(Result<EngineSettings, String>);

/// The longest wait for the engine to finish starting before it is
/// started again for a change that is already made.
const STARTING_WAIT: std::time::Duration = std::time::Duration::from_secs(90);

/// Everything needed to start the engine again with other settings.
struct Restarting {
    engine: SharedEngine,
    agents: SharedAgents,
    relay: SharedRelay,
    base: BaseSettings,
}

type SharedRestarting = Arc<Restarting>;

impl Restarting {
    /// Whether the engine could be started again now. Asked before a
    /// change is saved, so that a change the app has to refuse is not
    /// kept and then met again at the next start.
    fn ready(&self) -> Result<(), String> {
        let state = self
            .engine
            .lock()
            .map_err(|_| "The app lost track of the engine.".to_owned())?;
        restart_problem(&state).map_or(Ok(()), Err)
    }

    /// Waits, for a while, until the engine has finished starting, so
    /// that it can be started again. Used where the change is already
    /// made and only the engine has to catch up: a project or an agent
    /// that was added while the app was still starting.
    fn wait_until_ready(&self) -> Result<(), String> {
        let until = std::time::Instant::now() + STARTING_WAIT;
        loop {
            match self.ready() {
                Ok(()) => return Ok(()),
                Err(problem) if std::time::Instant::now() >= until => return Err(problem),
                Err(_) => {
                    let closing = self
                        .engine
                        .lock()
                        .map(|state| matches!(*state, EngineState::Stopped))
                        .unwrap_or(true);
                    if closing {
                        return self.ready();
                    }
                    std::thread::sleep(std::time::Duration::from_millis(100));
                }
            }
        }
    }

    /// Starts the engine again with the settings as the database has
    /// them now, once the engine has finished starting.
    fn with_what_is_stored(&self, store: &SharedStore, keyed: &KeyedState) -> Result<(), String> {
        self.wait_until_ready()?;
        let settings = with_store(store, |store| Ok(settings_now(&self.base.0, store, keyed)))?;
        self.with(settings)
    }

    /// Stops the engine and starts it again with these settings.
    fn with(&self, settings: Result<EngineSettings, String>) -> Result<(), String> {
        restart_engine(&self.engine, &self.agents, &self.relay, settings)
    }
}

/// The engine's settings with the user's choices of models put in.
fn settings_with_choices(
    base: &Result<EngineSettings, String>,
    choices: &[models::Choice],
) -> Result<EngineSettings, String> {
    base.clone().map(|mut settings| {
        settings.local_providers = models::apply(&mut settings.agents, choices);
        settings
    })
}

/// The app's way out to providers that take a key, and where their keys
/// are kept (decisions D60 and D67).
struct KeyedState {
    /// The app's own listener, or why it could not be started.
    outbound: Result<outbound::Outbound, String>,
    vault: Arc<dyn providers::Vault>,
    /// How the app itself asks a provider for its list of models.
    agent: ureq::Agent,
}

type SharedKeyed = Arc<KeyedState>;

impl KeyedState {
    fn new(vault: Arc<dyn providers::Vault>) -> Self {
        let keys = Arc::clone(&vault);
        Self {
            outbound: outbound::Outbound::start(Arc::new(move |provider: &str| {
                keys.find(&providers::key_name(provider))
            })),
            vault,
            agent: outbound::agent(),
        }
    }
}

/// Agents as the engine is told of them, and what each is told: the
/// engine's name for the agent, and the text.
type StoredAgents = (Vec<AgentSetting>, Vec<(String, String)>);

/// The agents of every project as the engine is told of them, and what
/// each is told. An agent has no model here; the user's choice of one is
/// put in afterwards. `turn_about` is for tests only (see
/// `engine::with_test_models`): models given in turn to the agents of
/// each project. The app passes none.
fn stored_agents(store: &Store, turn_about: &[String]) -> Result<StoredAgents, String> {
    let mut agents = Vec::new();
    let mut instructions = Vec::new();
    let mut place_in_project = std::collections::BTreeMap::<i64, usize>::new();
    for agent in store.all_agents()? {
        let place = place_in_project.entry(agent.project).or_default();
        let model = if turn_about.is_empty() {
            String::new()
        } else {
            turn_about[*place % turn_about.len()].clone()
        };
        *place += 1;
        instructions.push((agent.engine_name(), agent.instructions.clone()));
        agents.push(AgentSetting {
            name: agent.engine_name(),
            model,
        });
    }
    Ok((agents, instructions))
}

/// Every agent there is, by the name the engine knows it by, to check a
/// name the interface gave against.
fn known_agents(store: &Store) -> Result<Vec<AgentSetting>, String> {
    Ok(stored_agents(store, &[])?.0)
}

/// The engine's settings with every choice the user has made put in: the
/// models from servers on their own machines, and the models from
/// providers with a key. The app's listener is told the providers there
/// are now.
fn settings_now(
    base: &Result<EngineSettings, String>,
    store: &Store,
    keyed: &KeyedState,
) -> Result<EngineSettings, String> {
    // The agents of every project, from the database, after any the
    // settings came with (only tests bring their own).
    let mut with_agents = base.clone()?;
    let (stored, instructions) = stored_agents(store, &with_agents.test_models)?;
    with_agents.agents.extend(stored);
    with_agents.instructions = instructions;
    let agents = with_agents.agents.clone();
    let base = &Ok(with_agents);
    let mut settings = settings_with_choices(base, &models::choices_for(store, &agents))?;
    // A model of OpenAI's, chosen after signing in with a ChatGPT plan.
    models::apply_engines_own(
        &mut settings.agents,
        &models::keyed_for(store, &agents),
        sign_in::OPENAI,
    );
    if let Ok(outbound) = &keyed.outbound {
        let reached = providers::all(store)?;
        outbound.set_routes(
            reached
                .iter()
                .map(|provider| (provider.id.clone(), provider.address.clone())),
        );
        let listened: Vec<models::Listened> = reached
            .into_iter()
            .map(|provider| models::Listened {
                base: outbound.address_of(&provider.id),
                id: provider.id,
                name: provider.name,
            })
            .collect();
        settings.local_providers.extend(models::apply_keyed(
            &mut settings.agents,
            &models::keyed_for(store, &agents),
            &listened,
            outbound.pass(),
        ));
    }
    Ok(settings)
}

/// Why the engine cannot be started again now, if it cannot.
fn restart_problem(state: &EngineState) -> Option<String> {
    match state {
        EngineState::Starting => {
            Some("The engine is still starting. Try again in a moment.".to_owned())
        }
        EngineState::Stopped => Some("The app is closing.".to_owned()),
        EngineState::Running(_) | EngineState::Failed(_) => None,
    }
}

/// Stops the engine and starts it again with other settings. Open
/// replies are closed first. Refused while the engine is still starting,
/// so that two starts never run side by side, and once the app is
/// closing.
fn restart_engine(
    engine: &SharedEngine,
    agents: &SharedAgents,
    relay: &SharedRelay,
    settings: Result<EngineSettings, String>,
) -> Result<(), String> {
    let old = {
        let mut state = engine
            .lock()
            .map_err(|_| "The app lost track of the engine.".to_owned())?;
        if let Some(problem) = restart_problem(&state) {
            return Err(problem);
        }
        std::mem::replace(&mut *state, EngineState::Starting)
    };
    relay.close_all();
    // Dropping a running engine stops it and waits until it is gone.
    drop(old);
    if let (Ok(settings), Ok(mut agents)) = (&settings, agents.lock()) {
        agents.clone_from(&settings.agents);
    }
    start_engine(Arc::clone(engine), settings);
    Ok(())
}

/// The agents, and the model the user chose for each that has one.
#[tauri::command]
fn model_choices(store: tauri::State<'_, SharedStore>) -> Result<models::Choices, String> {
    with_store(&store, |store| {
        // The agents of the project that is open. With none open there
        // is nobody to choose a model for.
        let mine = match store.opened_project()? {
            Some(project) => store.agents_of(project)?,
            None => Vec::new(),
        };
        let agents: Vec<AgentSetting> = mine
            .iter()
            .map(|agent| AgentSetting {
                name: agent.engine_name(),
                model: String::new(),
            })
            .collect();
        Ok(models::Choices {
            choices: models::choices_for(store, &agents),
            keyed: models::keyed_for(store, &agents),
            agents: agents.iter().map(|agent| agent.name.clone()).collect(),
            names: mine
                .iter()
                .map(|agent| (agent.engine_name(), agent.name.clone()))
                .collect(),
        })
    })
}

/// Changes which model an agent uses and starts the engine again with
/// it. With a model, the agent uses that model of that server, which
/// must be in the app's list and must list the model now. With none, the
/// agent goes back to its own model.
#[tauri::command]
async fn agent_model_choose(
    agent: String,
    chosen: Option<(String, String)>,
    store: tauri::State<'_, SharedStore>,
    restarting: tauri::State<'_, SharedRestarting>,
    keyed: tauri::State<'_, SharedKeyed>,
) -> Result<(), String> {
    let (store, restarting, keyed) = (
        Arc::clone(&store),
        Arc::clone(&restarting),
        Arc::clone(&keyed),
    );
    while_asking_servers(move || {
        restarting.ready()?;
        let settings = with_store(&store, |store| {
            let known = known_agents(store)?;
            match &chosen {
                Some((address, model)) => {
                    models::pick(store, &known, &agent, address, model, SERVER_LIMIT)?;
                }
                None => store.forget_model(&agent)?,
            }
            Ok(settings_now(&restarting.base.0, store, &keyed))
        })?;
        restarting.with(settings)
    })
    .await
}

/// The providers that take a key, and whether each has one saved
/// (features F-PROV-1 and F-PROV-5). No key is in the answer.
#[tauri::command]
async fn providers_list(
    store: tauri::State<'_, SharedStore>,
    keyed: tauri::State<'_, SharedKeyed>,
) -> Result<Vec<providers::Provider>, String> {
    let (store, keyed) = (Arc::clone(&store), Arc::clone(&keyed));
    while_asking_servers(move || {
        with_store(&store, |store| {
            providers::listed(store, keyed.vault.as_ref())
        })
    })
    .await
}

/// Saves the key the user pasted for a provider, in the keychain. It is
/// used from the next request on; the engine is not started again.
#[tauri::command]
async fn provider_key_save(
    provider: String,
    key: String,
    store: tauri::State<'_, SharedStore>,
    keyed: tauri::State<'_, SharedKeyed>,
) -> Result<(), String> {
    let (store, keyed) = (Arc::clone(&store), Arc::clone(&keyed));
    while_asking_servers(move || {
        with_store(&store, |store| {
            providers::save_key(store, keyed.vault.as_ref(), &provider, key)
        })
    })
    .await
}

/// Removes a provider's key from the keychain. It stops working at once.
#[tauri::command]
async fn provider_key_remove(
    provider: String,
    store: tauri::State<'_, SharedStore>,
    keyed: tauri::State<'_, SharedKeyed>,
) -> Result<(), String> {
    let (store, keyed) = (Arc::clone(&store), Arc::clone(&keyed));
    while_asking_servers(move || {
        with_store(&store, |store| {
            providers::remove_key(store, keyed.vault.as_ref(), &provider)
        })
    })
    .await
}

/// What the app's listener needs to know after the providers changed.
fn tell_the_listener(store: &Store, keyed: &KeyedState) -> Result<(), String> {
    if let Ok(outbound) = &keyed.outbound {
        outbound.set_routes(
            providers::all(store)?
                .into_iter()
                .map(|provider| (provider.id, provider.address)),
        );
    }
    Ok(())
}

/// Adds an OpenAI-compatible endpoint of the user's own: a name, an
/// address and a key (feature F-PROV-5).
#[tauri::command]
async fn provider_add(
    name: String,
    address: String,
    key: String,
    store: tauri::State<'_, SharedStore>,
    keyed: tauri::State<'_, SharedKeyed>,
) -> Result<(), String> {
    let (store, keyed) = (Arc::clone(&store), Arc::clone(&keyed));
    while_asking_servers(move || {
        with_store(&store, |store| {
            providers::add_endpoint(store, keyed.vault.as_ref(), &name, &address, key)?;
            tell_the_listener(store, &keyed)
        })
    })
    .await
}

/// Removes an endpoint the user added, with its key. An agent that used
/// one of its models goes back to its own, and the engine is then started
/// again.
#[tauri::command]
async fn provider_remove(
    endpoint: i64,
    store: tauri::State<'_, SharedStore>,
    restarting: tauri::State<'_, SharedRestarting>,
    keyed: tauri::State<'_, SharedKeyed>,
) -> Result<(), String> {
    let (store, restarting, keyed) = (
        Arc::clone(&store),
        Arc::clone(&restarting),
        Arc::clone(&keyed),
    );
    while_asking_servers(move || {
        restarting.ready()?;
        let settings = with_store(&store, |store| {
            let removed = providers::remove_endpoint(store, keyed.vault.as_ref(), endpoint)?;
            tell_the_listener(store, &keyed)?;
            let mut was_used = false;
            for choice in models::keyed_for(store, &known_agents(store)?) {
                if choice.provider == removed {
                    store.forget_model(&choice.agent)?;
                    was_used = true;
                }
            }
            Ok(was_used.then(|| settings_now(&restarting.base.0, store, &keyed)))
        })?;
        match settings {
            Some(settings) => restarting.with(settings),
            None => Ok(()),
        }
    })
    .await
}

/// A provider and its key, for a request the app makes itself.
fn provider_and_key(
    store: &SharedStore,
    keyed: &KeyedState,
    provider: &str,
) -> Result<(providers::Reached, secrets::Credential), String> {
    let reached = with_store(store, |store| providers::one(store, provider))?;
    let key = keyed
        .vault
        .find(&providers::key_name(&reached.id))?
        .ok_or_else(|| format!("Save a key for {} first.", reached.name))?;
    Ok((reached, key))
}

/// The models a provider lists now, asked with the user's key (feature
/// F-PROV-6). Nothing is kept: the list is the provider's own each time.
#[tauri::command]
async fn provider_models(
    provider: String,
    store: tauri::State<'_, SharedStore>,
    keyed: tauri::State<'_, SharedKeyed>,
) -> Result<Vec<String>, String> {
    let (store, keyed) = (Arc::clone(&store), Arc::clone(&keyed));
    while_asking_servers(move || {
        let (reached, key) = provider_and_key(&store, &keyed, &provider)?;
        providers::models_of(&keyed.agent, &reached, &key)
    })
    .await
}

/// Gives an agent a model of a provider with a key and starts the engine
/// again with it. The agent must be one of the app's, the provider must
/// have a key, and it must list that model now.
#[tauri::command]
async fn agent_model_choose_keyed(
    agent: String,
    provider: String,
    model: String,
    store: tauri::State<'_, SharedStore>,
    restarting: tauri::State<'_, SharedRestarting>,
    keyed: tauri::State<'_, SharedKeyed>,
) -> Result<(), String> {
    let (store, restarting, keyed) = (
        Arc::clone(&store),
        Arc::clone(&restarting),
        Arc::clone(&keyed),
    );
    while_asking_servers(move || {
        let known = with_store(&store, known_agents)?;
        if !known.iter().any(|known| known.name == agent) {
            return Err("There is no such agent.".to_owned());
        }
        if let Err(problem) = &keyed.outbound {
            return Err(format!(
                "The app cannot reach providers with a key: {problem}."
            ));
        }
        let (reached, key) = provider_and_key(&store, &keyed, &provider)?;
        let listed = providers::models_of(&keyed.agent, &reached, &key)?;
        if !listed.contains(&model) {
            return Err(format!(
                "{} does not list that model any more. Look again and choose one it lists.",
                reached.name
            ));
        }
        restarting.ready()?;
        let settings = with_store(&store, |store| {
            store.choose_keyed(&agent, &reached.id, &model)?;
            Ok(settings_now(&restarting.base.0, store, &keyed))
        })?;
        restarting.with(settings)
    })
    .await
}

/// Where the running engine is and its password, for the backend's own
/// requests to it.
fn engine_access(engine: &SharedEngine) -> Result<(u16, engine::Secret), String> {
    match engine.lock() {
        Ok(state) => match &*state {
            EngineState::Running(engine) => Ok(engine.access()),
            EngineState::Starting => {
                Err("The engine is still starting. Try again in a moment.".to_owned())
            }
            _ => Err("The engine is not running.".to_owned()),
        },
        Err(_) => Err("The app lost track of the engine.".to_owned()),
    }
}

/// Does `work` with a way to ask the running engine, away from the
/// threads that serve the window.
async fn with_the_engine<T: Send + 'static>(
    engine: &SharedEngine,
    work: impl FnOnce(sign_in::Ask<'_>) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let (port, password) = engine_access(engine)?;
    while_asking_servers(move || {
        work(&|method, path, body| engine::ask(port, &password, method, path, body))
    })
    .await
}

/// The ChatGPT sign-in that was started and has not ended, if there is
/// one. Kept here so that the interface never has to name it.
type SharedSignIn = Arc<Mutex<Option<sign_in::Attempt>>>;

fn sign_in_now(kept: &SharedSignIn) -> Result<Option<sign_in::Attempt>, String> {
    kept.lock()
        .map(|kept| kept.clone())
        .map_err(|_| "The app lost track of the sign-in.".to_owned())
}

fn keep_sign_in(kept: &SharedSignIn, attempt: Option<sign_in::Attempt>) {
    if let Ok(mut kept) = kept.lock() {
        *kept = attempt;
    }
}

/// Whether the user is signed in with a ChatGPT plan (feature F-PROV-2).
/// One word: the app learns nothing else about the sign-in.
#[tauri::command]
async fn chatgpt_status(engine: tauri::State<'_, SharedEngine>) -> Result<bool, String> {
    with_the_engine(&engine, sign_in::signed_in).await
}

/// What the interface is told of a sign-in that was started.
#[derive(Debug, Clone, serde::Serialize)]
struct SignInShown {
    /// OpenAI's page for the user's browser.
    address: String,
    instructions: String,
}

/// Starts the engine's own sign-in with a ChatGPT plan. One that was
/// already open is dropped first.
#[tauri::command]
async fn chatgpt_sign_in(
    engine: tauri::State<'_, SharedEngine>,
    kept: tauri::State<'_, SharedSignIn>,
) -> Result<SignInShown, String> {
    let earlier = sign_in_now(&kept)?;
    let kept = Arc::clone(&kept);
    with_the_engine(&engine, move |ask| {
        if let Some(earlier) = earlier {
            sign_in::cancel(ask, &earlier.id)?;
        }
        keep_sign_in(&kept, None);
        let attempt = sign_in::start(ask)?;
        let shown = SignInShown {
            address: attempt.address.clone(),
            instructions: attempt.instructions.clone(),
        };
        keep_sign_in(&kept, Some(attempt));
        Ok(shown)
    })
    .await
}

/// How the sign-in stands, for the interface.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
struct SignInProgress {
    /// "none", "pending", "complete" or "ended".
    state: &'static str,
    /// Why it ended without a sign-in.
    reason: Option<String>,
}

fn progress_of(state: Option<sign_in::State>) -> SignInProgress {
    let (state, reason) = match state {
        None => ("none", None),
        Some(sign_in::State::Pending) => ("pending", None),
        Some(sign_in::State::Complete) => ("complete", None),
        Some(sign_in::State::Ended(reason)) => ("ended", Some(reason)),
    };
    SignInProgress { state, reason }
}

/// Asks the engine how the sign-in stands. Once it has ended, either way,
/// the app forgets it.
#[tauri::command]
async fn chatgpt_sign_in_state(
    engine: tauri::State<'_, SharedEngine>,
    kept: tauri::State<'_, SharedSignIn>,
) -> Result<SignInProgress, String> {
    let Some(attempt) = sign_in_now(&kept)? else {
        return Ok(progress_of(None));
    };
    let kept = Arc::clone(&kept);
    with_the_engine(&engine, move |ask| {
        let state = sign_in::state(ask, &attempt.id)?;
        if state != sign_in::State::Pending {
            keep_sign_in(&kept, None);
        }
        Ok(progress_of(Some(state)))
    })
    .await
}

/// Drops the sign-in that is open, if one is. The app is then as it was.
#[tauri::command]
async fn chatgpt_sign_in_cancel(
    engine: tauri::State<'_, SharedEngine>,
    kept: tauri::State<'_, SharedSignIn>,
) -> Result<(), String> {
    let Some(attempt) = sign_in_now(&kept)? else {
        return Ok(());
    };
    keep_sign_in(&kept, None);
    with_the_engine(&engine, move |ask| sign_in::cancel(ask, &attempt.id)).await
}

/// Opens an address in the user's own browser. Only one of OpenAI's
/// sign-in pages is ever opened, and the address is handed to the system
/// as one piece, never through a shell.
fn open_in_browser(address: &str) -> Result<(), String> {
    if !sign_in::is_a_sign_in_page(address) {
        return Err("The app opens only OpenAI's sign-in page.".to_owned());
    }
    let mut command = if cfg!(target_os = "macos") {
        let mut command = std::process::Command::new("/usr/bin/open");
        command.arg(address);
        command
    } else if cfg!(windows) {
        let mut command = std::process::Command::new("rundll32");
        command.args(["url.dll,FileProtocolHandler", address]);
        command
    } else {
        return Err("Copy the address into your browser.".to_owned());
    };
    command
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|error| {
            format!("The browser could not be opened: {error}. Copy the address into it.")
        })
}

/// Opens the page of the sign-in that is open in the user's browser. The
/// interface names no address: the one the engine gave is used.
#[tauri::command]
fn chatgpt_open_browser(kept: tauri::State<'_, SharedSignIn>) -> Result<(), String> {
    match sign_in_now(&kept)? {
        Some(attempt) => open_in_browser(&attempt.address),
        None => Err("There is no sign-in open. Start it again.".to_owned()),
    }
}

/// The OpenAI models the engine lists now. None until the user is signed
/// in.
#[tauri::command]
async fn chatgpt_models(engine: tauri::State<'_, SharedEngine>) -> Result<Vec<String>, String> {
    with_the_engine(&engine, sign_in::models).await
}

/// Gives an agent one of OpenAI's models and starts the engine again
/// with it. The agent must be one of the app's, and the engine must list
/// that model now, which it does only while the user is signed in.
#[tauri::command]
async fn agent_model_choose_chatgpt(
    agent: String,
    model: String,
    store: tauri::State<'_, SharedStore>,
    engine: tauri::State<'_, SharedEngine>,
    restarting: tauri::State<'_, SharedRestarting>,
    keyed: tauri::State<'_, SharedKeyed>,
) -> Result<(), String> {
    let known = with_store(&store, known_agents)?;
    if !known.iter().any(|known| known.name == agent) {
        return Err("There is no such agent.".to_owned());
    }
    let (store, restarting, keyed) = (
        Arc::clone(&store),
        Arc::clone(&restarting),
        Arc::clone(&keyed),
    );
    with_the_engine(&engine, move |ask| {
        if !sign_in::models(ask)?.contains(&model) {
            return Err(
                "OpenAI does not list that model for you now. Look again and choose one it lists."
                    .to_owned(),
            );
        }
        restarting.ready()?;
        let settings = with_store(&store, |store| {
            store.choose_keyed(&agent, sign_in::OPENAI, &model)?;
            Ok(settings_now(&restarting.base.0, store, &keyed))
        })?;
        restarting.with(settings)
    })
    .await
}

/// Signs out of the ChatGPT plan: the engine forgets the sign-in. An
/// agent that used one of OpenAI's models goes back to its own, and the
/// engine is then started again.
#[tauri::command]
async fn chatgpt_sign_out(
    store: tauri::State<'_, SharedStore>,
    engine: tauri::State<'_, SharedEngine>,
    restarting: tauri::State<'_, SharedRestarting>,
    keyed: tauri::State<'_, SharedKeyed>,
) -> Result<(), String> {
    let (store, restarting, keyed) = (
        Arc::clone(&store),
        Arc::clone(&restarting),
        Arc::clone(&keyed),
    );
    with_the_engine(&engine, move |ask| {
        restarting.ready()?;
        sign_in::sign_out(ask)?;
        let settings = with_store(&store, |store| {
            let mut was_used = false;
            for choice in models::keyed_for(store, &known_agents(store)?) {
                if choice.provider == sign_in::OPENAI {
                    store.forget_model(&choice.agent)?;
                    was_used = true;
                }
            }
            Ok(was_used.then(|| settings_now(&restarting.base.0, store, &keyed)))
        })?;
        match settings {
            Some(settings) => restarting.with(settings),
            None => Ok(()),
        }
    })
    .await
}

/// Whether Claude Code is on this computer (feature F-PROV-3). The app
/// looks for the program by name and does nothing else with it.
#[tauri::command]
fn claude_code_status() -> claude_code::Status {
    claude_code::status()
}

/// The longest the app waits for a model server at each step.
const SERVER_LIMIT: std::time::Duration = std::time::Duration::from_secs(3);

/// Runs work that waits on a model server away from the threads that
/// serve the window.
async fn while_asking_servers<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "The app stopped before the model servers answered.".to_owned())?
}

/// The model servers on the user's own machines and the models each
/// holds: Ollama and LM Studio at their usual addresses on this machine,
/// then the addresses the user added (feature F-PROV-4). If the database
/// cannot be read, the two on this machine are still looked at.
#[tauri::command]
async fn local_servers(store: tauri::State<'_, SharedStore>) -> Result<Vec<local::Server>, String> {
    let saved = with_store(&store, Store::servers).unwrap_or_default();
    while_asking_servers(move || Ok(local::survey(&saved, SERVER_LIMIT))).await
}

/// Adds the model server at an address the user typed. It is kept only
/// if Ollama or LM Studio answers there.
#[tauri::command]
async fn local_server_add(
    address: String,
    store: tauri::State<'_, SharedStore>,
) -> Result<local::Server, String> {
    let store = Arc::clone(&store);
    while_asking_servers(move || {
        local::add(&address, SERVER_LIMIT, |kind, address| {
            with_store(&store, |store| store.add_server(kind, address))
        })
    })
    .await
}

/// Forgets a model server the user added.
#[tauri::command]
fn local_server_remove(id: i64, store: tauri::State<'_, SharedStore>) -> Result<(), String> {
    with_store(&store, |store| store.remove_server(id))
}

/// Tells the interface whether the app can save anything.
#[tauri::command]
fn storage_problem(store: tauri::State<'_, SharedStore>) -> Option<String> {
    storage_problem_of(&store)
}

/// Runs work that waits on the engine away from the threads that serve
/// the window.
async fn off_the_window<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|_| "the request to the engine was cut short".to_owned())?
}

/// Sends a request from the interface to the engine and opens the reply
/// (decision D44). The interface names a method, a path and a body. The
/// address and the password are added here and never given to it.
#[tauri::command]
async fn engine_open(
    engine: tauri::State<'_, SharedEngine>,
    relay: tauri::State<'_, SharedRelay>,
    store: tauri::State<'_, SharedStore>,
    method: String,
    path: String,
    body: Option<String>,
) -> Result<Opened, String> {
    // A session is opened only in a folder the user made a project of.
    if opens_a_session(&method, &path) {
        let problem = with_store(&store, |store| {
            Ok(projects::session_problem(store, body.as_deref()))
        })?;
        if let Some(problem) = problem {
            return Err(problem);
        }
    }
    let access = match engine.lock() {
        Ok(state) => match &*state {
            EngineState::Running(engine) => Some(engine.access()),
            _ => None,
        },
        Err(_) => None,
    };
    let (port, password) = access.ok_or_else(|| "the engine is not running".to_owned())?;
    let relay = Arc::clone(&relay);
    off_the_window(move || relay.open(port, &password, &method, &path, body.as_deref())).await
}

/// Whether a request to the engine is one that opens a session.
fn opens_a_session(method: &str, path: &str) -> bool {
    let name = path.split(['?', '#']).next().unwrap_or_default();
    method == "POST" && name.trim_end_matches('/') == "/api/session"
}

/// The next piece of an open reply, as raw bytes. An empty piece means the
/// reply has ended.
#[tauri::command]
async fn engine_read(
    relay: tauri::State<'_, SharedRelay>,
    id: u64,
) -> Result<tauri::ipc::Response, String> {
    let relay = Arc::clone(&relay);
    off_the_window(move || relay.read(id))
        .await
        .map(tauri::ipc::Response::new)
}

/// Closes a reply the interface no longer wants.
#[tauri::command]
fn engine_close(relay: tauri::State<'_, SharedRelay>, id: u64) {
    relay.close(id);
}

/// Stops the engine and waits until it is gone.
fn stop_engine(shared: &SharedEngine) {
    if let Ok(mut state) = shared.lock() {
        // Replacing the state drops a running engine, which stops it.
        *state = EngineState::Stopped;
    }
}

/// Starts the app and opens its window.
pub fn run() {
    // The app's program has a second job: supervising the engine. When it
    // was started for that job, it does it here and never opens a window.
    if engine::run_as_supervisor_if_asked() {
        return;
    }

    let builder = tauri::Builder::default();
    let shared_engine = SharedEngine::default();
    let engine_at_exit = Arc::clone(&shared_engine);
    let shared_agents = SharedAgents::default();
    let agents_at_setup = Arc::clone(&shared_agents);
    let shared_relay = SharedRelay::default();
    let relay_at_exit = Arc::clone(&shared_relay);
    let relay_at_setup = Arc::clone(&shared_relay);

    // The UI tests control the app through this driver. It listens on a
    // local port, so it is built in only when asked for (see `ui-test` in
    // Cargo.toml), and it starts only when the test runner names a port.
    #[cfg(feature = "ui-test")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());

    builder
        .manage(Arc::clone(&shared_engine))
        .manage(Arc::clone(&shared_relay))
        .manage(shared_agents)
        .manage(SharedSignIn::default())
        .invoke_handler(tauri::generate_handler![
            engine_status,
            storage_problem,
            projects_list,
            project_choose_folder,
            project_add,
            project_open,
            conversation_load,
            turn_begin,
            turn_save,
            session_remember,
            notes_load,
            notes_save,
            claude_code_status,
            model_choices,
            agent_model_choose,
            providers_list,
            provider_key_save,
            provider_key_remove,
            provider_add,
            provider_remove,
            provider_models,
            agent_model_choose_keyed,
            agents_list,
            engine_take_agents,
            agent_add,
            agent_change,
            agent_remove,
            chatgpt_status,
            chatgpt_sign_in,
            chatgpt_sign_in_state,
            chatgpt_sign_in_cancel,
            chatgpt_open_browser,
            chatgpt_models,
            agent_model_choose_chatgpt,
            chatgpt_sign_out,
            local_servers,
            local_server_add,
            local_server_remove,
            engine_agents,
            engine_open,
            engine_read,
            engine_close
        ])
        .setup(move |app| {
            // The database is opened before the window can ask for anything.
            let data = app
                .path()
                .app_data_dir()
                .map_err(|error| format!("The app has no data folder: {error}."));
            // A reply saved as arriving was cut short when the app last
            // ended, unless another copy of the app is running.
            let store = data
                .clone()
                .and_then(|folder| Store::open(&folder.join(DATABASE_FILE)));
            let (store, running) = match &data {
                Ok(folder) => {
                    let (store, running) = turns::mark_if_alone(store, &folder.join(DATABASE_FILE));
                    (store, Some(running))
                }
                Err(_) => (store, None),
            };
            // Keys are kept in the system's keychain, under the app's own
            // identifier.
            let keyed: SharedKeyed = Arc::new(KeyedState::new(Arc::new(secrets::Keychain::new(
                &app.config().identifier,
            ))));
            app.manage(Arc::clone(&keyed));

            // Kept until the app ends.
            app.manage(running);
            app.manage(DataFolder(data.unwrap_or_default()));
            app.manage(SharedChoice::default());

            // The engine keeps its files in the app's own data folder.
            let settings = app
                .path()
                .app_data_dir()
                .map_err(|error| format!("the app has no data folder: {error}"))
                .and_then(|folder| EngineSettings::beside_the_app(folder.join("engine")));

            // The UI tests run the real app against a model on the test
            // machine. Only the build made for them can be told to, and
            // only by the program that starts it.
            #[cfg(feature = "ui-test")]
            let settings =
                settings.and_then(|settings| match std::env::var("UI_TEST_ENGINE_MODELS") {
                    Ok(text) => engine::with_test_models(settings, &text),
                    Err(_) => Ok(settings),
                });

            // An agent the user chose a model for gets that model, and
            // the engine is told where it comes from. The choices are
            // read before the engine's settings are written.
            let base = settings;
            // A project from before agents were kept in the database is
            // given its four starters now, before the engine starts.
            if let Ok(store) = &store {
                for project in store.projects().unwrap_or_default() {
                    let _ = store.give_starters(project.id);
                }
            }
            let settings = match &store {
                Ok(store) => settings_now(&base, store, &keyed),
                Err(_) => base.clone(),
            };
            app.manage(SharedRestarting::new(Restarting {
                engine: Arc::clone(&shared_engine),
                agents: Arc::clone(&agents_at_setup),
                relay: Arc::clone(&relay_at_setup),
                base: BaseSettings(base),
            }));
            app.manage(SharedStore::new(Mutex::new(store)));

            if let (Ok(settings), Ok(mut agents)) = (&settings, agents_at_setup.lock()) {
                agents.clone_from(&settings.agents);
            }
            start_engine(shared_engine, settings);

            // The product name is defined once, as `productName` in tauri.conf.json.
            // The window title is read from it here, so the name is never repeated.
            let title = window_title(app.config()).map(str::to_owned);
            if let (Some(window), Some(title)) = (app.get_webview_window(MAIN_WINDOW_LABEL), title)
            {
                window.set_title(&title)?;
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("the app could not start")
        .run(move |_app, event| {
            // Sent once, however the app is closed: by its menu, by closing
            // the window, or by the system. If the app fails instead, the
            // supervisor stops the engine (see engine.rs).
            if let tauri::RunEvent::Exit = event {
                relay_at_exit.close_all();
                stop_engine(&engine_at_exit);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{opens_a_session, storage_problem_of, SharedStore};
    use super::{status_of, stop_engine, EngineState, SharedEngine};
    use std::sync::Mutex;

    /// The check on a session's folder is made for every way of writing the
    /// request that opens one, and for no other request.
    #[test]
    fn the_request_that_opens_a_session_is_known_however_it_is_written() {
        for path in [
            "/api/session",
            "/api/session?x=1",
            "/api/session/",
            "/api/session#a",
        ] {
            assert!(opens_a_session("POST", path), "{path}");
        }
        assert!(!opens_a_session("GET", "/api/session"));
        assert!(!opens_a_session("POST", "/api/session/ses_1/prompt"));
        assert!(!opens_a_session("POST", "/api/info"));
    }

    /// A database that could not be opened is reported with its reason, and
    /// one that could is reported as no problem.
    #[test]
    fn the_storage_problem_is_the_reason_the_database_could_not_be_opened() {
        let failed = SharedStore::new(Mutex::new(Err("it is damaged".to_owned())));
        assert_eq!(
            storage_problem_of(&failed).as_deref(),
            Some("it is damaged")
        );

        let folder = std::env::temp_dir().join(format!("lib-store-test-{}", std::process::id()));
        let opened = super::Store::open(&folder.join(super::DATABASE_FILE));
        assert!(opened.is_ok(), "{opened:?}");
        assert_eq!(
            storage_problem_of(&SharedStore::new(Mutex::new(opened))),
            None
        );
        let _ = std::fs::remove_dir_all(&folder);
    }
    use super::{window_title, MAIN_WINDOW_LABEL};

    /// The interface is told the state and nothing secret.
    #[test]
    fn the_status_names_the_state_and_carries_the_reason_for_a_failure() {
        let starting = status_of(&EngineState::Starting);
        assert_eq!(starting.state, "starting");
        assert_eq!((starting.version, starting.message), (None, None));

        let failed = status_of(&EngineState::Failed("no engine".to_owned()));
        assert_eq!(failed.state, "failed");
        assert_eq!(failed.message.as_deref(), Some("no engine"));

        assert_eq!(status_of(&EngineState::Stopped).state, "stopped");
    }

    /// The status sent to the interface has exactly these three fields.
    #[test]
    fn the_status_has_no_field_that_could_carry_the_password() {
        let json = serde_json::to_value(status_of(&EngineState::Starting)).expect("JSON");
        let mut fields: Vec<&String> = json.as_object().expect("an object").keys().collect();
        fields.sort();
        assert_eq!(fields, ["message", "state", "version"]);
    }

    /// Once the app is told to stop, a slow start cannot bring the engine back.
    #[test]
    fn the_engine_is_not_started_again_while_it_is_starting_or_once_the_app_closes() {
        use super::{restart_engine, SharedAgents, SharedRelay};
        let (agents, relay) = (SharedAgents::default(), SharedRelay::default());
        let no_settings = || Err("unused".to_owned());

        // Still starting: a second start beside the first is refused.
        let engine = SharedEngine::default();
        let why = restart_engine(&engine, &agents, &relay, no_settings()).unwrap_err();
        assert!(why.contains("still starting"), "{why}");
        assert!(matches!(*engine.lock().unwrap(), EngineState::Starting));

        // The app is closing: nothing is started.
        stop_engine(&engine);
        let why = restart_engine(&engine, &agents, &relay, no_settings()).unwrap_err();
        assert!(why.contains("closing"), "{why}");
        assert!(matches!(*engine.lock().unwrap(), EngineState::Stopped));
    }

    #[test]
    fn an_engine_that_failed_can_be_started_again_and_says_why_if_it_fails_again() {
        use super::{restart_engine, SharedAgents, SharedRelay};
        let (agents, relay) = (SharedAgents::default(), SharedRelay::default());
        let engine = SharedEngine::default();
        *engine.lock().unwrap() = EngineState::Failed("the first reason".to_owned());

        restart_engine(
            &engine,
            &agents,
            &relay,
            Err("the second reason".to_owned()),
        )
        .expect("started again");

        // The start runs in the background and records how it went.
        let limit = std::time::Instant::now() + std::time::Duration::from_secs(10);
        loop {
            if let EngineState::Failed(why) = &*engine.lock().unwrap() {
                assert_eq!(why, "the second reason");
                break;
            }
            assert!(std::time::Instant::now() < limit, "the start never ended");
            std::thread::sleep(std::time::Duration::from_millis(10));
        }
    }

    #[test]
    fn the_settings_with_choices_keep_everything_else_as_it_was() {
        use super::settings_with_choices;
        use crate::engine::{app_agents, EngineSettings};
        use crate::local::Kind;
        use crate::models::Choice;
        let base = Ok(EngineSettings {
            supervisor: "supervisor".into(),
            program: "program".into(),
            home: "home".into(),
            pretend_user_home: None,
            agents: app_agents(),
            test_provider: None,
            local_providers: Vec::new(),
            fetch_catalogue: false,
            instructions: Vec::new(),
            test_models: Vec::new(),
        });
        let choice = Choice {
            agent: "second".to_owned(),
            kind: Kind::Ollama,
            address: "http://127.0.0.1:11434".to_owned(),
            model: "llama4:latest".to_owned(),
        };

        let changed = settings_with_choices(&base, &[choice]).expect("settings");
        let same = settings_with_choices(&base, &[]).expect("settings");

        assert_eq!(same.agents, app_agents());
        assert!(same.local_providers.is_empty());
        assert_eq!(changed.agents[0], app_agents()[0]);
        assert_eq!(
            changed.agents[1].model,
            "ollama-127-0-0-1-11434/llama4:latest"
        );
        assert_eq!(changed.local_providers.len(), 1);
        assert_eq!(changed.home, std::path::PathBuf::from("home"));
        assert_eq!(
            settings_with_choices(&Err("no folder".to_owned()), &[]).unwrap_err(),
            "no folder"
        );
    }

    #[test]
    fn the_settings_hold_a_model_from_a_provider_with_a_key_at_the_apps_own_address() {
        use super::{settings_now, EngineSettings, KeyedState};
        use crate::engine::{app_agents, LocalProvider};
        use crate::providers::tests::{Memory, Place};
        use std::sync::Arc;
        let place = Place::new("settings-now");
        let store = place.store();
        let keyed = KeyedState::new(Arc::new(Memory::default()));
        let base = Ok(EngineSettings {
            supervisor: "supervisor".into(),
            program: "program".into(),
            home: "home".into(),
            pretend_user_home: None,
            agents: app_agents(),
            test_provider: None,
            local_providers: Vec::new(),
            fetch_catalogue: false,
            instructions: Vec::new(),
            test_models: Vec::new(),
        });
        let second = app_agents()[1].name.clone();

        // With no choice the settings are the app's own.
        let plain = settings_now(&base, &store, &keyed).expect("settings");
        assert_eq!(plain.agents, app_agents());
        assert!(plain.local_providers.is_empty());

        store
            .choose_keyed(&second, "key-openai", "some-model")
            .expect("kept");
        let settings = settings_now(&base, &store, &keyed).expect("settings");

        let outbound = keyed.outbound.as_ref().expect("the app listens");
        assert_eq!(settings.agents[0], app_agents()[0]);
        assert_eq!(settings.agents[1].model, "key-openai/some-model");
        assert_eq!(
            settings.local_providers,
            [LocalProvider {
                id: "key-openai".to_owned(),
                name: "OpenAI".to_owned(),
                base: outbound.address_of("key-openai"),
                models: vec!["some-model".to_owned()],
                pass: Some(outbound.pass().to_owned()),
            }]
        );

        // A choice whose provider is no longer there changes nothing.
        store
            .choose_keyed(&second, "key-endpoint-41", "some-model")
            .expect("kept");
        let gone = settings_now(&base, &store, &keyed).expect("settings");
        assert_eq!(gone.agents, app_agents());
        assert!(gone.local_providers.is_empty());
    }

    #[test]
    fn the_settings_hold_every_projects_agents_with_their_instructions_and_no_permission() {
        use super::{settings_now, EngineSettings, KeyedState};
        use crate::providers::tests::{Memory, Place};
        use std::sync::Arc;
        let place = Place::new("stored-agents");
        let store = place.store();
        let keyed = KeyedState::new(Arc::new(Memory::default()));
        let mut plain = EngineSettings {
            supervisor: "supervisor".into(),
            program: "program".into(),
            home: "home".into(),
            pretend_user_home: None,
            agents: Vec::new(),
            test_provider: None,
            local_providers: Vec::new(),
            fetch_catalogue: false,
            instructions: Vec::new(),
            test_models: Vec::new(),
        };
        let mut projects = Vec::new();
        for name in ["one", "two"] {
            store
                .connection
                .execute(
                    "INSERT INTO projects (name, folder) VALUES (?1, ?2)",
                    (name, format!("/scratch/{name}")),
                )
                .expect("a project");
            let id = store.connection.last_insert_rowid();
            assert_eq!(store.give_starters(id), Ok(true));
            projects.push(id);
        }
        let mine = store
            .add_agent(projects[0], "tester", "Tests", "Only ever answer: tested.")
            .expect("added");

        // The app: nine agents, none with a model, each told its own
        // instructions.
        let settings = settings_now(&Ok(plain.clone()), &store, &keyed).expect("settings");
        assert_eq!(settings.agents.len(), 9);
        assert!(settings.agents.iter().all(|agent| agent.model.is_empty()));
        assert!(settings
            .instructions
            .contains(&(mine.engine_name(), "Only ever answer: tested.".to_owned())));
        let written: serde_json::Value =
            serde_json::from_str(&crate::engine::engine_settings_of(&settings).expect("written"))
                .expect("JSON");
        let agents = written["agents"].as_object().expect("agents");
        assert_eq!(agents.len(), 9);
        for (name, agent) in agents {
            assert!(name.starts_with("agent-"), "{name}");
            assert_eq!(
                agent["permissions"],
                serde_json::json!([{"action":"*","resource":"*","effect":"ask"}]),
                "{name}"
            );
            assert!(agent["system"]
                .as_str()
                .is_some_and(|text| !text.is_empty()));
        }
        assert_eq!(
            written["agents"][mine.engine_name()]["system"],
            "Only ever answer: tested."
        );

        // A model chosen for one agent is that agent's alone.
        store
            .choose_keyed(&mine.engine_name(), "key-openai", "some-model")
            .expect("kept");
        let chosen = settings_now(&Ok(plain.clone()), &store, &keyed).expect("settings");
        for agent in &chosen.agents {
            let expected = if agent.name == mine.engine_name() {
                "key-openai/some-model"
            } else {
                ""
            };
            assert_eq!(agent.model, expected, "{}", agent.name);
        }

        // In the UI tests' build the agents of each project get the
        // test's models in turn, and a choice still wins.
        plain.test_models = vec!["standin/alpha".to_owned(), "standin/beta".to_owned()];
        let tested = settings_now(&Ok(plain), &store, &keyed).expect("settings");
        let models: Vec<&str> = tested
            .agents
            .iter()
            .map(|agent| agent.model.as_str())
            .collect();
        assert_eq!(
            models,
            [
                // Project one: its four starters.
                "standin/alpha",
                "standin/beta",
                "standin/alpha",
                "standin/beta",
                // Project two: its four, counted from the start again.
                "standin/alpha",
                "standin/beta",
                "standin/alpha",
                "standin/beta",
                // Project one's fifth agent, with the model chosen for it.
                "key-openai/some-model",
            ]
        );
    }

    #[test]
    fn only_openais_sign_in_page_is_ever_opened_in_the_browser() {
        // None of these reaches the system: each is refused first.
        for address in [
            "",
            "https://example.com/",
            "http://auth.openai.com/authorize",
            "file:///Applications/Calculator.app",
            "https://auth.openai.com/a b",
            "-a Calculator",
            "https://auth.openai.com.example.com/",
        ] {
            assert_eq!(
                super::open_in_browser(address),
                Err("The app opens only OpenAI's sign-in page.".to_owned()),
                "{address}"
            );
        }
    }

    #[test]
    fn the_progress_of_a_sign_in_is_one_of_four_words() {
        use super::{progress_of, sign_in::State};
        assert_eq!(progress_of(None).state, "none");
        assert_eq!(progress_of(Some(State::Pending)).state, "pending");
        assert_eq!(progress_of(Some(State::Complete)).state, "complete");
        let ended = progress_of(Some(State::Ended("It ran out of time.".to_owned())));
        assert_eq!(ended.state, "ended");
        assert_eq!(ended.reason.as_deref(), Some("It ran out of time."));
        // Nothing else is in what the interface is given.
        let shown = serde_json::to_value(&ended).expect("JSON");
        assert_eq!(shown.as_object().expect("an object").len(), 2);
    }

    #[test]
    fn a_change_that_needs_a_restart_is_refused_before_it_is_saved_while_the_engine_starts() {
        use super::{
            restart_problem, BaseSettings, EngineState, Restarting, SharedAgents, SharedRelay,
        };
        assert_eq!(
            restart_problem(&EngineState::Starting).as_deref(),
            Some("The engine is still starting. Try again in a moment.")
        );
        assert_eq!(
            restart_problem(&EngineState::Stopped).as_deref(),
            Some("The app is closing.")
        );
        // An engine that failed can be started again with other settings.
        assert_eq!(
            restart_problem(&EngineState::Failed("it broke".to_owned())),
            None
        );

        // What the commands ask before they save anything.
        let restarting = Restarting {
            engine: SharedEngine::default(),
            agents: SharedAgents::default(),
            relay: SharedRelay::default(),
            base: BaseSettings(Err("no engine in this test".to_owned())),
        };
        assert_eq!(
            restarting.ready(),
            Err("The engine is still starting. Try again in a moment.".to_owned())
        );
        *restarting.engine.lock().expect("the state") = EngineState::Failed("it broke".to_owned());
        assert_eq!(restarting.ready(), Ok(()));
    }

    #[test]
    fn stopping_is_final() {
        let shared = SharedEngine::default();
        stop_engine(&shared);
        assert_eq!(
            status_of(&shared.lock().expect("the state")).state,
            "stopped"
        );
    }

    /// The app sets the title of the window with this label when it starts.
    /// If the config stops declaring that window, the title is never set.
    #[test]
    fn the_config_declares_the_main_window() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("the config is JSON");

        let labels: Vec<&str> = config["app"]["windows"]
            .as_array()
            .expect("the config lists windows")
            .iter()
            .filter_map(|window| window["label"].as_str())
            .collect();

        assert_eq!(labels, [MAIN_WINDOW_LABEL]);
    }

    /// The window title is the product name from the one definition.
    #[test]
    fn the_window_title_is_the_product_name() {
        let raw = include_str!("../tauri.conf.json");
        let json: serde_json::Value = serde_json::from_str(raw).expect("the config is JSON");
        let config: tauri::Config = serde_json::from_str(raw).expect("the config is valid");

        let name = json["productName"]
            .as_str()
            .expect("the config has a product name");

        assert!(!name.trim().is_empty());
        assert_eq!(window_title(&config), Some(name));
    }

    /// The config must not carry its own window title, which would be a second
    /// copy of the name.
    #[test]
    fn the_config_does_not_repeat_the_name_as_a_window_title() {
        let config: tauri::Config =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("the config is valid");

        for window in &config.app.windows {
            assert_eq!(window.title, "", "window {}", window.label);
        }
    }
}
