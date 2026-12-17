use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::env;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::Emitter;

const DEFAULT_AI_TIMEOUT_SECS: u64 = 600;
const MIN_AI_TIMEOUT_SECS: u64 = 30;
const MAX_AI_TIMEOUT_SECS: u64 = 1800;

struct RunningAiProcess {
  pid: u32,
  cancelled: bool,
}

static ACTIVE_RUNS: OnceLock<Mutex<HashMap<String, RunningAiProcess>>> = OnceLock::new();
static LOGIN_SHELL_PATH: OnceLock<Option<String>> = OnceLock::new();

fn active_runs() -> &'static Mutex<HashMap<String, RunningAiProcess>> {
  ACTIVE_RUNS.get_or_init(|| Mutex::new(HashMap::new()))
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DetectedLocalAiCli {
  pub id: String,
  pub name: String,
  pub binary: String,
  pub path: Option<String>,
  pub available: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiPromptRequest {
  pub run_id: String,
  pub provider: String,
  pub binary_path: Option<String>,
  pub model: Option<String>,
  pub instruction: String,
  pub stdin_payload: String,
  pub cwd: Option<String>,
  #[serde(default)]
  pub web_access: bool,
  #[serde(default)]
  pub file_tools: bool,
  #[serde(default)]
  pub effort: Option<String>,
  #[serde(default)]
  pub timeout_secs: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiChunkEvent {
  pub run_id: String,
  pub chunk: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAiResponse {
  pub run_id: String,
  pub output: String,
  pub stderr: String,
  pub exit_code: i32,
  pub provider: String,
  pub binary_path: String,
}

fn home_dir() -> Option<PathBuf> {
  env::var_os("HOME")
    .or_else(|| env::var_os("USERPROFILE"))
    .map(PathBuf::from)
}

fn probe_login_shell_path() -> Option<String> {
  LOGIN_SHELL_PATH
    .get_or_init(|| {
      #[cfg(unix)]
      {
        let shell = env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".to_string());
        let output = Command::new(shell)
          .args(["-lc", "printf '%s' \"$PATH\""])
          .stdin(Stdio::null())
          .stderr(Stdio::null())
          .output()
          .ok()?;
        if output.status.success() {
          let val = String::from_utf8_lossy(&output.stdout).trim().to_string();
          if !val.is_empty() {
            return Some(val);
          }
        }
        None
      }
      #[cfg(not(unix))]
      {
        None
      }
    })
    .clone()
}

fn build_search_dirs() -> Vec<PathBuf> {
  let mut dirs: Vec<PathBuf> = Vec::new();
  let mut seen: HashSet<PathBuf> = HashSet::new();

  let mut push_dir = |p: PathBuf| {
    if !p.as_os_str().is_empty() && seen.insert(p.clone()) {
      dirs.push(p);
    }
  };

  // Prioritize common macOS/Unix user install locations first so GUI-launched bundles find local CLIs.
  if let Some(home) = home_dir() {
    push_dir(home.join(".local/bin"));
    push_dir(home.join(".antigravity/antigravity/bin"));
    push_dir(home.join(".claude/local"));
    push_dir(home.join(".npm-global/bin"));
    push_dir(home.join(".volta/bin"));
    push_dir(home.join(".bun/bin"));
    push_dir(home.join(".cargo/bin"));
    push_dir(home.join(".asdf/shims"));
    push_dir(home.join(".mise/shims"));
    push_dir(home.join("bin"));

    // Check NVM node versions (newest first) for npm-installed CLIs.
    let nvm_versions = home.join(".nvm/versions/node");
    if let Ok(entries) = fs::read_dir(&nvm_versions) {
      let mut version_dirs: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|entry| entry.path().join("bin")))
        .filter(|p| p.is_dir())
        .collect();
      version_dirs.sort();
      version_dirs.reverse();
      for d in version_dirs {
        push_dir(d);
      }
    }
  }

  #[cfg(target_os = "macos")]
  {
    push_dir(PathBuf::from("/opt/homebrew/bin"));
    push_dir(PathBuf::from("/usr/local/bin"));
    push_dir(PathBuf::from(
      "/Applications/Antigravity.app/Contents/Resources/app/bin",
    ));
  }

  #[cfg(all(unix, not(target_os = "macos")))]
  {
    push_dir(PathBuf::from("/usr/local/bin"));
    push_dir(PathBuf::from("/usr/bin"));
  }

  if let Some(shell_path) = probe_login_shell_path() {
    for p in env::split_paths(&shell_path) {
      push_dir(p);
    }
  }

  if let Some(proc_path) = env::var_os("PATH") {
    for p in env::split_paths(&proc_path) {
      push_dir(p);
    }
  }

  dirs
}

fn build_enriched_path_env() -> String {
  let dirs = build_search_dirs();
  env::join_paths(dirs)
    .map(|os| os.to_string_lossy().to_string())
    .unwrap_or_else(|_| env::var("PATH").unwrap_or_default())
}

fn is_executable_file(path: &Path) -> bool {
  let Ok(meta) = fs::metadata(path) else {
    return false;
  };
  if !meta.is_file() {
    return false;
  }
  #[cfg(unix)]
  {
    use std::os::unix::fs::PermissionsExt;
    (meta.permissions().mode() & 0o111) != 0
  }
  #[cfg(not(unix))]
  {
    true
  }
}

fn expand_tilde(raw: &str) -> PathBuf {
  let trimmed = raw.trim();
  if let Some(rest) = trimmed.strip_prefix("~/") {
    if let Some(home) = home_dir() {
      return home.join(rest);
    }
  }
  PathBuf::from(trimmed)
}

fn resolve_binary(binary_name: &str, custom_path: Option<&str>) -> Option<PathBuf> {
  if let Some(custom) = custom_path {
    let trimmed = custom.trim();
    if !trimmed.is_empty() {
      let expanded = expand_tilde(trimmed);
      if expanded.components().count() > 1 {
        if is_executable_file(&expanded) {
          return Some(expanded);
        }
        return None;
      }
      // Single bare command name provided in custom field: search PATH dirs.
      for dir in build_search_dirs() {
        let candidate = dir.join(trimmed);
        if is_executable_file(&candidate) {
          return Some(candidate);
        }
      }
      return None;
    }
  }

  let dirs = build_search_dirs();
  for dir in dirs {
    let candidate = dir.join(binary_name);
    if is_executable_file(&candidate) {
      return Some(candidate);
    }
    #[cfg(windows)]
    {
      for ext in ["exe", "cmd", "bat"] {
        let with_ext = dir.join(format!("{binary_name}.{ext}"));
        if is_executable_file(&with_ext) {
          return Some(with_ext);
        }
      }
    }
  }
  None
}

fn provider_default_binary(provider: &str) -> Option<(&'static str, &'static str)> {
  match provider {
    "claude" => Some(("Claude Code", "claude")),
    "antigravity" => Some(("Antigravity", "agy")),
    "copilot" => Some(("GitHub Copilot CLI", "copilot")),
    _ => None,
  }
}

fn normalize_effort(effort: Option<&str>) -> Option<&'static str> {
  match effort.map(|e| e.trim().to_ascii_lowercase()).as_deref() {
    Some("low") => Some("low"),
    Some("medium") => Some("medium"),
    Some("high") => Some("high"),
    Some("xhigh") => Some("xhigh"),
    Some("max") => Some("max"),
    _ => None,
  }
}

fn resolve_timeout(timeout_secs: Option<u64>) -> Duration {
  let secs = timeout_secs
    .unwrap_or(DEFAULT_AI_TIMEOUT_SECS)
    .clamp(MIN_AI_TIMEOUT_SECS, MAX_AI_TIMEOUT_SECS);
  Duration::from_secs(secs)
}

fn combine_prompt(instruction: &str, stdin_payload: &str) -> String {
  if stdin_payload.trim().is_empty() {
    instruction.to_string()
  } else {
    format!("{instruction}\n\n{stdin_payload}")
  }
}

fn build_provider_args(
  provider: &str,
  instruction: &str,
  stdin_payload: &str,
  model: Option<&str>,
  web_access: bool,
  file_tools: bool,
  effort: Option<&str>,
) -> (Vec<String>, bool) {
  let mut args: Vec<String> = Vec::new();
  let clean_model = model.map(str::trim).filter(|m| !m.is_empty());
  let clean_effort = normalize_effort(effort);
  let mut use_stdin = true;

  match provider {
    "claude" => {
      args.push("-p".to_string());
      args.push(instruction.to_string());
      args.push("--output-format".to_string());
      args.push("text".to_string());
      args.push("--no-session-persistence".to_string());
      let mut enabled_tools: Vec<&str> = Vec::new();
      if file_tools {
        enabled_tools.extend(["Read", "Edit", "Write", "Glob", "Grep"]);
      }
      if web_access {
        enabled_tools.extend(["WebSearch", "WebFetch"]);
      }
      if enabled_tools.is_empty() {
        args.push("--tools".to_string());
        args.push(String::new());
      } else {
        let joined = enabled_tools.join(",");
        args.push("--tools".to_string());
        args.push(joined.clone());
        args.push("--allowedTools".to_string());
        args.push(joined);
      }
      if let Some(m) = clean_model {
        args.push("--model".to_string());
        args.push(m.to_string());
      }
      if let Some(e) = clean_effort {
        let claude_effort = if e == "xhigh" { "high" } else { e };
        args.push("--effort".to_string());
        args.push(claude_effort.to_string());
      }
    }
    "antigravity" => {
      // Antigravity CLI (`agy`) ignores stdin in text print mode when -p is provided, so pass full prompt via -p.
      use_stdin = false;
      args.push("--output-format".to_string());
      args.push("text".to_string());

      let mut allow_rules: Vec<&str> = Vec::new();
      let mut deny_rules: Vec<&str> = Vec::new();
      if file_tools {
        args.push("--mode".to_string());
        args.push("accept-edits".to_string());
      } else {
        deny_rules.extend(["read_file(*)", "write_file(*)"]);
      }
      if web_access {
        allow_rules.push("read_url(*)");
      } else {
        deny_rules.extend(["read_url(*)", "execute_url(*)"]);
      }
      if !allow_rules.is_empty() || !deny_rules.is_empty() {
        let mut perms = serde_json::Map::new();
        if !allow_rules.is_empty() {
          perms.insert("allow".to_string(), serde_json::json!(allow_rules));
        }
        if !deny_rules.is_empty() {
          perms.insert("deny".to_string(), serde_json::json!(deny_rules));
        }
        let settings = serde_json::json!({ "permissions": perms });
        args.push("--settings".to_string());
        args.push(settings.to_string());
      }

      if let Some(m) = clean_model {
        args.push("--model".to_string());
        args.push(m.to_string());
      }
      if let Some(e) = clean_effort {
        let agy_effort = if e == "max" { "xhigh" } else { e };
        args.push("--effort".to_string());
        args.push(agy_effort.to_string());
      }
      args.push("-p".to_string());
      args.push(combine_prompt(instruction, stdin_payload));
    }
    "copilot" => {
      // GitHub Copilot CLI ignores stdin when -p is provided, so pass full prompt via -p with -s (silent).
      use_stdin = false;
      args.push("-s".to_string());
      if file_tools {
        args.push("--allow-tool".to_string());
        args.push("read".to_string());
        args.push("--allow-tool".to_string());
        args.push("write".to_string());
      } else {
        args.push("--deny-tool".to_string());
        args.push("read".to_string());
        args.push("--deny-tool".to_string());
        args.push("write".to_string());
      }
      if web_access {
        args.push("--allow-all-urls".to_string());
      } else {
        args.push("--deny-tool".to_string());
        args.push("url".to_string());
      }
      if let Some(m) = clean_model {
        args.push("--model".to_string());
        args.push(m.to_string());
      }
      if let Some(e) = clean_effort {
        args.push("--effort".to_string());
        args.push(e.to_string());
      }
      args.push("-p".to_string());
      args.push(combine_prompt(instruction, stdin_payload));
    }
    _ => {
      // Custom CLI: pass -p <instruction> and pipe context via stdin.
      args.push("-p".to_string());
      args.push(instruction.to_string());
      if let Some(m) = clean_model {
        args.push("--model".to_string());
        args.push(m.to_string());
      }
    }
  }

  (args, use_stdin)
}

fn strip_ansi_codes(input: &str) -> String {
  let bytes = input.as_bytes();
  let mut out = String::with_capacity(input.len());
  let mut i = 0;
  while i < bytes.len() {
    if bytes[i] == 0x1b && i + 1 < bytes.len() {
      match bytes[i + 1] {
        b'[' => {
          // CSI sequence: ESC [ ... final byte 0x40..=0x7E
          i += 2;
          while i < bytes.len() && !(0x40..=0x7e).contains(&bytes[i]) {
            i += 1;
          }
          if i < bytes.len() {
            i += 1;
          }
          continue;
        }
        b']' => {
          // OSC sequence: ESC ] ... BEL or ESC \
          i += 2;
          while i < bytes.len() {
            if bytes[i] == 0x07 {
              i += 1;
              break;
            }
            if bytes[i] == 0x1b && i + 1 < bytes.len() && bytes[i + 1] == b'\\' {
              i += 2;
              break;
            }
            i += 1;
          }
          continue;
        }
        _ => {}
      }
    }
    // Copy valid UTF-8 char
    if let Some(ch) = input[i..].chars().next() {
      out.push(ch);
      i += ch.len_utf8();
    } else {
      i += 1;
    }
  }
  out
}

fn terminate_pid(pid: u32) {
  #[cfg(unix)]
  {
    let _ = Command::new("kill")
      .args(["-TERM", &pid.to_string()])
      .stdin(Stdio::null())
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .status();
  }
  #[cfg(windows)]
  {
    let _ = Command::new("taskkill")
      .args(["/PID", &pid.to_string(), "/T", "/F"])
      .stdin(Stdio::null())
      .stdout(Stdio::null())
      .stderr(Stdio::null())
      .status();
  }
}

#[tauri::command]
pub async fn detect_local_ai_clis(
  custom_paths: Option<HashMap<String, String>>,
) -> Result<Vec<DetectedLocalAiCli>, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let overrides = custom_paths.unwrap_or_default();
    let providers = ["claude", "antigravity", "copilot"];
    let mut results = Vec::with_capacity(providers.len() + 1);

    for id in providers {
      let (name, binary) = provider_default_binary(id).unwrap();
      let custom = overrides.get(id).map(String::as_str);
      let resolved = resolve_binary(binary, custom);
      results.push(DetectedLocalAiCli {
        id: id.to_string(),
        name: name.to_string(),
        binary: binary.to_string(),
        available: resolved.is_some(),
        path: resolved.map(|p| p.to_string_lossy().to_string()),
      });
    }

    if let Some(custom_bin) = overrides.get("custom").map(|s| s.trim()).filter(|s| !s.is_empty()) {
      let resolved = resolve_binary(custom_bin, Some(custom_bin));
      results.push(DetectedLocalAiCli {
        id: "custom".to_string(),
        name: "Custom CLI".to_string(),
        binary: custom_bin.to_string(),
        available: resolved.is_some(),
        path: resolved.map(|p| p.to_string_lossy().to_string()),
      });
    }

    results
  })
  .await
  .map_err(|e| format!("Failed to detect local AI CLIs: {e}"))
}

#[tauri::command]
pub fn cancel_local_ai_run(run_id: String) -> Result<(), String> {
  let pid_to_kill = {
    let mut map = active_runs()
      .lock()
      .map_err(|_| "Local AI state lock poisoned.".to_string())?;
    if let Some(entry) = map.get_mut(&run_id) {
      entry.cancelled = true;
      Some(entry.pid)
    } else {
      None
    }
  };
  if let Some(pid) = pid_to_kill {
    terminate_pid(pid);
  }
  Ok(())
}

#[tauri::command]
pub async fn run_local_ai_prompt(
  app: tauri::AppHandle,
  request: LocalAiPromptRequest,
) -> Result<LocalAiResponse, String> {
  tauri::async_runtime::spawn_blocking(move || {
    let provider = request.provider.trim().to_string();
    let resolved_path = if provider == "custom" {
      let custom = request
        .binary_path
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Please set a Custom CLI binary path in Settings → Local AI.".to_string())?;
      resolve_binary(custom, Some(custom))
        .ok_or_else(|| format!("Custom AI CLI not found or not executable: {custom}"))?
    } else {
      let (label, default_bin) = provider_default_binary(&provider)
        .ok_or_else(|| format!("Unsupported local AI provider: {provider}"))?;
      resolve_binary(default_bin, request.binary_path.as_deref()).ok_or_else(|| {
        format!(
          "{label} (`{default_bin}`) was not found on your system. Install it or set its full path in Settings → Local AI."
        )
      })?
    };

    let (args, use_stdin) = build_provider_args(
      &provider,
      &request.instruction,
      &request.stdin_payload,
      request.model.as_deref(),
      request.web_access,
      request.file_tools,
      request.effort.as_deref(),
    );
    let ai_timeout = resolve_timeout(request.timeout_secs);
    let enriched_path = build_enriched_path_env();

    let mut cmd = Command::new(&resolved_path);
    cmd
      .args(&args)
      .env("PATH", &enriched_path)
      .env("NO_COLOR", "1")
      .env("TERM", "dumb")
      .env_remove("CLAUDECODE")
      .stdin(if use_stdin { Stdio::piped() } else { Stdio::null() })
      .stdout(Stdio::piped())
      .stderr(Stdio::piped());

    if let Some(cwd) = request.cwd.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
      let p = Path::new(cwd);
      if p.is_dir() {
        cmd.current_dir(p);
      }
    } else if let Some(home) = home_dir() {
      if home.is_dir() {
        cmd.current_dir(home);
      }
    }

    let mut child = cmd.spawn().map_err(|e| {
      format!(
        "Failed to start {}: {e}",
        resolved_path.to_string_lossy()
      )
    })?;
    let pid = child.id();

    if let Ok(mut map) = active_runs().lock() {
      map.insert(
        request.run_id.clone(),
        RunningAiProcess {
          pid,
          cancelled: false,
        },
      );
    }

    // Write stdin payload in a background thread so large payloads never deadlock stdout/stderr.
    let stdin_payload = request.stdin_payload;
    let stdin_handle = child.stdin.take().map(|mut stdin| {
      std::thread::spawn(move || {
        let _ = stdin.write_all(stdin_payload.as_bytes());
        let _ = stdin.flush();
      })
    });

    // Collect stderr in parallel.
    let stderr_handle = child.stderr.take().map(|mut stderr| {
      std::thread::spawn(move || {
        let mut buf = Vec::new();
        let _ = stderr.read_to_end(&mut buf);
        String::from_utf8_lossy(&buf).to_string()
      })
    });

    // Stream stdout chunks to the frontend as they arrive.
    let stdout_acc = Arc::new(Mutex::new(String::new()));
    let stdout_acc_clone = stdout_acc.clone();
    let app_clone = app.clone();
    let run_id_clone = request.run_id.clone();
    let stdout_handle = child.stdout.take().map(|mut stdout| {
      std::thread::spawn(move || {
        let mut raw = [0u8; 1024];
        let mut pending = Vec::<u8>::new();
        loop {
          match stdout.read(&mut raw) {
            Ok(0) => break,
            Ok(n) => {
              pending.extend_from_slice(&raw[..n]);
              // Emit only valid UTF-8 prefix, keeping incomplete trailing bytes for next read.
              let valid_len = match std::str::from_utf8(&pending) {
                Ok(_) => pending.len(),
                Err(e) => e.valid_up_to(),
              };
              if valid_len > 0 {
                let text = String::from_utf8_lossy(&pending[..valid_len]).to_string();
                let clean = strip_ansi_codes(&text);
                pending.drain(..valid_len);
                if !clean.is_empty() {
                  if let Ok(mut guard) = stdout_acc_clone.lock() {
                    guard.push_str(&clean);
                  }
                  let _ = app_clone.emit(
                    "local-ai-chunk",
                    LocalAiChunkEvent {
                      run_id: run_id_clone.clone(),
                      chunk: clean,
                    },
                  );
                }
              }
            }
            Err(_) => break,
          }
        }
        if !pending.is_empty() {
          let tail = strip_ansi_codes(&String::from_utf8_lossy(&pending));
          if !tail.is_empty() {
            if let Ok(mut guard) = stdout_acc_clone.lock() {
              guard.push_str(&tail);
            }
            let _ = app_clone.emit(
              "local-ai-chunk",
              LocalAiChunkEvent {
                run_id: run_id_clone.clone(),
                chunk: tail,
              },
            );
          }
        }
      })
    });

    // Wait for exit with timeout.
    let start = Instant::now();
    let mut timed_out = false;
    let status = loop {
      match child.try_wait() {
        Ok(Some(st)) => break Some(st),
        Ok(None) => {
          if start.elapsed() >= ai_timeout {
            timed_out = true;
            let _ = child.kill();
            let _ = child.wait();
            break None;
          }
          std::thread::sleep(Duration::from_millis(50));
        }
        Err(_) => break None,
      }
    };

    if let Some(h) = stdin_handle {
      let _ = h.join();
    }
    if let Some(h) = stdout_handle {
      let _ = h.join();
    }
    let stderr_text = stderr_handle
      .and_then(|h| h.join().ok())
      .map(|s| strip_ansi_codes(&s))
      .unwrap_or_default();

    let was_cancelled = active_runs()
      .lock()
      .ok()
      .and_then(|mut map| map.remove(&request.run_id))
      .map(|entry| entry.cancelled)
      .unwrap_or(false);

    if was_cancelled {
      return Err("AI request was cancelled.".to_string());
    }
    if timed_out {
      return Err(format!(
        "Local AI CLI timed out after {} seconds.",
        ai_timeout.as_secs()
      ));
    }

    let output = stdout_acc
      .lock()
      .map(|g| g.clone())
      .unwrap_or_default();
    let exit_code = status.and_then(|s| s.code()).unwrap_or(-1);

    if exit_code != 0 && output.trim().is_empty() {
      let detail = stderr_text.trim();
      return Err(if detail.is_empty() {
        format!("Local AI CLI exited with code {exit_code}.")
      } else {
        format!("Local AI CLI error (exit {exit_code}): {detail}")
      });
    }

    Ok(LocalAiResponse {
      run_id: request.run_id,
      output,
      stderr: stderr_text,
      exit_code,
      provider,
      binary_path: resolved_path.to_string_lossy().to_string(),
    })
  })
  .await
  .map_err(|e| format!("Local AI task failed: {e}"))?
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn builds_expected_provider_args() {
    let (claude, claude_stdin) = build_provider_args(
      "claude",
      "Summarize",
      "ctx",
      Some("sonnet"),
      false,
      false,
      None,
    );
    assert!(claude_stdin);
    assert_eq!(
      claude,
      vec![
        "-p",
        "Summarize",
        "--output-format",
        "text",
        "--no-session-persistence",
        "--tools",
        "",
        "--model",
        "sonnet",
      ]
    );

    let (claude_web, claude_web_stdin) = build_provider_args(
      "claude",
      "Research",
      "ctx",
      Some("opus"),
      true,
      false,
      Some("high"),
    );
    assert!(claude_web_stdin);
    assert_eq!(
      claude_web,
      vec![
        "-p",
        "Research",
        "--output-format",
        "text",
        "--no-session-persistence",
        "--tools",
        "WebSearch,WebFetch",
        "--allowedTools",
        "WebSearch,WebFetch",
        "--model",
        "opus",
        "--effort",
        "high",
      ]
    );

    let (claude_all, _) = build_provider_args(
      "claude",
      "Edit notes",
      "ctx",
      None,
      true,
      true,
      None,
    );
    assert_eq!(
      claude_all,
      vec![
        "-p",
        "Edit notes",
        "--output-format",
        "text",
        "--no-session-persistence",
        "--tools",
        "Read,Edit,Write,Glob,Grep,WebSearch,WebFetch",
        "--allowedTools",
        "Read,Edit,Write,Glob,Grep,WebSearch,WebFetch",
      ]
    );

    let (claude_files, _) = build_provider_args(
      "claude",
      "Read vault",
      "ctx",
      None,
      false,
      true,
      None,
    );
    assert_eq!(
      claude_files,
      vec![
        "-p",
        "Read vault",
        "--output-format",
        "text",
        "--no-session-persistence",
        "--tools",
        "Read,Edit,Write,Glob,Grep",
        "--allowedTools",
        "Read,Edit,Write,Glob,Grep",
      ]
    );

    let (agy, agy_stdin) = build_provider_args(
      "antigravity",
      "Summarize",
      "ctx",
      None,
      true,
      true,
      Some("high"),
    );
    assert!(!agy_stdin);
    assert_eq!(
      agy,
      vec![
        "--output-format",
        "text",
        "--mode",
        "accept-edits",
        "--settings",
        r#"{"permissions":{"allow":["read_url(*)"]}}"#,
        "--effort",
        "high",
        "-p",
        "Summarize\n\nctx",
      ]
    );

    let (agy_no_tools, agy_no_tools_stdin) = build_provider_args(
      "antigravity",
      "Summarize",
      "   ",
      Some("gemini-4-neon"),
      false,
      false,
      Some("max"),
    );
    assert!(!agy_no_tools_stdin);
    assert_eq!(
      agy_no_tools,
      vec![
        "--output-format",
        "text",
        "--settings",
        r#"{"permissions":{"deny":["read_file(*)","write_file(*)","read_url(*)","execute_url(*)"]}}"#,
        "--model",
        "gemini-4-neon",
        "--effort",
        "xhigh",
        "-p",
        "Summarize",
      ]
    );

    let (copilot_denied, copilot_denied_stdin) = build_provider_args(
      "copilot",
      "Summarize",
      "Note body",
      Some("gpt-5"),
      false,
      false,
      None,
    );
    assert!(!copilot_denied_stdin);
    assert_eq!(
      copilot_denied,
      vec![
        "-s",
        "--deny-tool",
        "read",
        "--deny-tool",
        "write",
        "--deny-tool",
        "url",
        "--model",
        "gpt-5",
        "-p",
        "Summarize\n\nNote body",
      ]
    );

    let (copilot_allowed, copilot_allowed_stdin) = build_provider_args(
      "copilot",
      "Research",
      "Note body",
      Some("claude-sonnet-4.5"),
      true,
      true,
      Some("xhigh"),
    );
    assert!(!copilot_allowed_stdin);
    assert_eq!(
      copilot_allowed,
      vec![
        "-s",
        "--allow-tool",
        "read",
        "--allow-tool",
        "write",
        "--allow-all-urls",
        "--model",
        "claude-sonnet-4.5",
        "--effort",
        "xhigh",
        "-p",
        "Research\n\nNote body",
      ]
    );
  }

  #[test]
  fn clamps_timeout_values() {
    assert_eq!(resolve_timeout(None), Duration::from_secs(600));
    assert_eq!(resolve_timeout(Some(5)), Duration::from_secs(30));
    assert_eq!(resolve_timeout(Some(300)), Duration::from_secs(300));
    assert_eq!(resolve_timeout(Some(9999)), Duration::from_secs(1800));
  }

  #[test]
  fn strips_ansi_escape_sequences() {
    let raw = "\x1b[32mHello\x1b[0m \x1b]0;title\x07world!";
    assert_eq!(strip_ansi_codes(raw), "Hello world!");
  }
}
