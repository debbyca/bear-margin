mod local_ai;
mod oauth;

use tauri::menu::{Menu, MenuItemBuilder, MenuItemKind, PredefinedMenuItem};
use tauri::Emitter;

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
      local_ai::detect_local_ai_clis,
      local_ai::run_local_ai_prompt,
      local_ai::cancel_local_ai_run,
    ])
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }

      // Preserve default native menu (including Copy/Paste/Undo/Select All) and add Find items to Edit
      if let Ok(menu) = Menu::default(app.handle()) {
        if let Ok(items) = menu.items() {
          for item in items {
            if let MenuItemKind::Submenu(edit_submenu) = item {
              if edit_submenu.text().map(|t| t == "Edit").unwrap_or(false) {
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
      if id == "in-note-find" || id == "in-note-find-next" || id == "in-note-find-prev" {
        let _ = app_handle.emit(id, ());
      }
    })
    .run(tauri::generate_context!())
    .expect("error while building tauri application");
}
