//! Starts the Python engine as a sidecar and talks JSON-RPC over stdio,
//! one JSON object per line. Replies are routed back by id.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

type Pending = Arc<Mutex<HashMap<u64, Sender<Value>>>>;

pub struct Engine {
    child: Option<Child>,
    stdin: Option<ChildStdin>,
    pending: Pending,
    next: AtomicU64,
    pub data_dir: PathBuf,
    resource_dir: PathBuf,
}

impl Engine {
    pub fn new(data_dir: PathBuf, resource_dir: PathBuf) -> Self {
        Engine { child: None, stdin: None, pending: Arc::new(Mutex::new(HashMap::new())), next: AtomicU64::new(1), data_dir, resource_dir }
    }

    fn log_line(&self, line: &str) {
        let dir = self.data_dir.join("logs");
        let _ = std::fs::create_dir_all(&dir);
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("shell.log")) {
            let _ = writeln!(f, "{line}");
        }
    }

    fn command(&self) -> Command {
        // dev: UNISCHED_ENGINE_PYTHON=python runs the package from ../engine
        if let Ok(py) = std::env::var("UNISCHED_ENGINE_PYTHON") {
            let mut c = Command::new(py);
            let src = std::env::var("UNISCHED_ENGINE_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|_| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../engine"));
            c.current_dir(src).args(["-m", "unisched", "--stdio", "--data-dir"]).arg(&self.data_dir);
            return c;
        }
        let exe = if cfg!(windows) { "unisched-engine.exe" } else { "unisched-engine" };
        let mut c = Command::new(self.resource_dir.join("engine").join(exe));
        c.args(["--stdio", "--data-dir"]).arg(&self.data_dir);
        c
    }

    pub fn start(&mut self) -> Result<(), String> {
        let mut cmd = self.command();
        cmd.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
        cmd.env("PYTHONIOENCODING", "utf-8").env("PYTHONUTF8", "1");
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        let mut child = cmd.spawn().map_err(|e| {
            let m = format!("could not start the engine: {e}");
            self.log_line(&m);
            m
        })?;
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let stderr = child.stderr.take().ok_or("no stderr")?;
        self.stdin = child.stdin.take();
        self.child = Some(child);

        let pending = self.pending.clone();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                if let Ok(v) = serde_json::from_str::<Value>(&line) {
                    if let Some(id) = v.get("id").and_then(Value::as_u64) {
                        if let Some(tx) = pending.lock().unwrap().remove(&id) {
                            let _ = tx.send(v);
                        }
                    }
                }
            }
            // engine gone: fail everything still waiting
            for (_, tx) in pending.lock().unwrap().drain() {
                let _ = tx.send(json!({"error": {"code": "engine_down", "message": "The engine stopped"}}));
            }
        });
        let log = self.data_dir.join("logs");
        std::thread::spawn(move || {
            let _ = std::fs::create_dir_all(&log);
            if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(log.join("engine-stderr.log")) {
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    let _ = writeln!(f, "{line}");
                }
            }
        });
        Ok(())
    }

    pub fn stop(&mut self) {
        self.stdin = None;
        if let Some(mut c) = self.child.take() {
            let _ = c.kill();
            let _ = c.wait();
        }
    }

    /// Send a request; returns a receiver for the reply.
    pub fn send(&mut self, method: &str, params: Value) -> Result<std::sync::mpsc::Receiver<Value>, String> {
        if self.child.as_mut().map(|c| c.try_wait().ok().flatten().is_some()).unwrap_or(true) {
            self.start()?;
        }
        let id = self.next.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = channel();
        self.pending.lock().unwrap().insert(id, tx);
        let line = json!({"id": id, "method": method, "params": params}).to_string();
        let stdin = self.stdin.as_mut().ok_or("engine stdin closed")?;
        stdin.write_all(line.as_bytes()).and_then(|_| stdin.write_all(b"\n")).and_then(|_| stdin.flush()).map_err(|e| {
            self.pending.lock().unwrap().remove(&id);
            format!("engine write failed: {e}")
        })?;
        Ok(rx)
    }
}

pub fn wait(rx: std::sync::mpsc::Receiver<Value>) -> Value {
    rx.recv_timeout(Duration::from_secs(300))
        .unwrap_or_else(|_| json!({"error": {"code": "timeout", "message": "The engine did not answer"}}))
}
