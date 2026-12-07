#[cfg(not(debug_assertions))]
compile_error!(
    "the automation channel exists only in debug builds; build a release without the `automation` feature"
);

#[cfg(target_os = "macos")]
mod macos;

use std::collections::HashMap;
use std::io::Write;
use std::net::Ipv4Addr;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError, mpsc};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::webview::PageLoadEvent;
use tauri::{App, Builder, Manager, State, WebviewWindow, WebviewWindowBuilder, Wry};
use tiny_http::{Header, Method, Request, Response, Server};
use wb_model::{Error, Op, Outcome};

const PORT_VARIABLE: &str = "WB_AUTOMATION_PORT";
const BACKGROUND_VARIABLE: &str = "WB_AUTOMATION_BACKGROUND";
const RUNNER_VARIABLE: &str = "WB_AUTOMATION_RUNNER";
const TOKEN_VARIABLE: &str = "WB_AUTOMATION_TOKEN";
const TOKEN_MIN_LENGTH: usize = 32;
const TOKEN_SCHEME: &str = "Bearer ";
const LISTENING_ANNOUNCEMENT: &str = "AUTOMATION_LISTENING";
const TEST_RUN_TITLE: &str = "Whiteboard test run, do not use";
const SETTLE_COMMAND: &str = "settle_evaluation";
const EVALUATION_TIMEOUT: Duration = Duration::from_secs(10);
const ROUTES: &str = "POST /evaluate, POST /type, POST /key, POST /click, POST /pointer, POST /wheel, POST /resize, GET /snapshot, GET /capture, GET /window, GET /applied, POST /close, POST /terminate, POST /quit";
#[cfg(unix)]
const RUNNER_POLL: Duration = Duration::from_millis(200);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
enum Ending {
    Applied,
    Conflict,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationCount {
    kind: &'static str,
    note: Option<String>,
    outcome: Ending,
    count: u32,
}

static OPERATIONS: Mutex<Vec<OperationCount>> = Mutex::new(Vec::new());

const WRITING_CALLS: [&str; 11] = [
    "saveBoard",
    "updateConfig",
    "createBoard",
    "deleteBoard",
    "duplicateBoard",
    "renameBoard",
    "sealNote",
    "moveHead",
    "mergeVersions",
    "saveImage",
    "copyNotes",
];

pub struct Operation {
    kind: &'static str,
    note: Option<String>,
}

impl Operation {
    pub fn of(op: &Op) -> Operation {
        match op {
            Op::AddSection { .. } => Operation {
                kind: "addSection",
                note: None,
            },
            Op::AddNote { .. } => Operation {
                kind: "addNote",
                note: None,
            },
            Op::EditNote { note, .. } => Operation {
                kind: "editNote",
                note: Some(note.to_string()),
            },
            Op::SetKeys { note, .. } => Operation {
                kind: "setKeys",
                note: Some(note.to_string()),
            },
            Op::MoveNote { note, .. } => Operation {
                kind: "moveNote",
                note: Some(note.to_string()),
            },
            Op::RemoveNote { note } => Operation {
                kind: "removeNote",
                note: Some(note.to_string()),
            },
            Op::RestoreNote { note } => Operation {
                kind: "restoreNote",
                note: Some(note.to_string()),
            },
            Op::SetHead { note, .. } => Operation {
                kind: "setHead",
                note: Some(note.to_string()),
            },
            Op::PlaceCards { .. } => Operation {
                kind: "placeCards",
                note: None,
            },
            Op::SaveView { .. } => Operation {
                kind: "saveView",
                note: None,
            },
            Op::ChangeSection { .. } => Operation {
                kind: "changeSection",
                note: None,
            },
            Op::SetBoard { .. } => Operation {
                kind: "setBoard",
                note: None,
            },
        }
    }

    pub fn of_call(call: &str) -> Option<Operation> {
        WRITING_CALLS
            .into_iter()
            .find(|writing| *writing == call)
            .map(|kind| Operation { kind, note: None })
    }

    pub fn record_call<T, E>(self, answer: &Result<T, E>) {
        self.count(if answer.is_ok() {
            Ending::Applied
        } else {
            Ending::Failed
        });
    }

    pub fn record(self, outcome: &Result<Outcome, Error>) {
        let outcome = match outcome {
            Ok(
                Outcome::Applied { .. }
                | Outcome::SectionAdded { .. }
                | Outcome::Placed { .. }
                | Outcome::SectionsChanged { .. }
                | Outcome::BoardChanged { .. },
            ) => Ending::Applied,
            Ok(
                Outcome::Conflict { .. }
                | Outcome::PlaceConflict { .. }
                | Outcome::SectionConflict { .. }
                | Outcome::BoardConflict { .. },
            ) => Ending::Conflict,
            Err(_) => Ending::Failed,
        };
        self.count(outcome);
    }

    fn count(self, outcome: Ending) {
        let mut counts = OPERATIONS.lock().unwrap_or_else(PoisonError::into_inner);
        let same = |counted: &&mut OperationCount| {
            counted.kind == self.kind && counted.note == self.note && counted.outcome == outcome
        };
        match counts.iter_mut().find(same) {
            Some(counted) => counted.count += 1,
            None => counts.push(OperationCount {
                kind: self.kind,
                note: self.note,
                outcome,
                count: 1,
            }),
        }
    }
}

fn operation_counts() -> Reply {
    let counts = OPERATIONS.lock().unwrap_or_else(PoisonError::into_inner);
    match serde_json::to_string(&*counts) {
        Ok(json) => Reply::Json(json),
        Err(error) => Reply::Failed(error.to_string()),
    }
}

#[derive(Clone)]
pub struct Automation {
    channel: Option<Arc<Channel>>,
}

struct Channel {
    background: bool,
    token: Token,
    server: Mutex<Option<Server>>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct Token(String);

impl Token {
    fn parse(token: Option<&str>) -> Result<Token, String> {
        match token {
            Some(token) if token.len() >= TOKEN_MIN_LENGTH && token.is_ascii() => {
                Ok(Token(token.to_owned()))
            }
            _ => Err(format!(
                "{PORT_VARIABLE} needs {TOKEN_VARIABLE}, a random secret of at least {TOKEN_MIN_LENGTH} ASCII characters that every request carries as `authorization: {TOKEN_SCHEME}<token>`"
            )),
        }
    }

    fn admits(&self, request: &Request) -> bool {
        let given = request
            .headers()
            .iter()
            .find(|header| header.field.equiv("authorization"))
            .and_then(|header| header.value.as_str().strip_prefix(TOKEN_SCHEME));
        given.is_some_and(|given| same_secret(given.as_bytes(), self.0.as_bytes()))
    }
}

fn same_secret(given: &[u8], expected: &[u8]) -> bool {
    given.len() == expected.len()
        && given
            .iter()
            .zip(expected)
            .fold(0, |difference, (a, b)| difference | (a ^ b))
            == 0
}

#[derive(Debug, PartialEq, Eq)]
struct Settings {
    port: u16,
    background: bool,
    token: Token,
}

fn runner_pid(runner: Option<&str>) -> Result<Option<i32>, String> {
    let Some(runner) = runner else {
        return Ok(None);
    };
    match runner.parse::<i32>() {
        Ok(pid) if pid > 1 => Ok(Some(pid)),
        _ => Err(format!(
            "{RUNNER_VARIABLE} must be the process id of the program that runs the app, not `{runner}`"
        )),
    }
}

fn settings(
    port: Option<&str>,
    background: Option<&str>,
    token: Option<&str>,
) -> Result<Option<Settings>, String> {
    let background = match background {
        None | Some("0") => false,
        Some("1") => true,
        Some(other) => {
            return Err(format!(
                "{BACKGROUND_VARIABLE} must be 1 or 0, not `{other}`"
            ));
        }
    };
    let Some(port) = port else {
        if background {
            return Err(format!(
                "{BACKGROUND_VARIABLE}=1 needs {PORT_VARIABLE} too, and the app does not start in the foreground instead"
            ));
        }
        return Ok(None);
    };
    let port = port.parse().map_err(|_| {
        format!("{PORT_VARIABLE} must be a port number from 0 to 65535, not `{port}`")
    })?;
    let token = Token::parse(token)?;
    Ok(Some(Settings {
        port,
        background,
        token,
    }))
}

fn variable(name: &str) -> Result<Option<String>, String> {
    match std::env::var(name) {
        Ok(value) => Ok(Some(value)),
        Err(std::env::VarError::NotPresent) => Ok(None),
        Err(std::env::VarError::NotUnicode(_)) => Err(format!("{name} is not valid Unicode")),
    }
}

impl Automation {
    pub fn from_env() -> Result<Automation, String> {
        let port = variable(PORT_VARIABLE)?;
        let background = variable(BACKGROUND_VARIABLE)?;
        let token = variable(TOKEN_VARIABLE)?;
        let runner = runner_pid(variable(RUNNER_VARIABLE)?.as_deref())?;
        let Some(Settings {
            port,
            background,
            token,
        }) = settings(port.as_deref(), background.as_deref(), token.as_deref())?
        else {
            return Ok(Automation { channel: None });
        };
        if background && !cfg!(target_os = "macos") {
            return Err(format!(
                "{BACKGROUND_VARIABLE}=1 works only on macOS; leave it unset on this system"
            ));
        }
        let server = Server::http((Ipv4Addr::LOCALHOST, port))
            .map_err(|error| format!("the automation channel cannot listen: {error}"))?;
        #[cfg(unix)]
        exit_with_runner(runner);
        #[cfg(not(unix))]
        let _ = runner;
        Ok(Automation {
            channel: Some(Arc::new(Channel {
                background,
                token,
                server: Mutex::new(Some(server)),
            })),
        })
    }

    fn background(&self) -> bool {
        self.channel
            .as_ref()
            .is_some_and(|channel| channel.background)
    }

    pub fn prepare_builder(&self, builder: Builder<Wry>) -> Builder<Wry> {
        let builder = builder.manage(Evaluations::default());
        if self.background() {
            never_activate(builder)
        } else {
            builder
        }
    }

    pub fn open_window(&self, window: WebviewWindowBuilder<'_, Wry, App>) -> tauri::Result<()> {
        let Some(channel) = self.channel.clone() else {
            return window.build().map(drop);
        };
        let background = channel.background;
        let window =
            window
                .incognito(true)
                .focused(!background)
                .on_page_load(move |window, payload| {
                    if payload.event() == PageLoadEvent::Finished {
                        channel.start(window);
                    }
                });
        if !background {
            return window.build().map(drop);
        }
        mark_as_test_run(window)
            .build()?
            .set_ignore_cursor_events(true)
    }

    pub fn prepare_app(&self, mut app: App) -> App {
        if self.background() {
            stay_out_of_the_dock(&mut app);
        }
        app
    }
}

fn mark_as_test_run(
    window: WebviewWindowBuilder<'_, Wry, App>,
) -> WebviewWindowBuilder<'_, Wry, App> {
    let window = window.title(TEST_RUN_TITLE).always_on_bottom(true);
    #[cfg(target_os = "macos")]
    let window = window.hidden_title(false);
    window
}

#[cfg(target_os = "macos")]
fn never_activate(builder: Builder<Wry>) -> Builder<Wry> {
    builder.activate_ignoring_other_apps(false)
}

#[cfg(not(target_os = "macos"))]
fn never_activate(builder: Builder<Wry>) -> Builder<Wry> {
    builder
}

#[cfg(target_os = "macos")]
fn stay_out_of_the_dock(app: &mut App) {
    app.set_activation_policy(tauri::ActivationPolicy::Accessory);
}

#[cfg(not(target_os = "macos"))]
fn stay_out_of_the_dock(_app: &mut App) {}

#[cfg(unix)]
fn exit_with_runner(runner: Option<i32>) {
    let watched = runner
        .unwrap_or_else(|| i32::try_from(std::os::unix::process::parent_id()).unwrap_or_default());
    std::thread::spawn(move || {
        while is_running(watched) {
            std::thread::sleep(RUNNER_POLL);
        }
        let _ = writeln!(
            std::io::stderr(),
            "Whiteboard exits because the program that started its automation channel has ended"
        );
        std::process::exit(1);
    });
}

#[cfg(unix)]
fn is_running(pid: i32) -> bool {
    let Some(pid) = rustix::process::Pid::from_raw(pid) else {
        return false;
    };
    match rustix::process::test_kill_process(pid) {
        Ok(()) => true,
        Err(error) => error != rustix::io::Errno::SRCH,
    }
}

impl Channel {
    fn start(&self, window: WebviewWindow) {
        let Some(server) = self
            .server
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take()
        else {
            return;
        };
        let background = self.background;
        let token = self.token.clone();
        #[cfg(target_os = "macos")]
        if let Err(reason) = macos::report_only_pressed_buttons_of_the_channel() {
            eprintln!("Whiteboard could not start its automation channel: {reason}.");
            std::process::exit(1);
        }
        #[cfg(target_os = "macos")]
        if background {
            let listening_window = window.clone();
            let keep_rendering = move |webview| match macos::keep_rendering_when_hidden(&webview) {
                Ok(()) => listen(server, listening_window, background, token),
                Err(reason) => refuse_background(&reason),
            };
            if let Err(error) = window.with_webview(keep_rendering) {
                refuse_background(&format!("the web view cannot be reached: {error}"));
            }
            return;
        }
        listen(server, window, background, token);
    }
}

#[cfg(target_os = "macos")]
fn refuse_background(reason: &str) -> ! {
    eprintln!(
        "Whiteboard could not start: background mode cannot keep the hidden window rendering, because {reason}."
    );
    std::process::exit(1);
}

fn listen(server: Server, window: WebviewWindow, background: bool, token: Token) {
    let address = server
        .server_addr()
        .to_ip()
        .map_or_else(String::new, |address| address.to_string());
    announce(&mut std::io::stdout().lock(), &address);
    std::thread::spawn(move || serve(&server, &window, background, &token));
}

fn announce(out: &mut impl Write, address: &str) {
    let _ = writeln!(out, "{LISTENING_ANNOUNCEMENT} {address}").and_then(|()| out.flush());
}

#[derive(Default)]
pub struct Evaluations {
    next: AtomicU64,
    waiting: Mutex<HashMap<u64, mpsc::Sender<Settled>>>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Settled {
    Returned(String),
    Threw(String),
}

#[tauri::command]
#[expect(clippy::needless_pass_by_value)]
pub fn settle_evaluation(evaluations: State<'_, Evaluations>, id: u64, settled: Settled) {
    let waiting = evaluations
        .waiting
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .remove(&id);
    if let Some(waiting) = waiting {
        let _ = waiting.send(settled);
    }
}

enum Reply {
    Json(String),
    #[cfg(target_os = "macos")]
    Png(Vec<u8>),
    Threw(String),
    Failed(String),
    Forbidden,
    Unauthorized,
    NotFound,
}

impl Reply {
    fn into_response(self) -> Response<std::io::Cursor<Vec<u8>>> {
        let (status, content_type, body) = match self {
            Reply::Json(json) => (200, "application/json", json.into_bytes()),
            #[cfg(target_os = "macos")]
            Reply::Png(png) => (200, "image/png", png),
            Reply::Threw(error) => (422, "text/plain", error.into_bytes()),
            Reply::Failed(error) => (500, "text/plain", error.into_bytes()),
            Reply::Forbidden => (
                403,
                "text/plain",
                b"the automation channel answers only local programs that are not web pages"
                    .to_vec(),
            ),
            Reply::Unauthorized => (
                401,
                "text/plain",
                format!("the automation channel answers only requests that carry the token it was started with, as `authorization: {TOKEN_SCHEME}<token>`").into_bytes(),
            ),
            Reply::NotFound => (
                404,
                "text/plain",
                format!("unknown route; the routes are {ROUTES}").into_bytes(),
            ),
        };
        let response = Response::from_data(body).with_status_code(status);
        match Header::from_bytes("content-type", content_type) {
            Ok(header) => response.with_header(header),
            Err(()) => response,
        }
    }
}

enum Route {
    Evaluate,
    Type,
    Key,
    Click,
    Pointer,
    Wheel,
    Resize,
    Snapshot,
    Capture,
    Window,
    Applied,
    Close,
    Terminate,
    Quit,
}

impl Route {
    fn of(method: &Method, url: &str) -> Option<Route> {
        match (method, url) {
            (Method::Post, "/evaluate") => Some(Route::Evaluate),
            (Method::Post, "/type") => Some(Route::Type),
            (Method::Post, "/key") => Some(Route::Key),
            (Method::Post, "/click") => Some(Route::Click),
            (Method::Post, "/pointer") => Some(Route::Pointer),
            (Method::Post, "/wheel") => Some(Route::Wheel),
            (Method::Post, "/resize") => Some(Route::Resize),
            (Method::Get, "/snapshot") => Some(Route::Snapshot),
            (Method::Get, "/capture") => Some(Route::Capture),
            (Method::Get, "/window") => Some(Route::Window),
            (Method::Get, "/applied") => Some(Route::Applied),
            (Method::Post, "/close") => Some(Route::Close),
            (Method::Post, "/terminate") => Some(Route::Terminate),
            (Method::Post, "/quit") => Some(Route::Quit),
            _ => None,
        }
    }
}

fn serve(server: &Server, window: &WebviewWindow, background: bool, token: &Token) {
    for mut request in server.incoming_requests() {
        let route = Route::of(request.method(), request.url());
        let reply = if !is_local_program(&request) {
            Reply::Forbidden
        } else if !token.admits(&request) {
            Reply::Unauthorized
        } else {
            match route {
                Some(Route::Evaluate) => match read_body(&mut request) {
                    Ok(script) => evaluate(window, &script),
                    Err(reply) => reply,
                },
                Some(Route::Type) => match read_body(&mut request) {
                    Ok(text) => type_text(window, text),
                    Err(reply) => reply,
                },
                Some(Route::Key) => match read_body(&mut request) {
                    Ok(name) => press(window, &name),
                    Err(reply) => reply,
                },
                Some(Route::Click) => match read_body(&mut request) {
                    Ok(body) => click(window, &body),
                    Err(reply) => reply,
                },
                Some(Route::Pointer) => match read_body(&mut request) {
                    Ok(body) => pointer(window, &body),
                    Err(reply) => reply,
                },
                Some(Route::Wheel) => match read_body(&mut request) {
                    Ok(body) => wheel(window, &body),
                    Err(reply) => reply,
                },
                Some(Route::Resize) => match read_body(&mut request) {
                    Ok(body) => resize(window, &body),
                    Err(reply) => reply,
                },
                Some(Route::Snapshot) => snapshot(window),
                Some(Route::Capture) => capture(window),
                Some(Route::Window) => window_facts(window, background),
                Some(Route::Applied) => operation_counts(),
                Some(Route::Close) => match window.close() {
                    Ok(()) => Reply::Json("null".to_owned()),
                    Err(error) => Reply::Failed(error.to_string()),
                },
                Some(Route::Terminate) => terminate(window),
                Some(Route::Quit) => {
                    window.app_handle().exit(0);
                    Reply::Json("null".to_owned())
                }
                None => Reply::NotFound,
            }
        };
        let _ = request.respond(reply.into_response());
    }
}

#[derive(Debug, PartialEq, Deserialize)]
struct ResizeRequest {
    width: f64,
    height: f64,
}

fn resize(window: &WebviewWindow, body: &str) -> Reply {
    let request: ResizeRequest = match serde_json::from_str(body) {
        Ok(request) => request,
        Err(error) => {
            return Reply::Failed(format!(
                "a size is {{\"width\": <points>, \"height\": <points>}}: {error}"
            ));
        }
    };
    match window.set_size(tauri::LogicalSize::new(request.width, request.height)) {
        Ok(()) => Reply::Json("null".to_owned()),
        Err(error) => Reply::Failed(error.to_string()),
    }
}

fn is_local_program(request: &Request) -> bool {
    let from_loopback = request
        .remote_addr()
        .is_some_and(|address| address.ip().is_loopback());
    let from_web_page = request
        .headers()
        .iter()
        .any(|header| header.field.equiv("origin"));
    from_loopback && !from_web_page
}

fn read_body(request: &mut Request) -> Result<String, Reply> {
    let mut body = String::new();
    request
        .as_reader()
        .read_to_string(&mut body)
        .map_err(|error| Reply::Failed(format!("cannot read the request body: {error}")))?;
    Ok(body)
}

fn evaluation_script(id: u64, body: &str) -> String {
    [
        "(async () => {\n",
        "const settle = (settled) => window.__TAURI_INTERNALS__.invoke(\"",
        SETTLE_COMMAND,
        "\", { id: ",
        &id.to_string(),
        ", settled });\n",
        "try {\n",
        "const value = await (async () => {\n",
        body,
        "\n})();\n",
        "await settle({ returned: JSON.stringify(value === undefined ? null : value) });\n",
        "} catch (error) {\n",
        "await settle({ threw: error instanceof Error ? `${error}\\n${error.stack}` : String(error) });\n",
        "}\n",
        "})();\n",
    ]
    .concat()
}

fn evaluate(window: &WebviewWindow, body: &str) -> Reply {
    let evaluations = window.state::<Evaluations>();
    let id = evaluations.next.fetch_add(1, Ordering::Relaxed);
    let (settle, settled) = mpsc::channel();
    evaluations
        .waiting
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .insert(id, settle);
    if let Err(error) = window.eval(evaluation_script(id, body)) {
        return Reply::Failed(format!("the web view did not take the script: {error}"));
    }
    match settled.recv_timeout(EVALUATION_TIMEOUT) {
        Ok(Settled::Returned(json)) => Reply::Json(json),
        Ok(Settled::Threw(error)) => Reply::Threw(error),
        Err(_) => {
            evaluations
                .waiting
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .remove(&id);
            Reply::Failed(format!(
                "the script did not settle within {} seconds",
                EVALUATION_TIMEOUT.as_secs()
            ))
        }
    }
}

#[cfg(target_os = "macos")]
fn on_main_thread<T: Send + 'static>(
    window: &WebviewWindow,
    work: impl FnOnce(&tauri::webview::PlatformWebview, mpsc::Sender<T>) + Send + 'static,
) -> Result<T, String> {
    const NATIVE_TIMEOUT: Duration = Duration::from_secs(10);
    let (reply, replied) = mpsc::channel();
    window
        .with_webview(move |webview| work(&webview, reply))
        .map_err(|error| format!("cannot reach the web view: {error}"))?;
    replied
        .recv_timeout(NATIVE_TIMEOUT)
        .map_err(|_| "the web view did not answer".to_owned())
}

#[cfg(target_os = "macos")]
fn snapshot(window: &WebviewWindow) -> Reply {
    match on_main_thread(window, macos::snapshot).and_then(|png| png) {
        Ok(png) => Reply::Png(png),
        Err(error) => Reply::Failed(error),
    }
}

#[cfg(not(target_os = "macos"))]
fn snapshot(_window: &WebviewWindow) -> Reply {
    Reply::Failed("snapshots of the web view exist only on macOS".to_owned())
}

#[cfg(target_os = "macos")]
fn capture(window: &WebviewWindow) -> Reply {
    match on_main_thread(window, macos::capture).and_then(|png| png) {
        Ok(png) => Reply::Png(png),
        Err(error) => Reply::Failed(error),
    }
}

#[cfg(not(target_os = "macos"))]
fn capture(_window: &WebviewWindow) -> Reply {
    Reply::Failed("captures of the window exist only on macOS".to_owned())
}

#[cfg(target_os = "macos")]
#[derive(Deserialize)]
struct ClickRequest {
    x: f64,
    y: f64,
    count: Option<isize>,
}

#[cfg(target_os = "macos")]
const KEYS: [(&str, macos::Key); 23] = [
    ("Escape", key(53, "\u{1b}", "\u{1b}")),
    ("Enter", key(36, "\r", "\r")),
    ("Tab", key(48, "\t", "\t")),
    ("Backspace", key(51, "\u{7f}", "\u{7f}")),
    ("Space", key(49, " ", " ")),
    ("ArrowUp", key(126, "\u{f700}", "\u{f700}")),
    ("ArrowDown", key(125, "\u{f701}", "\u{f701}")),
    ("ArrowLeft", key(123, "\u{f702}", "\u{f702}")),
    ("ArrowRight", key(124, "\u{f703}", "\u{f703}")),
    ("Equal", key(24, "=", "+")),
    ("Minus", key(27, "-", "_")),
    ("Digit0", key(29, "0", ")")),
    ("Digit1", key(18, "1", "!")),
    ("Digit2", key(19, "2", "@")),
    ("KeyA", key(0, "a", "A")),
    ("Slash", key(44, "/", "?")),
    ("BracketRight", key(30, "]", "}")),
    ("KeyQ", key(12, "q", "Q")),
    ("KeyZ", key(6, "z", "Z")),
    ("KeyK", key(40, "k", "K")),
    ("KeyG", key(5, "g", "G")),
    ("KeyN", key(45, "n", "N")),
    ("Backslash", key(42, "\\", "|")),
];

#[cfg(target_os = "macos")]
const fn key(code: u16, plain: &'static str, shifted: &'static str) -> macos::Key {
    macos::Key {
        code,
        plain,
        shifted,
    }
}

#[cfg(target_os = "macos")]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
enum Modifier {
    Meta,
    Control,
    Alt,
    Shift,
}

#[cfg(target_os = "macos")]
impl Modifier {
    const fn flag(self) -> usize {
        match self {
            Modifier::Shift => 1 << 17,
            Modifier::Control => 1 << 18,
            Modifier::Alt => 1 << 19,
            Modifier::Meta => 1 << 20,
        }
    }
}

#[cfg(target_os = "macos")]
fn flags(modifiers: &[Modifier]) -> usize {
    modifiers
        .iter()
        .fold(0, |flags, modifier| flags | modifier.flag())
}

#[cfg(target_os = "macos")]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
enum KeyPhase {
    #[default]
    Press,
    Down,
    Up,
}

#[cfg(target_os = "macos")]
#[derive(Debug, PartialEq, Eq, Deserialize)]
struct KeyRequest {
    key: String,
    #[serde(default)]
    modifiers: Vec<Modifier>,
    #[serde(default)]
    phase: KeyPhase,
    characters: Option<String>,
    unmodified: Option<String>,
}

#[cfg(target_os = "macos")]
fn key_request(body: &str) -> Result<KeyRequest, String> {
    let body = body.trim();
    if body.starts_with('{') {
        serde_json::from_str(body).map_err(|error| {
            format!(
                "a key is a name or {{\"key\": <name>, \"modifiers\": [\"Meta\" | \"Control\" | \"Alt\" | \"Shift\"], \"phase\": \"press\" | \"down\" | \"up\", \"characters\": <what the layout types>, \"unmodified\": <what it types without modifiers>}}: {error}"
            )
        })
    } else {
        Ok(KeyRequest {
            key: body.to_owned(),
            modifiers: Vec::new(),
            phase: KeyPhase::Press,
            characters: None,
            unmodified: None,
        })
    }
}

#[cfg(target_os = "macos")]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
enum PointerPhase {
    Down,
    Drag,
    Up,
    Move,
}

#[cfg(target_os = "macos")]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
enum PointerButton {
    #[default]
    Left,
    Right,
}

#[cfg(target_os = "macos")]
#[derive(Debug, PartialEq, Deserialize)]
struct PointerRequest {
    x: f64,
    y: f64,
    phase: PointerPhase,
    #[serde(default)]
    button: PointerButton,
    #[serde(default)]
    modifiers: Vec<Modifier>,
}

#[cfg(target_os = "macos")]
#[derive(Debug, PartialEq, Deserialize)]
struct WheelRequest {
    x: f64,
    y: f64,
    #[serde(default)]
    dx: i32,
    #[serde(default)]
    dy: i32,
    #[serde(default)]
    modifiers: Vec<Modifier>,
}

#[cfg(target_os = "macos")]
fn done(outcome: Result<Result<(), String>, String>) -> Reply {
    match outcome.and_then(|done| done) {
        Ok(()) => Reply::Json("null".to_owned()),
        Err(error) => Reply::Failed(error),
    }
}

#[cfg(target_os = "macos")]
fn type_text(window: &WebviewWindow, text: String) -> Reply {
    done(on_main_thread(window, move |webview, reply| {
        let _ = reply.send(macos::type_text(webview, &text));
    }))
}

#[cfg(target_os = "macos")]
fn press(window: &WebviewWindow, body: &str) -> Reply {
    let request = match key_request(body) {
        Ok(request) => request,
        Err(error) => return Reply::Failed(error),
    };
    let Some(index) = KEYS.iter().position(|(known, _)| *known == request.key) else {
        let names: Vec<&str> = KEYS.iter().map(|(known, _)| *known).collect();
        return Reply::Failed(format!(
            "`{}` is not a key the channel presses; the keys are {}",
            request.key,
            names.join(", ")
        ));
    };
    let modifiers = flags(&request.modifiers);
    let phase = match request.phase {
        KeyPhase::Press => macos::KeyPhase::Press,
        KeyPhase::Down => macos::KeyPhase::Down,
        KeyPhase::Up => macos::KeyPhase::Up,
    };
    let key = &KEYS[index].1;
    let characters = request.characters.unwrap_or_else(|| {
        if request.modifiers.contains(&Modifier::Shift) {
            key.shifted.to_owned()
        } else {
            key.plain.to_owned()
        }
    });
    let unmodified = request.unmodified.unwrap_or_else(|| characters.clone());
    done(on_main_thread(window, move |webview, reply| {
        let typed = macos::Typed {
            characters: &characters,
            unmodified: &unmodified,
        };
        let _ = reply.send(macos::press(webview, key, &typed, modifiers, phase));
    }))
}

#[cfg(target_os = "macos")]
fn pointer(window: &WebviewWindow, body: &str) -> Reply {
    let request: PointerRequest = match serde_json::from_str(body) {
        Ok(request) => request,
        Err(error) => {
            return Reply::Failed(format!(
                "a pointer event is {{\"x\": <number>, \"y\": <number>, \"phase\": \"down\" | \"drag\" | \"up\" | \"move\", \"button\": \"left\" | \"right\", \"modifiers\": [..]}}: {error}"
            ));
        }
    };
    let at = macos::Pointer {
        x: request.x,
        y: request.y,
        button: match request.button {
            PointerButton::Left => macos::MouseButton::Left,
            PointerButton::Right => macos::MouseButton::Right,
        },
        phase: match request.phase {
            PointerPhase::Down => macos::PointerPhase::Down,
            PointerPhase::Drag => macos::PointerPhase::Drag,
            PointerPhase::Up => macos::PointerPhase::Up,
            PointerPhase::Move => macos::PointerPhase::Move,
        },
        modifiers: flags(&request.modifiers),
    };
    done(on_main_thread(window, move |webview, reply| {
        let _ = reply.send(macos::pointer(webview, &at));
    }))
}

#[cfg(target_os = "macos")]
fn wheel(window: &WebviewWindow, body: &str) -> Reply {
    let request: WheelRequest = match serde_json::from_str(body) {
        Ok(request) => request,
        Err(error) => {
            return Reply::Failed(format!(
                "a wheel event is {{\"x\": <number>, \"y\": <number>, \"dx\": <whole number>, \"dy\": <whole number>, \"modifiers\": [..]}}: {error}"
            ));
        }
    };
    let at = macos::Wheel {
        x: request.x,
        y: request.y,
        dx: request.dx,
        dy: request.dy,
        modifiers: flags(&request.modifiers),
    };
    done(on_main_thread(window, move |webview, reply| {
        let _ = reply.send(macos::wheel(webview, &at));
    }))
}

#[cfg(target_os = "macos")]
fn click(window: &WebviewWindow, body: &str) -> Reply {
    let request: ClickRequest = match serde_json::from_str(body) {
        Ok(request) => request,
        Err(error) => {
            return Reply::Failed(format!(
                "a click is {{\"x\": <number>, \"y\": <number>, \"count\": <number>}}: {error}"
            ));
        }
    };
    let at = macos::Click {
        x: request.x,
        y: request.y,
        count: request.count.unwrap_or(1).max(1),
    };
    done(on_main_thread(window, move |webview, reply| {
        let _ = reply.send(macos::click(webview, &at));
    }))
}

#[cfg(target_os = "macos")]
fn terminate(_window: &WebviewWindow) -> Reply {
    macos::terminate();
    done(Ok(Ok(())))
}

#[cfg(not(target_os = "macos"))]
fn terminate(_window: &WebviewWindow) -> Reply {
    Reply::Failed("asking the app to quit as the menu does exists only on macOS".to_owned())
}

#[cfg(not(target_os = "macos"))]
fn type_text(_window: &WebviewWindow, _text: String) -> Reply {
    Reply::Failed("typing through the channel exists only on macOS".to_owned())
}

#[cfg(not(target_os = "macos"))]
fn press(_window: &WebviewWindow, _body: &str) -> Reply {
    Reply::Failed("pressing keys through the channel exists only on macOS".to_owned())
}

#[cfg(not(target_os = "macos"))]
fn pointer(_window: &WebviewWindow, _body: &str) -> Reply {
    Reply::Failed("pointer events through the channel exist only on macOS".to_owned())
}

#[cfg(not(target_os = "macos"))]
fn wheel(_window: &WebviewWindow, _body: &str) -> Reply {
    Reply::Failed("wheel events through the channel exist only on macOS".to_owned())
}

#[cfg(not(target_os = "macos"))]
fn click(_window: &WebviewWindow, _body: &str) -> Reply {
    Reply::Failed("clicking through the channel exists only on macOS".to_owned())
}

struct Placement {
    window_number: isize,
    level: isize,
    ignores_cursor: bool,
    screen: Option<String>,
}

#[cfg(target_os = "macos")]
fn placement(window: &WebviewWindow) -> Result<Option<Placement>, String> {
    on_main_thread(window, |webview, reply| {
        let _ = reply.send(macos::placement(webview));
    })?
    .map(Some)
}

#[cfg(not(target_os = "macos"))]
fn placement(_window: &WebviewWindow) -> Result<Option<Placement>, String> {
    Ok(None)
}

fn window_facts(window: &WebviewWindow, background: bool) -> Reply {
    let facts = || -> Result<String, String> {
        let scale = window.scale_factor().map_err(|error| error.to_string())?;
        let size = window
            .inner_size()
            .map_err(|error| error.to_string())?
            .to_logical::<f64>(scale);
        let title = window.title().map_err(|error| error.to_string())?;
        let visible = window.is_visible().map_err(|error| error.to_string())?;
        let placement = placement(window)?;
        let facts = serde_json::json!({
            "title": title,
            "width": size.width,
            "height": size.height,
            "scale": scale,
            "visible": visible,
            "windowNumber": placement.as_ref().map(|placement| placement.window_number),
            "level": placement.as_ref().map(|placement| placement.level),
            "ignoresCursor": placement.as_ref().map(|placement| placement.ignores_cursor),
            "screen": placement.and_then(|placement| placement.screen),
            "background": background,
        });
        Ok(facts.to_string())
    };
    match facts() {
        Ok(json) => Reply::Json(json),
        Err(error) => Reply::Failed(error),
    }
}

#[cfg(all(test, target_os = "macos"))]
mod input_tests {
    use super::{KeyPhase, KeyRequest, Modifier, flags, key_request};

    #[test]
    fn a_key_is_a_name_or_a_request_with_modifiers_and_a_phase() {
        assert_eq!(
            key_request(" Escape\n"),
            Ok(KeyRequest {
                key: "Escape".to_owned(),
                modifiers: Vec::new(),
                phase: KeyPhase::Press,
                characters: None,
                unmodified: None,
            })
        );
        assert_eq!(
            key_request(r#"{"key": "Space", "phase": "down"}"#),
            Ok(KeyRequest {
                key: "Space".to_owned(),
                modifiers: Vec::new(),
                phase: KeyPhase::Down,
                characters: None,
                unmodified: None,
            })
        );
        assert_eq!(
            key_request(r#"{"key": "Digit0", "modifiers": ["Meta", "Shift"]}"#),
            Ok(KeyRequest {
                key: "Digit0".to_owned(),
                modifiers: vec![Modifier::Meta, Modifier::Shift],
                phase: KeyPhase::Press,
                characters: None,
                unmodified: None,
            })
        );
        assert_eq!(
            key_request(
                r#"{"key": "Minus", "modifiers": ["Shift"], "characters": "?", "unmodified": "?"}"#
            ),
            Ok(KeyRequest {
                key: "Minus".to_owned(),
                modifiers: vec![Modifier::Shift],
                phase: KeyPhase::Press,
                characters: Some("?".to_owned()),
                unmodified: Some("?".to_owned()),
            })
        );
        assert!(key_request(r#"{"key": "Space", "phase": "held"}"#).is_err());
    }

    #[test]
    fn modifiers_are_the_system_flags() {
        assert_eq!(flags(&[]), 0);
        assert_eq!(flags(&[Modifier::Meta]), 0x10_0000);
        assert_eq!(flags(&[Modifier::Control, Modifier::Shift]), 0x6_0000);
    }
}

#[cfg(test)]
mod tests {
    use super::{
        Operation, Reply, Settings, Token, announce, operation_counts, runner_pid, same_secret,
        settings,
    };
    use std::io::{self, Write};

    struct ClosedPipe;

    impl Write for ClosedPipe {
        fn write(&mut self, _: &[u8]) -> io::Result<usize> {
            Err(io::Error::from(io::ErrorKind::BrokenPipe))
        }

        fn flush(&mut self) -> io::Result<()> {
            Err(io::Error::from(io::ErrorKind::BrokenPipe))
        }
    }

    #[test]
    fn announcing_to_a_closed_pipe_does_not_abort() {
        announce(&mut ClosedPipe, "127.0.0.1:1");
        let mut written = Vec::new();
        announce(&mut written, "127.0.0.1:2");
        assert_eq!(written, b"AUTOMATION_LISTENING 127.0.0.1:2\n");
    }

    #[test]
    fn the_runner_is_a_process_id() {
        assert_eq!(runner_pid(None), Ok(None));
        assert_eq!(runner_pid(Some("4242")), Ok(Some(4242)));
        assert!(runner_pid(Some("1")).is_err());
        assert!(runner_pid(Some("node")).is_err());
    }

    const TOKEN: &str = "5f0e2b7c9a1d4e6f8b3c0a2d4f6e8b1c";

    fn token() -> Token {
        Token(TOKEN.to_owned())
    }

    #[test]
    fn the_channel_is_off_without_a_port() {
        assert_eq!(settings(None, None, None), Ok(None));
        assert_eq!(settings(None, Some("0"), Some(TOKEN)), Ok(None));
    }

    #[test]
    fn background_mode_without_a_port_is_refused() {
        let refused =
            settings(None, Some("1"), Some(TOKEN)).expect_err("background mode needs a port");
        assert!(refused.contains("WB_AUTOMATION_PORT"), "{refused}");
    }

    #[test]
    fn a_port_turns_the_channel_on_in_the_mode_asked_for() {
        assert_eq!(
            settings(Some("0"), Some("1"), Some(TOKEN)),
            Ok(Some(Settings {
                port: 0,
                background: true,
                token: token(),
            }))
        );
        assert_eq!(
            settings(Some("4870"), None, Some(TOKEN)),
            Ok(Some(Settings {
                port: 4870,
                background: false,
                token: token(),
            }))
        );
    }

    #[test]
    fn a_port_without_a_long_token_is_refused() {
        for token in [None, Some(""), Some("short"), Some(&TOKEN[1..])] {
            let refused = settings(Some("0"), Some("1"), token).expect_err("a port needs a token");
            assert!(refused.contains("WB_AUTOMATION_TOKEN"), "{refused}");
        }
    }

    #[test]
    fn only_the_same_secret_is_the_same() {
        assert!(same_secret(TOKEN.as_bytes(), TOKEN.as_bytes()));
        assert!(!same_secret(&TOKEN.as_bytes()[1..], TOKEN.as_bytes()));
        assert!(!same_secret(b"", TOKEN.as_bytes()));
        let mut changed = TOKEN.as_bytes().to_vec();
        changed[31] = b'0';
        assert!(!same_secret(&changed, TOKEN.as_bytes()));
    }

    #[test]
    fn values_that_are_not_understood_are_refused() {
        assert!(settings(Some("http"), None, Some(TOKEN)).is_err());
        assert!(settings(Some("0"), Some("yes"), Some(TOKEN)).is_err());
        assert!(settings(None, Some("yes"), Some(TOKEN)).is_err());
    }

    #[test]
    fn a_write_through_a_call_is_counted_under_the_call_and_a_read_is_not() {
        assert!(Operation::of_call("loadBoard").is_none());
        for answer in [Ok(()), Ok(()), Err(())] {
            Operation::of_call("renameBoard")
                .expect("renaming a board writes")
                .record_call(&answer);
        }
        let Reply::Json(json) = operation_counts() else {
            panic!("the counts are not JSON");
        };
        let counts: Vec<serde_json::Value> = serde_json::from_str(&json).expect("counts");
        for (outcome, count) in [("applied", 2), ("failed", 1)] {
            assert!(
                counts.contains(&serde_json::json!({
                    "kind": "renameBoard",
                    "note": null,
                    "outcome": outcome,
                    "count": count,
                })),
                "{json}"
            );
        }
    }
}
