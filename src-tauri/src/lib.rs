// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

use std::sync::{Arc, Mutex};

use tauri::Manager;

pub mod claude_code;
pub mod engine;
pub mod local;
pub mod models;
pub mod notes;
pub mod outbound;
pub mod projects;
pub mod relay;
pub mod secrets;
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
#[tauri::command]
fn project_add(
    name: String,
    store: tauri::State<'_, SharedStore>,
    chosen: tauri::State<'_, SharedChoice>,
    data: tauri::State<'_, DataFolder>,
) -> Result<Project, String> {
    with_store(&store, |store| {
        projects::add_chosen(store, &chosen, &name, &data.0)
    })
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
        match *state {
            EngineState::Starting => {
                return Err("The engine is still starting. Try again in a moment.".to_owned())
            }
            EngineState::Stopped => return Err("The app is closing.".to_owned()),
            EngineState::Running(_) | EngineState::Failed(_) => {}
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
    let agents = engine::app_agents();
    with_store(&store, |store| {
        Ok(models::Choices {
            choices: models::choices_for(store, &agents),
            agents: agents.iter().map(|agent| agent.name.clone()).collect(),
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
    engine: tauri::State<'_, SharedEngine>,
    agents: tauri::State<'_, SharedAgents>,
    relay: tauri::State<'_, SharedRelay>,
    base: tauri::State<'_, BaseSettings>,
) -> Result<(), String> {
    let (store, engine, agents, relay) = (
        Arc::clone(&store),
        Arc::clone(&engine),
        Arc::clone(&agents),
        Arc::clone(&relay),
    );
    let base = base.0.clone();
    while_asking_servers(move || {
        let known = engine::app_agents();
        let choices = with_store(&store, |store| {
            match &chosen {
                Some((address, model)) => {
                    models::pick(store, &known, &agent, address, model, SERVER_LIMIT)?;
                }
                None => store.forget_model(&agent)?,
            }
            Ok(models::choices_for(store, &known))
        })?;
        restart_engine(
            &engine,
            &agents,
            &relay,
            settings_with_choices(&base, &choices),
        )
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

    // The UI tests control the app through this driver. It listens on a
    // local port, so it is built in only when asked for (see `ui-test` in
    // Cargo.toml), and it starts only when the test runner names a port.
    #[cfg(feature = "ui-test")]
    let builder = builder.plugin(tauri_plugin_wdio_webdriver::init());

    builder
        .manage(Arc::clone(&shared_engine))
        .manage(Arc::clone(&shared_relay))
        .manage(shared_agents)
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
            // The models the user chose for the agents, read before the
            // engine's settings are written.
            let choices = store
                .as_ref()
                .map(|store| models::choices_for(store, &engine::app_agents()))
                .unwrap_or_default();
            app.manage(SharedStore::new(Mutex::new(store)));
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
            // the engine is told of the server it comes from.
            let base = settings;
            let settings = settings_with_choices(&base, &choices);
            app.manage(BaseSettings(base));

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
