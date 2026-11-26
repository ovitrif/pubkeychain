//! `pkc web`: the app UI served on localhost, backed by [`crate::app::App`].
//!
//! The API needs the per-launch token from the URL fragment and a loopback `Host` header,
//! so other sites in the browser (CSRF, DNS rebinding) cannot reach it.

use std::net::SocketAddr;
use std::sync::Arc;

use anyhow::{Context, Result};
use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use serde_json::{Value, json};

use crate::app::App;

#[derive(rust_embed::RustEmbed)]
#[folder = "ui/dist"]
struct Assets;

struct Ctx {
    app: App,
    token: String,
    port: u16,
}

const CSP: &str = "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; \
                   connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

fn host_ok(headers: &HeaderMap, port: u16) -> bool {
    let Some(host) = headers.get(header::HOST).and_then(|h| h.to_str().ok()) else {
        return false;
    };
    [format!("127.0.0.1:{port}"), format!("localhost:{port}")]
        .iter()
        .any(|h| h == host)
}

fn origin_ok(headers: &HeaderMap, port: u16) -> bool {
    let Some(origin) = headers.get(header::ORIGIN).and_then(|h| h.to_str().ok()) else {
        return true;
    };
    [
        format!("http://127.0.0.1:{port}"),
        format!("http://localhost:{port}"),
    ]
    .iter()
    .any(|o| o == origin)
}

async fn api(
    State(ctx): State<Arc<Ctx>>,
    Path(method): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if !host_ok(&headers, ctx.port) || !origin_ok(&headers, ctx.port) {
        return (StatusCode::FORBIDDEN, "bad host or origin").into_response();
    }
    let auth = headers
        .get(header::AUTHORIZATION)
        .and_then(|h| h.to_str().ok())
        .and_then(|h| h.strip_prefix("Bearer "))
        .unwrap_or("");
    if !crate::daemon::constant_time_eq(auth.as_bytes(), ctx.token.as_bytes()) {
        return (
            StatusCode::UNAUTHORIZED,
            axum::Json(
                json!({"ok": false, "error": "this page needs the link printed by `pkc web`"}),
            ),
        )
            .into_response();
    }
    let params: Value = if body.is_empty() {
        Value::Null
    } else {
        match serde_json::from_slice(&body) {
            Ok(v) => v,
            Err(e) => {
                return (
                    StatusCode::BAD_REQUEST,
                    axum::Json(json!({"ok": false, "error": format!("bad json: {e}")})),
                )
                    .into_response();
            }
        }
    };
    let mut resp = match ctx.app.call(&method, params).await {
        Ok(result) => axum::Json(json!({"ok": true, "result": result})).into_response(),
        Err(e) => axum::Json(json!({"ok": false, "error": format!("{e:#}")})).into_response(),
    };
    resp.headers_mut()
        .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    resp.headers_mut()
        .insert(header::X_CONTENT_TYPE_OPTIONS, "nosniff".parse().unwrap());
    resp
}

async fn asset(State(ctx): State<Arc<Ctx>>, headers: HeaderMap, uri: Uri) -> Response {
    if !host_ok(&headers, ctx.port) {
        return (StatusCode::FORBIDDEN, "bad host").into_response();
    }
    let path = uri.path().trim_start_matches('/');
    if path.starts_with("api/") || path == "api" {
        return (
            StatusCode::NOT_FOUND,
            [(header::X_CONTENT_TYPE_OPTIONS, "nosniff")],
        )
            .into_response();
    }
    let (file, name) = match Assets::get(path) {
        Some(f) if !path.is_empty() => (f, path),
        _ => match Assets::get("index.html") {
            Some(f) => (f, "index.html"),
            None => {
                return (
                    StatusCode::NOT_FOUND,
                    "UI not built: run `pnpm -C ui build`",
                )
                    .into_response();
            }
        },
    };
    let mime = mime_guess::from_path(name).first_or_octet_stream();
    (
        [
            (header::CONTENT_TYPE, mime.as_ref().to_string()),
            (header::CONTENT_SECURITY_POLICY, CSP.to_string()),
            (header::X_FRAME_OPTIONS, "DENY".to_string()),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string()),
            (header::REFERRER_POLICY, "no-referrer".to_string()),
        ],
        file.data.into_owned(),
    )
        .into_response()
}

fn token() -> String {
    use rand::RngCore;
    let mut b = [0u8; 24];
    rand::rngs::OsRng.fill_bytes(&mut b);
    hex::encode(b)
}

pub async fn serve(port: u16, open_browser: bool, host_agent: bool) -> Result<()> {
    let listener = tokio::net::TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], port)))
        .await
        .with_context(|| format!("bind 127.0.0.1:{port}"))?;
    let port = listener.local_addr()?.port();
    let ctx = Arc::new(Ctx {
        app: App::new(host_agent),
        token: token(),
        port,
    });
    let url = format!("http://127.0.0.1:{port}/#token={}", ctx.token);
    let router = Router::new()
        .route("/api/{method}", post(api))
        .layer(axum::extract::DefaultBodyLimit::max(16 * 1024 * 1024))
        .fallback(get(asset))
        .with_state(ctx.clone());
    println!("pkc web: {url}");
    println!("(the link carries this session's access token; stop with Ctrl-C)");
    if open_browser {
        let opener = if cfg!(target_os = "macos") {
            "open"
        } else {
            "xdg-open"
        };
        let _ = std::process::Command::new(opener).arg(&url).spawn();
    }
    axum::serve(listener, router)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    let _ = ctx.app.call("lock", Value::Null).await;
    Ok(())
}
