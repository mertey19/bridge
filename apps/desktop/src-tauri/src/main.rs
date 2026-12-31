#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
use bridge_transport::DesktopService;
use serde_json::{json, Value};
use std::path::PathBuf;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, Mutex,
};
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Emitter, Manager, State,
};
use tauri_plugin_autostart::ManagerExt;

#[derive(Default)]
struct PendingDrop {
    id: u64,
    paths: Vec<PathBuf>,
}

#[tauri::command]
async fn bridge(
    request: Value,
    app: tauri::AppHandle,
    service: State<'_, Arc<DesktopService>>,
) -> Result<Value, String> {
    bridge_core::validate_command(&request)?;
    let desktop_service = Arc::clone(service.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let pin = request["pin"].as_str().unwrap_or_default();
        match request["action"].as_str().unwrap_or_default() {
            "folderPick" => Ok(json!({"dir":bridge_platform::choose_folder()?})),
            "pick" | "dropped" => {
                let files = if request["action"] == "pick" {
                    bridge_platform::choose_files()?
                } else {
                    let drop_state = app.state::<Mutex<PendingDrop>>();
                    let mut batch = drop_state.lock().map_err(|_| "BUSY")?;
                    if request["batch"].as_u64() != Some(batch.id) || batch.paths.is_empty() {
                        return Err("EXPIRED".into());
                    }
                    std::mem::take(&mut batch.paths)
                };
                let is_clipboard_image =
                    request["action"] == "pick" && request["kind"] == "clipboard";
                if is_clipboard_image && files.len() > 1 {
                    return Err("INVALID".into());
                }
                for file in files {
                    bridge_core::validate_local_path(&file, false)?;
                    let name = file
                        .file_name()
                        .and_then(|file_name| file_name.to_str())
                        .ok_or("INVALID")?;
                    if is_clipboard_image && !name.to_ascii_lowercase().ends_with(".png") {
                        return Err("INVALID".into());
                    }
                    desktop_service.upload(
                        pin,
                        name,
                        if is_clipboard_image {
                            "clipboard"
                        } else {
                            "file"
                        },
                        std::fs::File::open(&file).map_err(|_| "DENIED")?.into(),
                    )?;
                }
                Ok(json!({}))
            }
            "text" => {
                let kind = request["kind"].as_str().ok_or("INVALID")?;
                if !matches!(kind, "clipboard" | "link") {
                    return Err("DENIED".into());
                }
                desktop_service.upload(
                    pin,
                    "Bridge.txt",
                    kind,
                    request["text"].as_str().ok_or("INVALID")?.to_owned().into(),
                )
            }
            "tray" => {
                let result = desktop_service.send(request.clone())?;
                app.state::<AtomicBool>()
                    .store(request["value"] == true, Ordering::Relaxed);
                Ok(result)
            }
            "state" => {
                let mut current = desktop_service.send(request)?;
                if let Some(selection) = current["shellSelection"]["id"].as_str() {
                    let last_selection = app.state::<Mutex<String>>();
                    let mut shown = last_selection.lock().map_err(|_| "BUSY")?;
                    if *shown != selection {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.unminimize();
                            let _ = window.set_focus();
                            *shown = selection.to_owned();
                        }
                    }
                }
                current["startup"] = json!(app.autolaunch().is_enabled().unwrap_or(false));
                Ok(current)
            }
            "startup" => {
                let autostart = app.autolaunch();
                (if request["value"] == true {
                    autostart.enable()
                } else {
                    autostart.disable()
                })
                .map_err(|_| "DENIED")?;
                Ok(json!({}))
            }
            "installUpdate" => {
                let result = desktop_service.send(request)?;
                app.exit(0);
                Ok(result)
            }
            "exit" => {
                app.exit(0);
                Ok(json!({}))
            }
            _ => desktop_service.send(request),
        }
    })
    .await
    .map_err(|_| "UNAVAILABLE".to_string())?
}
fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .manage(AtomicBool::new(false))
        .manage(Mutex::new(String::new()))
        .manage(Mutex::new(PendingDrop::default()))
        .setup(|app| {
            let server_script = app
                .path()
                .resource_dir()?
                .join("runtime/apps/desktop/server.mjs");
            let service = DesktopService::launch(&server_script).map_err(std::io::Error::other)?;
            let initial_state = service
                .send(json!({"action":"state"}))
                .map_err(std::io::Error::other)?;
            app.state::<AtomicBool>()
                .store(initial_state["tray"] == true, Ordering::Relaxed);
            app.manage(Arc::new(service));
            let show = MenuItem::with_id(app, "show", "Bridge", true, None::<&str>)?;
            let send = MenuItem::with_id(app, "send", "Send a file", true, None::<&str>)?;
            let stop = MenuItem::with_id(app, "stop", "Stop control", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &send, &stop, &quit])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" | "send" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                            if event.id.as_ref() == "send" {
                                let _ = window.emit("bridge-send", ());
                            }
                        }
                    }
                    "stop" => {
                        let _ = app
                            .state::<Arc<DesktopService>>()
                            .send(json!({"action":"stop"}));
                    }
                    "quit" => app.exit(0),
                    _ => (),
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(drag) = event {
                match drag {
                    tauri::DragDropEvent::Enter { .. } => {
                        let _ = window.emit("bridge-drag", true);
                    }
                    tauri::DragDropEvent::Leave | tauri::DragDropEvent::Drop { .. } => {
                        let _ = window.emit("bridge-drag", false);
                    }
                    _ => {}
                }
            }
            if let tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) = event {
                let drop_state = window.state::<Mutex<PendingDrop>>();
                if let Ok(mut batch) = drop_state.lock() {
                    batch.id = batch.id.wrapping_add(1);
                    batch.paths = paths.iter().take(129).cloned().collect();
                    if paths.len() > 128
                        || paths
                            .iter()
                            .any(|file| bridge_core::validate_local_path(file, false).is_err())
                    {
                        batch.paths.clear();
                    }
                    let names: Vec<_> = batch
                        .paths
                        .iter()
                        .filter_map(|path| path.file_name())
                        .map(|file_name| file_name.to_string_lossy().into_owned())
                        .collect();
                    let _ = window.emit("bridge-drop", json!({"batch":batch.id,"names":names}));
                };
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.state::<AtomicBool>().load(Ordering::Relaxed) {
                    api.prevent_close();
                    let _ = window.hide();
                } else {
                    window.app_handle().exit(0)
                }
            }
        })
        .invoke_handler(tauri::generate_handler![bridge])
        .build(tauri::generate_context!())
        .expect("Bridge runtime")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                app.state::<Arc<DesktopService>>().shutdown()
            }
        });
}
