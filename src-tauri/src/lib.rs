mod local_ai;
mod local_folder;
mod oauth;

#[cfg(not(target_os = "windows"))]
use tauri::menu::{Menu, MenuItemBuilder, MenuItemKind, PredefinedMenuItem};
use tauri::Emitter;

fn read_system_clipboard_plain_text() -> Option<String> {
  #[cfg(target_os = "macos")]
  {
    let output = std::process::Command::new("/usr/bin/pbpaste")
      .arg("-Prefer")
      .arg("txt")
      .env("LANG", "en_US.UTF-8")
      .env("LC_ALL", "en_US.UTF-8")
      .output()
      .ok()?;
    if output.status.success() {
      return Some(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    return None;
  }

  #[cfg(target_os = "windows")]
  {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let output = std::process::Command::new("powershell")
      .args(["-NoProfile", "-Command", "Get-Clipboard -Raw"])
      .creation_flags(CREATE_NO_WINDOW)
      .output()
      .ok()?;
    if output.status.success() {
      return Some(String::from_utf8_lossy(&output.stdout).into_owned());
    }
    return None;
  }

  #[cfg(all(unix, not(target_os = "macos")))]
  {
    for (cmd, args) in [
      ("wl-paste", &["--no-newline"][..]),
      ("xclip", &["-o", "-selection", "clipboard"][..]),
      ("xsel", &["--clipboard", "--output"][..]),
    ] {
      if let Ok(output) = std::process::Command::new(cmd).args(args).output() {
        if output.status.success() {
          return Some(String::from_utf8_lossy(&output.stdout).into_owned());
        }
      }
    }
    return None;
  }
}

#[tauri::command]
fn read_clipboard_plain_text() -> Option<String> {
  read_system_clipboard_plain_text()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_dialog::init())
    .plugin(tauri_plugin_fs::init())
    .invoke_handler(tauri::generate_handler![
      oauth::open_external_url,
      oauth::oauth_loopback_login,
      oauth::cancel_oauth_loopback,
      oauth::oauth_post_form,
      oauth::fetch_ical_feed,
      local_ai::detect_local_ai_clis,
      local_ai::run_local_ai_prompt,
      local_ai::cancel_local_ai_run,
      local_folder::remember_local_folder,
      local_folder::restore_remembered_local_folder,
      local_folder::clear_remembered_local_folder,
      local_folder::reveal_in_file_explorer,
      read_clipboard_plain_text,
    ])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      // Preserve the default native menu on macOS/Linux, where it provides
      // standard application menus. Windows uses a menu-free application window.
      #[cfg(not(target_os = "windows"))]
      if let Ok(menu) = Menu::default(app.handle()) {
        if let Ok(items) = menu.items() {
          #[cfg(target_os = "macos")]
          if let Some(MenuItemKind::Submenu(app_submenu)) = items.first() {
            let settings_item = MenuItemBuilder::with_id("open-settings", "Settings…")
              .accelerator("CmdOrCtrl+,")
              .build(app.handle())?;
            let settings_sep = PredefinedMenuItem::separator(app.handle())?;
            let item_count = app_submenu.items().map(|v| v.len()).unwrap_or(0);
            if item_count >= 2 {
              let _ = app_submenu.insert(&settings_item, 2);
              let _ = app_submenu.insert(&settings_sep, 3);
            } else {
              let _ = app_submenu.append_items(&[&settings_item, &settings_sep]);
            }
          }

          for item in items {
            if let MenuItemKind::Submenu(edit_submenu) = item {
              if edit_submenu.text().map(|t| t == "Edit").unwrap_or(false) {
                let paste_plain_item =
                  MenuItemBuilder::with_id("paste-plain-text", "Paste Without Formatting")
                    .accelerator("CmdOrCtrl+Shift+V")
                    .build(app.handle())?;
                let mut inserted_paste_plain = false;
                if let Ok(edit_items) = edit_submenu.items() {
                  for (idx, sub_item) in edit_items.iter().enumerate() {
                    let is_paste = match sub_item {
                      MenuItemKind::Predefined(p) => {
                        p.text().map(|t| t == "Paste").unwrap_or(false)
                      }
                      MenuItemKind::MenuItem(m) => {
                        m.text().map(|t| t == "Paste").unwrap_or(false)
                      }
                      _ => false,
                    };
                    if is_paste {
                      if edit_submenu.insert(&paste_plain_item, idx + 1).is_ok() {
                        inserted_paste_plain = true;
                      }
                      break;
                    }
                  }
                }
                if !inserted_paste_plain {
                  let _ = edit_submenu.append(&paste_plain_item);
                }

                let sep = PredefinedMenuItem::separator(app.handle())?;
                let find_item = MenuItemBuilder::with_id("in-note-find", "Find…")
                  .accelerator("CmdOrCtrl+F")
                  .build(app.handle())?;
                let find_next = MenuItemBuilder::with_id("in-note-find-next", "Find Next")
                  .accelerator("CmdOrCtrl+G")
                  .build(app.handle())?;
                let find_prev = MenuItemBuilder::with_id("in-note-find-prev", "Find Previous")
                  .accelerator("CmdOrCtrl+Shift+G")
                  .build(app.handle())?;
                let _ = edit_submenu.append_items(&[&sep, &find_item, &find_next, &find_prev]);

                #[cfg(not(target_os = "macos"))]
                {
                  let settings_sep = PredefinedMenuItem::separator(app.handle())?;
                  let settings_item = MenuItemBuilder::with_id("open-settings", "Settings…")
                    .accelerator("CmdOrCtrl+,")
                    .build(app.handle())?;
                  let _ = edit_submenu.append_items(&[&settings_sep, &settings_item]);
                }
                break;
              }
            }
          }
        }
        let _ = app.set_menu(menu);
      }

      Ok(())
    })
    .on_menu_event(|app_handle, event| {
      let id = event.id().as_ref();
      if id == "paste-plain-text" {
        let handle = app_handle.clone();
        std::thread::spawn(move || {
          if let Some(text) = read_system_clipboard_plain_text() {
            let _ = handle.emit("paste-plain-text", text);
          }
        });
      } else if id == "in-note-find" || id == "in-note-find-next" || id == "in-note-find-prev" || id == "open-settings" {
        let _ = app_handle.emit(id, ());
      }
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
