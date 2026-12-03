mod engine;

use engine::Engine;
use serde_json::Value;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::Manager;

struct State(Mutex<Engine>);

#[tauri::command]
async fn engine_call(state: tauri::State<'_, State>, method: String, params: Value) -> Result<Value, String> {
    let rx = state.0.lock().map_err(|e| e.to_string())?.send(&method, params)?;
    // wait off the main thread so long reports never freeze the window
    tauri::async_runtime::spawn_blocking(move || engine::wait(rx)).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn engine_restart(state: tauri::State<'_, State>) -> Result<(), String> {
    let mut e = state.0.lock().map_err(|e| e.to_string())?;
    e.stop();
    e.start()
}

/// Run a downloaded installer from the updates folder, then quit.
#[tauri::command]
fn install_update(app: tauri::AppHandle, state: tauri::State<'_, State>, file_name: String) -> Result<(), String> {
    let ok_name = file_name.to_lowercase().ends_with(".exe")
        && !file_name.contains(['/', '\\', ':'])
        && !file_name.contains("..");
    if !ok_name {
        return Err("bad installer name".into());
    }
    let path = state.0.lock().map_err(|e| e.to_string())?.data_dir.join("updates").join(&file_name);
    if !path.is_file() {
        return Err("installer not found".into());
    }
    std::process::Command::new(&path).spawn().map_err(|e| e.to_string())?;
    state.0.lock().map_err(|e| e.to_string())?.stop();
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn open_project_page(app: tauri::AppHandle) -> Result<(), String> {
    use tauri_plugin_shell::ShellExt;
    #[allow(deprecated)]
    app.shell().open("https://github.com/iraqi-man1/UniSched/releases", None).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_shell::init())
        .setup(|app| {
            let data_dir: PathBuf = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let resource_dir = app.path().resource_dir()?;
            let mut engine = Engine::new(data_dir, resource_dir);
            let _ = engine.start(); // the UI shows a friendly screen if this failed
            app.manage(State(Mutex::new(engine)));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![engine_call, engine_restart, install_update, open_project_page])
        .build(tauri::generate_context!())
        .expect("error while building UniSched")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(s) = app.try_state::<State>() {
                    if let Ok(mut e) = s.0.lock() {
                        e.stop();
                    }
                }
            }
        });
}
