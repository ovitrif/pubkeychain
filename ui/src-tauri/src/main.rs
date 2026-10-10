#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Arc;

use base64::Engine as _;
use pubkeychain::app::App;
use serde_json::Value;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, RunEvent, State, WindowEvent};
use tauri_plugin_dialog::DialogExt;

#[tauri::command]
async fn api(app: State<'_, Arc<App>>, method: String, params: Value) -> Result<Value, String> {
    app.call(&method, params).await.map_err(|e| format!("{e:#}"))
}

/// Save an attachment through the native save dialog; returns false if the user cancelled.
#[tauri::command]
async fn save_file(handle: AppHandle, name: String, b64: String) -> Result<bool, String> {
    let data = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| e.to_string())?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    handle
        .dialog()
        .file()
        .set_file_name(&name)
        .save_file(move |p| {
            let _ = tx.send(p);
        });
    let Some(path) = rx.await.map_err(|e| e.to_string())? else {
        return Ok(false);
    };
    let path = path.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&path, data).map_err(|e| e.to_string())?;
    Ok(true)
}

fn show(handle: &AppHandle) {
    if let Some(w) = handle.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

/// `--pkc-home=DIR` and `--secret-backend=file` select a profile, like `PKC_HOME` does for the CLI.
fn apply_profile_args() {
    for arg in std::env::args().skip(1) {
        let (key, var) = if let Some(v) = arg.strip_prefix("--pkc-home=") {
            (v.to_string(), "PKC_HOME")
        } else if let Some(v) = arg.strip_prefix("--secret-backend=") {
            (v.to_string(), "PKC_SECRET_BACKEND")
        } else {
            continue;
        };
        // SAFETY: runs first in main, before any other thread exists.
        unsafe { std::env::set_var(var, key) };
    }
}

fn main() {
    apply_profile_args();
    let core = Arc::new(App::new(true));
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(core.clone())
        .invoke_handler(tauri::generate_handler![api, save_file])
        .setup(move |app| {
            let open = MenuItem::with_id(app, "open", "Open Pubkeychain", true, None::<&str>)?;
            let lock = MenuItem::with_id(app, "lock", "Lock vault", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit (stops agent access)", true, None::<&str>)?;
            let sep = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&open, &lock, &sep, &quit])?;
            let core_menu = core.clone();
            let mut tray = TrayIconBuilder::with_id("pkc")
                .tooltip("Pubkeychain")
                .menu(&menu)
                .show_menu_on_left_click(true)
                .on_menu_event(move |handle, event| match event.id().as_ref() {
                    "open" => show(handle),
                    "lock" => {
                        let core = core_menu.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = core.call("lock", Value::Null).await;
                        });
                    }
                    "quit" => {
                        let core = core_menu.clone();
                        let handle = handle.clone();
                        tauri::async_runtime::spawn(async move {
                            let _ = core.call("lock", Value::Null).await;
                            handle.exit(0);
                        });
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::DoubleClick { button: MouseButton::Left, .. }
                    | TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                        && !cfg!(target_os = "macos")
                    {
                        show(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window keeps the vault (and agent access) alive in the tray.
            if let WindowEvent::CloseRequested { api, .. } = event {
                let _ = window.hide();
                api.prevent_close();
            }
        })
        .build(tauri::generate_context!())
        .expect("start Pubkeychain")
        .run(|handle, event| {
            #[cfg(target_os = "macos")]
            if let RunEvent::Reopen { .. } = event {
                show(handle);
            }
            if let RunEvent::ExitRequested { .. } = event {
                let core = handle.state::<Arc<App>>().inner().clone();
                tauri::async_runtime::block_on(async move {
                    let _ = core.call("lock", Value::Null).await;
                });
            }
        });
}
