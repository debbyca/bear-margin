use serde::Serialize;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Manager;

const OAUTH_TIMEOUT: Duration = Duration::from_secs(300);
const MAX_HTTP_HEADER_BYTES: usize = 16 * 1024;
const MAX_HTTP_BODY_BYTES: usize = 32 * 1024;

static ACTIVE_CANCEL: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct OAuthLoopbackResult {
  pub query: Option<String>,
  pub fragment: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct OAuthHttpResponse {
  pub status: u16,
  pub body: String,
}

enum CallbackOutcome {
  Query(String),
  Fragment(String),
}

fn validate_http_url(url: &str) -> Result<(), String> {
  if !(url.starts_with("https://") || url.starts_with("http://")) {
    return Err("Only http:// and https:// URLs are allowed.".to_string());
  }
  if url.bytes().any(|b| b < 0x20 || b == 0x7f) {
    return Err("URL contains invalid control characters.".to_string());
  }
  Ok(())
}

fn validate_oauth_auth_url(url: &str) -> Result<(), String> {
  validate_http_url(url)?;
  let allowed = url.starts_with("https://www.dropbox.com/oauth2/authorize?")
    || url.starts_with("https://accounts.google.com/o/oauth2/v2/auth?");
  if !allowed {
    return Err("Unsupported OAuth authorization endpoint.".to_string());
  }
  Ok(())
}

fn validate_oauth_token_url(url: &str) -> Result<(), String> {
  let allowed = matches!(
    url,
    "https://api.dropboxapi.com/oauth2/token"
      | "https://oauth2.googleapis.com/token"
      | "https://oauth2.googleapis.com/revoke"
  );
  if !allowed {
    return Err("Unsupported OAuth token endpoint.".to_string());
  }
  Ok(())
}

pub fn open_url_in_system_browser(url: &str) -> Result<(), String> {
  validate_http_url(url)?;

  #[cfg(target_os = "macos")]
  let status = Command::new("open")
    .arg(url)
    .status()
    .map_err(|e| format!("Failed to launch system browser: {e}"))?;

  #[cfg(target_os = "windows")]
  let status = Command::new("rundll32")
    .args(["url.dll,FileProtocolHandler", url])
    .status()
    .map_err(|e| format!("Failed to launch system browser: {e}"))?;

  #[cfg(all(unix, not(target_os = "macos")))]
  let status = Command::new("xdg-open")
    .arg(url)
    .status()
    .map_err(|e| format!("Failed to launch system browser: {e}"))?;

  if !status.success() {
    return Err(format!("System browser returned exit status: {status}"));
  }
  Ok(())
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
  open_url_in_system_browser(&url)
}

#[tauri::command]
pub fn cancel_oauth_loopback() {
  if let Ok(mut guard) = ACTIVE_CANCEL.lock() {
    if let Some(flag) = guard.take() {
      flag.store(true, Ordering::SeqCst);
    }
  }
}

#[tauri::command]
pub async fn oauth_post_form(url: String, body: String) -> Result<OAuthHttpResponse, String> {
  validate_oauth_token_url(&url)?;

  tauri::async_runtime::spawn_blocking(move || {
    let mut child = Command::new("curl")
      .args([
        "--silent",
        "--show-error",
        "--max-time",
        "30",
        "-X",
        "POST",
        "-H",
        "Content-Type: application/x-www-form-urlencoded",
        "--data-binary",
        "@-",
        "-w",
        "\n%{http_code}",
        &url,
      ])
      .stdin(Stdio::piped())
      .stdout(Stdio::piped())
      .stderr(Stdio::piped())
      .spawn()
      .map_err(|e| format!("Failed to run HTTP token request: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
      stdin
        .write_all(body.as_bytes())
        .map_err(|e| format!("Failed to send token request payload: {e}"))?;
    }

    let output = child
      .wait_with_output()
      .map_err(|e| format!("Failed while waiting for token response: {e}"))?;

    if !output.status.success() {
      let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
      return Err(if stderr.is_empty() {
        format!("Token request failed with exit code {}", output.status)
      } else {
        format!("Token request failed: {stderr}")
      });
    }

    let raw = String::from_utf8_lossy(&output.stdout);
    let (resp_body, status_str) = raw
      .rsplit_once('\n')
      .ok_or_else(|| "Unexpected response format from token endpoint.".to_string())?;
    let status = status_str
      .trim()
      .parse::<u16>()
      .map_err(|_| format!("Invalid HTTP status code: {}", status_str.trim()))?;

    Ok(OAuthHttpResponse {
      status,
      body: resp_body.to_string(),
    })
  })
  .await
  .map_err(|e| format!("Token request task failed: {e}"))?
}

#[tauri::command]
pub async fn fetch_ical_feed(url: String) -> Result<OAuthHttpResponse, String> {
  let normalized = if let Some(rest) = url.trim().strip_prefix("webcal://") {
    format!("https://{rest}")
  } else {
    url.trim().to_string()
  };
  validate_http_url(&normalized)?;

  tauri::async_runtime::spawn_blocking(move || {
    let output = Command::new("curl")
      .args([
        "--silent",
        "--show-error",
        "--location",
        "--max-redirs",
        "5",
        "--max-time",
        "30",
        "-H",
        "Accept: text/calendar, text/plain, */*",
        "-w",
        "\n%{http_code}",
        &normalized,
      ])
      .stdout(Stdio::piped())
      .stderr(Stdio::piped())
      .output()
      .map_err(|e| format!("Failed to fetch iCal feed: {e}"))?;

    if !output.status.success() {
      let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
      return Err(if stderr.is_empty() {
        format!("iCal fetch failed with exit code {}", output.status)
      } else {
        format!("iCal fetch failed: {stderr}")
      });
    }

    let raw = String::from_utf8_lossy(&output.stdout);
    let (resp_body, status_str) = raw
      .rsplit_once('\n')
      .ok_or_else(|| "Unexpected response format from iCal endpoint.".to_string())?;
    let status = status_str
      .trim()
      .parse::<u16>()
      .map_err(|_| format!("Invalid HTTP status code: {}", status_str.trim()))?;

    Ok(OAuthHttpResponse {
      status,
      body: resp_body.to_string(),
    })
  })
  .await
  .map_err(|e| format!("iCal fetch task failed: {e}"))?
}

fn generate_hex_nonce() -> String {
  let mut bytes = [0u8; 16];
  let mut filled = false;
  #[cfg(unix)]
  {
    if let Ok(mut file) = std::fs::File::open("/dev/urandom") {
      if file.read_exact(&mut bytes).is_ok() {
        filled = true;
      }
    }
  }
  if !filled {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    let s1 = RandomState::new();
    let s2 = RandomState::new();
    let mut h1 = s1.build_hasher();
    let mut h2 = s2.build_hasher();
    h1.write_u128(
      std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0),
    );
    h2.write_u64(h1.finish());
    bytes[..8].copy_from_slice(&h1.finish().to_le_bytes());
    bytes[8..].copy_from_slice(&h2.finish().to_le_bytes());
  }
  let mut out = String::with_capacity(32);
  for b in bytes {
    out.push_str(&format!("{b:02x}"));
  }
  out
}

fn bind_loopback_listeners(port: u16) -> Result<Vec<TcpListener>, String> {
  let mut v4_listener = None;
  let mut last_err = None;

  // Retry briefly in case a previous cancelled OAuth listener is releasing the port.
  for _ in 0..20 {
    match TcpListener::bind(("127.0.0.1", port)) {
      Ok(l) => {
        v4_listener = Some(l);
        break;
      }
      Err(e) => {
        last_err = Some(e);
        std::thread::sleep(Duration::from_millis(50));
      }
    }
  }

  let v4 = v4_listener.ok_or_else(|| {
    format!(
      "Could not start local OAuth callback server on http://localhost:{port} ({}). Please close any app using port {port} and try again.",
      last_err
        .map(|e| e.to_string())
        .unwrap_or_else(|| "port unavailable".to_string())
    )
  })?;
  let bound_port = v4
    .local_addr()
    .map_err(|e| format!("Failed to read bound port: {e}"))?
    .port();
  v4.set_nonblocking(true)
    .map_err(|e| format!("Failed to configure OAuth callback listener: {e}"))?;

  let mut listeners = vec![v4];

  // Also listen on IPv6 loopback (::1) because macOS browsers frequently resolve `localhost` to ::1 first.
  if let Ok(v6) = TcpListener::bind(("::1", bound_port)) {
    if v6.set_nonblocking(true).is_ok() {
      listeners.push(v6);
    }
  }

  Ok(listeners)
}

struct ParsedHttpRequest {
  method: String,
  target: String,
  body: String,
}

fn read_http_request(stream: &mut TcpStream) -> Option<ParsedHttpRequest> {
  let _ = stream.set_read_timeout(Some(Duration::from_secs(3)));
  let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));

  let mut buf = Vec::with_capacity(2048);
  let mut chunk = [0u8; 2048];
  let header_end;

  loop {
    match stream.read(&mut chunk) {
      Ok(0) => return None,
      Ok(n) => {
        buf.extend_from_slice(&chunk[..n]);
        if let Some(pos) = find_header_end(&buf) {
          header_end = pos;
          break;
        }
        if buf.len() > MAX_HTTP_HEADER_BYTES {
          return None;
        }
      }
      Err(_) => return None,
    }
  }

  let header_str = String::from_utf8_lossy(&buf[..header_end]);
  let mut lines = header_str.split("\r\n");
  let request_line = lines.next()?;
  let mut parts = request_line.split_whitespace();
  let method = parts.next()?.to_string();
  let target = parts.next()?.to_string();

  let mut content_length: usize = 0;
  for line in lines {
    if let Some((name, val)) = line.split_once(':') {
      if name.trim().eq_ignore_ascii_case("content-length") {
        if let Ok(parsed) = val.trim().parse::<usize>() {
          content_length = parsed.min(MAX_HTTP_BODY_BYTES);
        }
      }
    }
  }

  let body_start = header_end + 4;
  while buf.len().saturating_sub(body_start) < content_length {
    match stream.read(&mut chunk) {
      Ok(0) => break,
      Ok(n) => {
        buf.extend_from_slice(&chunk[..n]);
        if buf.len().saturating_sub(body_start) >= MAX_HTTP_BODY_BYTES {
          break;
        }
      }
      Err(_) => break,
    }
  }

  let body_end = (body_start + content_length).min(buf.len());
  let body = if content_length > 0 && body_end >= body_start {
    String::from_utf8_lossy(&buf[body_start..body_end]).to_string()
  } else {
    String::new()
  };

  Some(ParsedHttpRequest {
    method,
    target,
    body,
  })
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
  buf.windows(4).position(|w| w == b"\r\n\r\n")
}

fn write_http_response(stream: &mut TcpStream, status: &str, content_type: &str, body: &str) {
  let response = format!(
    "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{body}",
    body.len()
  );
  let _ = stream.write_all(response.as_bytes());
  let _ = stream.flush();
}

fn render_result_page(success: bool, heading: &str, detail: &str) -> String {
  let accent = if success { "#16a34a" } else { "#dc2626" };
  let icon = if success { "&#10003;" } else { "!" };
  format!(
    r#"<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Antler — Sign-in</title>
  <style>
    :root {{ color-scheme: light dark; }}
    body {{
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: Canvas;
      color: CanvasText;
    }}
    .card {{
      max-width: 420px;
      margin: 24px;
      padding: 28px 32px;
      border-radius: 14px;
      border: 1px solid color-mix(in srgb, CanvasText 14%, transparent);
      text-align: center;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.08);
    }}
    .badge {{
      width: 44px;
      height: 44px;
      margin: 0 auto 14px;
      border-radius: 999px;
      display: grid;
      place-items: center;
      background: {accent};
      color: #fff;
      font-size: 22px;
      font-weight: 700;
    }}
    h1 {{ font-size: 20px; margin: 0 0 8px; }}
    p {{ font-size: 14px; line-height: 1.5; margin: 0; opacity: 0.8; }}
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">{icon}</div>
    <h1>{heading}</h1>
    <p>{detail}</p>
  </div>
</body>
</html>"#
  )
}

fn render_fragment_bridge_page(nonce: &str) -> String {
  format!(
    r#"<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Antler — Completing sign-in</title>
  <style>
    :root {{ color-scheme: light dark; }}
    body {{
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: Canvas;
      color: CanvasText;
    }}
    .card {{
      max-width: 420px;
      margin: 24px;
      padding: 28px 32px;
      border-radius: 14px;
      border: 1px solid color-mix(in srgb, CanvasText 14%, transparent);
      text-align: center;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.08);
    }}
    .badge {{
      width: 44px;
      height: 44px;
      margin: 0 auto 14px;
      border-radius: 999px;
      display: grid;
      place-items: center;
      background: #2563eb;
      color: #fff;
      font-size: 22px;
      font-weight: 700;
    }}
    h1 {{ font-size: 20px; margin: 0 0 8px; }}
    p {{ font-size: 14px; line-height: 1.5; margin: 0; opacity: 0.8; }}
  </style>
</head>
<body>
  <div class="card">
    <div class="badge" id="badge">&hellip;</div>
    <h1 id="heading">Completing sign-in&hellip;</h1>
    <p id="detail">Returning credentials to Antler.</p>
  </div>
  <script>
    (function () {{
      var rawHash = window.location.hash ? window.location.hash.slice(1) : '';
      try {{ window.history.replaceState(null, '', '/oauth/callback'); }} catch (e) {{}}
      var badge = document.getElementById('badge');
      var heading = document.getElementById('heading');
      var detail = document.getElementById('detail');
      fetch('/oauth/complete?nonce={nonce}', {{
        method: 'POST',
        headers: {{ 'Content-Type': 'text/plain; charset=utf-8' }},
        body: rawHash
      }}).then(function (resp) {{
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        var params = new URLSearchParams(rawHash);
        if (params.get('error') || !params.get('access_token')) {{
          badge.style.background = '#dc2626';
          badge.textContent = '!';
          heading.textContent = 'Sign-in did not complete';
          detail.textContent = 'You can close this tab and return to Antler.';
        }} else {{
          badge.style.background = '#16a34a';
          badge.innerHTML = '&#10003;';
          heading.textContent = 'Signed in to Antler';
          detail.textContent = 'You can close this tab and return to Antler.';
        }}
      }}).catch(function () {{
        badge.style.background = '#dc2626';
        badge.textContent = '!';
        heading.textContent = 'Could not reach Antler';
        detail.textContent = 'Please return to Antler and try signing in again.';
      }});
    }})();
  </script>
</body>
</html>"#
  )
}

fn handle_client_connection(
  mut stream: TcpStream,
  expect_fragment: bool,
  nonce: &str,
  tx: &mpsc::Sender<CallbackOutcome>,
) {
  let Some(req) = read_http_request(&mut stream) else {
    return;
  };

  let (path, query) = match req.target.split_once('?') {
    Some((p, q)) => (p, q),
    None => (req.target.as_str(), ""),
  };

  if path == "/favicon.ico" {
    write_http_response(&mut stream, "204 No Content", "text/plain; charset=utf-8", "");
    return;
  }

  if req.method == "GET" && (path == "/oauth/callback" || path == "/") {
    if !query.is_empty() {
      let has_error = query
        .split('&')
        .any(|kv| kv.starts_with("error="));
      let html = if has_error {
        render_result_page(
          false,
          "Sign-in did not complete",
          "You can close this tab and return to Antler.",
        )
      } else {
        render_result_page(
          true,
          "Signed in to Antler",
          "You can close this tab and return to Antler.",
        )
      };
      write_http_response(&mut stream, "200 OK", "text/html; charset=utf-8", &html);
      let _ = tx.send(CallbackOutcome::Query(query.to_string()));
      return;
    }

    if expect_fragment {
      let html = render_fragment_bridge_page(nonce);
      write_http_response(&mut stream, "200 OK", "text/html; charset=utf-8", &html);
      return;
    }

    let html = render_result_page(
      false,
      "Missing authorization parameters",
      "Please return to Antler and try signing in again.",
    );
    write_http_response(&mut stream, "400 Bad Request", "text/html; charset=utf-8", &html);
    return;
  }

  if req.method == "POST" && path == "/oauth/complete" && expect_fragment {
    let valid_nonce = query
      .split('&')
      .find_map(|kv| kv.strip_prefix("nonce="))
      .map(|n| n == nonce)
      .unwrap_or(false);
    if !valid_nonce {
      write_http_response(&mut stream, "403 Forbidden", "text/plain; charset=utf-8", "Invalid nonce");
      return;
    }
    write_http_response(&mut stream, "200 OK", "text/plain; charset=utf-8", "ok");
    let _ = tx.send(CallbackOutcome::Fragment(req.body));
    return;
  }

  write_http_response(&mut stream, "404 Not Found", "text/plain; charset=utf-8", "Not found");
}

fn wait_for_loopback_callback(
  listeners: Vec<TcpListener>,
  expect_fragment: bool,
  nonce: String,
  cancel: Arc<AtomicBool>,
  timeout: Duration,
) -> Result<OAuthLoopbackResult, String> {
  let (tx, rx) = mpsc::channel::<CallbackOutcome>();
  let deadline = Instant::now() + timeout;

  loop {
    if cancel.load(Ordering::SeqCst) {
      return Err("OAuth sign-in was cancelled.".to_string());
    }
    if Instant::now() >= deadline {
      return Err("Timed out waiting for sign-in in your browser. Please try again.".to_string());
    }

    if let Ok(outcome) = rx.try_recv() {
      return Ok(match outcome {
        CallbackOutcome::Query(q) => OAuthLoopbackResult {
          query: Some(q),
          fragment: None,
        },
        CallbackOutcome::Fragment(f) => OAuthLoopbackResult {
          query: None,
          fragment: Some(f),
        },
      });
    }

    let mut accepted_any = false;
    for listener in &listeners {
      loop {
        match listener.accept() {
          Ok((stream, _addr)) => {
            accepted_any = true;
            let tx_clone = tx.clone();
            let nonce_clone = nonce.clone();
            std::thread::spawn(move || {
              handle_client_connection(stream, expect_fragment, &nonce_clone, &tx_clone);
            });
          }
          Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => break,
          Err(_) => break,
        }
      }
    }

    if !accepted_any {
      std::thread::sleep(Duration::from_millis(40));
    }
  }
}

#[tauri::command]
pub async fn oauth_loopback_login(
  app: tauri::AppHandle,
  auth_url: String,
  port: u16,
  expect_fragment: bool,
) -> Result<OAuthLoopbackResult, String> {
  validate_oauth_auth_url(&auth_url)?;

  // Cancel any earlier in-flight OAuth listener so port binding succeeds cleanly.
  let cancel = Arc::new(AtomicBool::new(false));
  {
    let mut guard = ACTIVE_CANCEL
      .lock()
      .map_err(|_| "OAuth state lock poisoned.".to_string())?;
    if let Some(prev) = guard.replace(cancel.clone()) {
      prev.store(true, Ordering::SeqCst);
    }
  }

  let cancel_for_task = cancel.clone();
  let result = tauri::async_runtime::spawn_blocking(move || {
    let listeners = bind_loopback_listeners(port)?;
    let nonce = generate_hex_nonce();

    if let Err(err) = open_url_in_system_browser(&auth_url) {
      return Err(err);
    }

    wait_for_loopback_callback(listeners, expect_fragment, nonce, cancel_for_task, OAUTH_TIMEOUT)
  })
  .await
  .map_err(|e| format!("OAuth task failed: {e}"))?;

  if let Ok(mut guard) = ACTIVE_CANCEL.lock() {
    if guard
      .as_ref()
      .map(|cur| Arc::ptr_eq(cur, &cancel))
      .unwrap_or(false)
    {
      *guard = None;
    }
  }

  if result.is_ok() {
    if let Some(window) = app.get_webview_window("main") {
      let _ = window.unminimize();
      let _ = window.set_focus();
    }
  }

  result
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn validates_allowed_urls() {
    assert!(validate_http_url("https://example.com/a?b=1&c=2").is_ok());
    assert!(validate_http_url("http://localhost:43821/oauth/callback").is_ok());
    assert!(validate_http_url("javascript:alert(1)").is_err());
    assert!(validate_http_url("file:///etc/passwd").is_err());
    assert!(validate_http_url("https://example.com/\r\nInjected").is_err());

    assert!(validate_oauth_auth_url("https://www.dropbox.com/oauth2/authorize?client_id=abc").is_ok());
    assert!(validate_oauth_auth_url("https://accounts.google.com/o/oauth2/v2/auth?client_id=abc").is_ok());
    assert!(validate_oauth_auth_url("https://evil.example/oauth2/authorize?client_id=abc").is_err());

    assert!(validate_oauth_token_url("https://api.dropboxapi.com/oauth2/token").is_ok());
    assert!(validate_oauth_token_url("https://oauth2.googleapis.com/token").is_ok());
    assert!(validate_oauth_token_url("https://oauth2.googleapis.com/revoke").is_ok());
    assert!(validate_oauth_token_url("https://evil.example/token").is_err());
  }

  #[test]
  fn loopback_captures_query_after_favicon() {
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    listener.set_nonblocking(true).unwrap();

    let cancel = Arc::new(AtomicBool::new(false));
    let cancel_clone = cancel.clone();
    let handle = std::thread::spawn(move || {
      wait_for_loopback_callback(
        vec![listener],
        false,
        "testnonce".to_string(),
        cancel_clone,
        Duration::from_secs(5),
      )
    });

    // Send /favicon.ico first; server should reply 204 and stay alive.
    {
      let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
      s.write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: localhost\r\n\r\n").unwrap();
      let mut resp = String::new();
      s.read_to_string(&mut resp).unwrap();
      assert!(resp.starts_with("HTTP/1.1 204 No Content"));
    }

    // Now send the actual OAuth callback with code and state.
    {
      let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
      s.write_all(b"GET /oauth/callback?code=mycode123&state=mystate HTTP/1.1\r\nHost: localhost\r\n\r\n")
        .unwrap();
      let mut resp = String::new();
      s.read_to_string(&mut resp).unwrap();
      assert!(resp.starts_with("HTTP/1.1 200 OK"));
      assert!(resp.contains("Signed in to Antler"));
    }

    let res = handle.join().unwrap().unwrap();
    assert_eq!(
      res,
      OAuthLoopbackResult {
        query: Some("code=mycode123&state=mystate".to_string()),
        fragment: None,
      }
    );
  }

  #[test]
  fn loopback_captures_fragment_with_nonce_validation() {
    let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
    let port = listener.local_addr().unwrap().port();
    listener.set_nonblocking(true).unwrap();

    let nonce = "abc123def456".to_string();
    let nonce_clone = nonce.clone();
    let cancel = Arc::new(AtomicBool::new(false));
    let handle = std::thread::spawn(move || {
      wait_for_loopback_callback(
        vec![listener],
        true,
        nonce_clone,
        cancel,
        Duration::from_secs(5),
      )
    });

    // Step 1: GET /oauth/callback returns bridge HTML containing nonce.
    {
      let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
      s.write_all(b"GET /oauth/callback HTTP/1.1\r\nHost: localhost\r\n\r\n").unwrap();
      let mut resp = String::new();
      s.read_to_string(&mut resp).unwrap();
      assert!(resp.starts_with("HTTP/1.1 200 OK"));
      assert!(resp.contains(&nonce));
    }

    // Step 2: Invalid nonce is rejected with 403.
    {
      let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
      let body = "access_token=bad";
      let req = format!(
        "POST /oauth/complete?nonce=wrong HTTP/1.1\r\nHost: localhost\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
      );
      s.write_all(req.as_bytes()).unwrap();
      let mut resp = String::new();
      s.read_to_string(&mut resp).unwrap();
      assert!(resp.starts_with("HTTP/1.1 403 Forbidden"));
    }

    // Step 3: Valid nonce posts fragment successfully.
    {
      let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
      let body = "access_token=tok999&expires_in=3599&state=xyz";
      let req = format!(
        "POST /oauth/complete?nonce={nonce} HTTP/1.1\r\nHost: localhost\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
      );
      s.write_all(req.as_bytes()).unwrap();
      let mut resp = String::new();
      s.read_to_string(&mut resp).unwrap();
      assert!(resp.starts_with("HTTP/1.1 200 OK"));
    }

    let res = handle.join().unwrap().unwrap();
    assert_eq!(
      res,
      OAuthLoopbackResult {
        query: None,
        fragment: Some("access_token=tok999&expires_in=3599&state=xyz".to_string()),
      }
    );
  }
}
