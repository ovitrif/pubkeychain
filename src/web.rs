//! `pkc web`: the app UI served on localhost, backed by [`crate::app::App`].
//!
//! `pkc web` prints a single-use `#code=` URL. On first load the UI exchanges that code once at
//! `POST /api/auth/exchange` for an `HttpOnly; SameSite=Strict; Path=/api` session cookie, burning
//! the bootstrap code immediately so `ps`, shell scrollback and browser history cannot replay it.
//! Every API call also requires a loopback `Host`, matching loopback `Origin` (when sent) and
//! `X-Pkc-Request: 1`, blocking CSRF and DNS rebinding.

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use axum::Router;
use axum::body::Bytes;
use axum::extract::{Path, State};
use axum::http::{HeaderMap, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use serde_json::{Value, json};
use tokio::sync::Mutex;

use crate::app::App;

#[derive(rust_embed::RustEmbed)]
#[folder = "ui/dist"]
struct Assets;

const BOOTSTRAP_TTL: Duration = Duration::from_secs(600);

fn session_cookie_name(port: u16) -> String {
    format!("pkc_session_{port}")
}

struct AuthState {
    bootstrap: Option<(String, Instant)>,
    session: Option<String>,
}

struct Ctx {
    app: App,
    auth: Mutex<AuthState>,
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

fn has_csrf_header(headers: &HeaderMap) -> bool {
    headers
        .get("x-pkc-request")
        .and_then(|h| h.to_str().ok())
        .is_some_and(|v| v == "1")
}

fn cookie_session<'a>(headers: &'a HeaderMap, cookie_name: &str) -> Option<&'a str> {
    let prefix = format!("{cookie_name}=");
    for raw in headers.get_all(header::COOKIE) {
        let Ok(s) = raw.to_str() else { continue };
        for part in s.split(';') {
            let part = part.trim();
            if let Some(val) = part.strip_prefix(&prefix) {
                return Some(val.trim());
            }
        }
    }
    None
}

fn no_store(mut resp: Response) -> Response {
    resp.headers_mut()
        .insert(header::CACHE_CONTROL, "no-store".parse().unwrap());
    resp.headers_mut()
        .insert(header::X_CONTENT_TYPE_OPTIONS, "nosniff".parse().unwrap());
    resp
}

async fn exchange(State(ctx): State<Arc<Ctx>>, headers: HeaderMap, body: Bytes) -> Response {
    if !host_ok(&headers, ctx.port) || !origin_ok(&headers, ctx.port) || !has_csrf_header(&headers) {
        return no_store((StatusCode::FORBIDDEN, "bad host, origin or request header").into_response());
    }
    let code = serde_json::from_slice::<Value>(&body)
        .ok()
        .and_then(|v| v.get("code").and_then(Value::as_str).map(str::to_string))
        .unwrap_or_default();

    let cookie_name = session_cookie_name(ctx.port);
    let mut auth = ctx.auth.lock().await;
    if let Some((expected, expires)) = &auth.bootstrap
        && Instant::now() <= *expires
        && crate::daemon::constant_time_eq(code.as_bytes(), expected.as_bytes())
    {
        auth.bootstrap = None;
        let session = random_hex(32);
        auth.session = Some(session.clone());
        let mut resp = axum::Json(json!({ "ok": true })).into_response();
        resp.headers_mut().insert(
            header::SET_COOKIE,
            format!("{cookie_name}={session}; HttpOnly; SameSite=Strict; Path=/api")
                .parse()
                .unwrap(),
        );
        return no_store(resp);
    }
    if let (Some(expected), Some(got)) = (auth.session.as_deref(), cookie_session(&headers, &cookie_name))
        && crate::daemon::constant_time_eq(got.as_bytes(), expected.as_bytes())
    {
        return no_store(axum::Json(json!({ "ok": true })).into_response());
    }
    no_store(
        (
            StatusCode::UNAUTHORIZED,
            axum::Json(json!({
                "ok": false,
                "error": "this link has already been used or expired; restart `pkc web` for a new link"
            })),
        )
            .into_response(),
    )
}

async fn api(
    State(ctx): State<Arc<Ctx>>,
    Path(method): Path<String>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if !host_ok(&headers, ctx.port) || !origin_ok(&headers, ctx.port) || !has_csrf_header(&headers) {
        return no_store((StatusCode::FORBIDDEN, "bad host, origin or request header").into_response());
    }
    let cookie_name = session_cookie_name(ctx.port);
    let authed = {
        let auth = ctx.auth.lock().await;
        match (auth.session.as_deref(), cookie_session(&headers, &cookie_name)) {
            (Some(expected), Some(got)) => {
                crate::daemon::constant_time_eq(got.as_bytes(), expected.as_bytes())
            }
            _ => false,
        }
    };
    if !authed {
        return no_store(
            (
                StatusCode::UNAUTHORIZED,
                axum::Json(json!({
                    "ok": false,
                    "error": "this page needs the link printed by `pkc web`"
                })),
            )
                .into_response(),
        );
    }
    let params: Value = if body.is_empty() {
        Value::Null
    } else {
        match serde_json::from_slice(&body) {
            Ok(v) => v,
            Err(e) => {
                return no_store(
                    (
                        StatusCode::BAD_REQUEST,
                        axum::Json(json!({"ok": false, "error": format!("bad json: {e}")})),
                    )
                        .into_response(),
                );
            }
        }
    };
    let resp = match ctx.app.call(&method, params).await {
        Ok(result) => axum::Json(json!({"ok": true, "result": result})).into_response(),
        Err(e) => axum::Json(json!({"ok": false, "error": format!("{e:#}")})).into_response(),
    };
    no_store(resp)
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

fn random_hex(len: usize) -> String {
    use rand::RngCore;
    let mut b = vec![0u8; len];
    rand::rngs::OsRng.fill_bytes(&mut b);
    hex::encode(b)
}

pub async fn serve(port: u16, open_browser: bool, host_agent: bool) -> Result<()> {
    let listener = tokio::net::TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], port)))
        .await
        .with_context(|| format!("bind 127.0.0.1:{port}"))?;
    let port = listener.local_addr()?.port();
    let code = random_hex(24);
    let ctx = Arc::new(Ctx {
        app: App::new(host_agent),
        auth: Mutex::new(AuthState {
            bootstrap: Some((code.clone(), Instant::now() + BOOTSTRAP_TTL)),
            session: None,
        }),
        port,
    });
    let url = format!("http://127.0.0.1:{port}/#code={code}");
    let router = Router::new()
        .route("/api/auth/exchange", post(exchange))
        .route("/api/{method}", post(api))
        .layer(axum::extract::DefaultBodyLimit::max(16 * 1024 * 1024))
        .fallback(get(asset))
        .with_state(ctx.clone());
    println!("pkc web: {url}");
    println!("(one-time link exchanged for an HttpOnly session cookie; stop with Ctrl-C)");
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
