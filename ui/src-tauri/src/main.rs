#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::Arc;

use base64::Engine as _;
use pubkeychain::app::App;
use serde_json::Value;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, RunEvent, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::DialogExt;

mod cli_install;
mod touch_id;

/// Touch ID and Keychain calls block, so they run off the async runtime.
async fn off_thread<T: Send + 'static>(f: impl FnOnce() -> anyhow::Result<T> + Send + 'static) -> Result<T, String> {
    tokio::task::spawn_blocking(f).await.map_err(|e| e.to_string())?.map_err(|e| format!("{e:#}"))
}

/// Touch ID unlock: `status`, `unlock`, `enable` (with the master password) and `disable`.
#[tauri::command]
async fn touch_id(app: State<'_, Arc<App>>, action: String, password: Option<String>) -> Result<Value, String> {
    let cfg = app.active_config().await.ok();
    match action.as_str() {
        "status" => Ok(serde_json::json!({
            "available": touch_id::available(),
            "enabled": cfg.as_ref().is_some_and(touch_id::enabled),
        })),
        "unlock" => {
            let cfg = cfg.ok_or("not configured")?;
            let pw = off_thread(move || touch_id::password(&cfg)).await?;
            app.call("unlock", serde_json::json!({ "password": pw.as_str() })).await.map_err(|e| format!("{e:#}"))
        }
        "enable" => {
            let cfg = cfg.ok_or("not configured")?;
            let pw = password.ok_or("missing password")?;
            off_thread(move || touch_id::enable(&cfg, &pw)).await.map(|()| Value::Null)
        }
        "disable" => {
            let cfg = cfg.ok_or("not configured")?;
            off_thread(move || touch_id::disable(&cfg)).await.map(|()| Value::Null)
        }
        _ => Err(format!("unknown Touch ID action {action}")),
    }
}

/// Bundled `pkc` CLI symlink management: `status`, `install`, `uninstall`.
#[tauri::command]
async fn cli_tool(action: String) -> Result<Value, String> {
    off_thread(move || match action.as_str() {
        "status" => Ok(cli_install::status()),
        "install" => cli_install::install(),
        "uninstall" => cli_install::uninstall(),
        _ => anyhow::bail!("unknown CLI action {action}"),
    })
    .await
}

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

/// The tray's left click: the main window in mini mode, centred, tall enough for a dozen entries.
fn show_mini(handle: &AppHandle) {
    let Some(w) = handle.get_webview_window("main") else { return };
    let _ = w.set_fullscreen(false);
    let _ = w.unmaximize();
    let screen_h = w
        .current_monitor()
        .ok()
        .flatten()
        .map(|m| m.size().to_logical::<f64>(m.scale_factor()).height)
        .unwrap_or(900.0);
    let _ = w.set_size(tauri::LogicalSize::new(420.0, (screen_h - 160.0).clamp(560.0, 780.0)));
    let _ = w.center();
    show(handle);
}

/// A small always-on-top password generator; needs neither the main window nor an unlocked vault.
fn show_generator(handle: &AppHandle) {
    if let Some(w) = handle.get_webview_window("generator") {
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    let built = WebviewWindowBuilder::new(handle, "generator", WebviewUrl::App("index.html#generator".into()))
        .title("Generate password")
        .inner_size(380.0, 250.0)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .center()
        .focused(true);
    #[cfg(target_os = "macos")]
    let built = built
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(20.0, 23.25));
    #[cfg(not(target_os = "macos"))]
    let built = built.decorations(false);
    let built = built.build();
    if let Err(e) = built {
        eprintln!("pkc: cannot open the generator: {e}");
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
        .invoke_handler(tauri::generate_handler![api, save_file, touch_id, cli_tool])
        .setup(move |app| {
            let open = MenuItem::with_id(app, "open", "Open Pubkeychain", true, None::<&str>)?;
            let generator =
                MenuItem::with_id(app, "generator", "Generate password…", true, None::<&str>)?;
            let lock = MenuItem::with_id(app, "lock", "Unlock…", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[&open, &generator, &lock, &PredefinedMenuItem::separator(app)?, &quit],
            )?;
            let core_status = core.clone();
            let handle_status = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    let state = core_status.call("state", Value::Null).await.unwrap_or_default();
                    let unlocked = state["unlocked"].as_bool().unwrap_or(false);
                    let n = state["entries"].as_u64().unwrap_or(0);
                    let entries = if n == 1 { "1 entry".to_string() } else { format!("{n} entries") };
                    let text = if !unlocked {
                        "Locked".to_string()
                    } else if state["agent"]["hosted"].as_bool().unwrap_or(false) {
                        format!("Unlocked · {entries} · serving agents")
                    } else {
                        format!("Unlocked · {entries}")
                    };
                    let hosted = state["agent"]["hosted"].as_bool().unwrap_or(false);
                    let _ = quit.set_text(if hosted { "Quit (stops agent access)" } else { "Quit" });
                    let _ = lock.set_text(if unlocked { "Lock vault" } else { "Unlock…" });
                    if let Some(tray) = handle_status.tray_by_id("pkc") {
                        let _ = tray.set_tooltip(Some(format!("Pubkeychain: {text}")));
                    }
                    tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                }
            });
            let core_menu = core.clone();
            let tray = TrayIconBuilder::with_id("pkc").tooltip("Pubkeychain");
            #[cfg(not(target_os = "macos"))]
            let tray = tray.menu(&menu).show_menu_on_left_click(false);
            let mut tray = tray
                .on_menu_event(move |handle, event| match event.id().as_ref() {
                    "open" => show(handle),
                    "generator" => show_generator(handle),
                    "lock" => {
                        let core = core_menu.clone();
                        let handle = handle.clone();
                        tauri::async_runtime::spawn(async move {
                            let state = core.call("state", Value::Null).await.unwrap_or_default();
                            if state["unlocked"].as_bool().unwrap_or(false) {
                                let _ = core.call("lock", Value::Null).await;
                            } else {
                                show(&handle);
                            }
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
                // AppKit opens an attached menu on any click, so the menu is attached only for a right click.
                .on_tray_icon_event(move |tray, event| match event {
                    TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } => {
                        let handle = tray.app_handle().clone();
                        let core = handle.state::<Arc<App>>().inner().clone();
                        tauri::async_runtime::spawn(async move {
                            let unlocked = core
                                .call("state", Value::Null)
                                .await
                                .ok()
                                .and_then(|s| s["unlocked"].as_bool())
                                .unwrap_or(false);
                            if unlocked {
                                show_mini(&handle);
                            } else {
                                show(&handle);
                            }
                        });
                    }
                    #[cfg(target_os = "macos")]
                    TrayIconEvent::Click { button: MouseButton::Right, button_state: MouseButtonState::Down, .. } => {
                        let _ = tray.set_menu(Some(menu.clone()));
                        let _ = tray.with_inner_tray_icon(|t| t.show_menu());
                        let _ = tray.set_menu(None::<Menu<tauri::Wry>>);
                    }
                    _ => {}
                });
            #[cfg(target_os = "macos")]
            {
                tray = tray
                    .icon(tauri::image::Image::from_bytes(include_bytes!("../icons/tray-template@2x.png"))?)
                    .icon_as_template(true);
            }
            #[cfg(not(target_os = "macos"))]
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window keeps the vault (and agent access) alive in the tray.
            if let WindowEvent::CloseRequested { api, .. } = event
                && window.label() == "main"
            {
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
