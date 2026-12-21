// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

use tauri::Manager;

/// Starts the app and opens its window.
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // The product name is defined once, as `productName` in tauri.conf.json.
            // The window title is read from it here, so the name is never repeated.
            let name = app.config().product_name.clone();
            if let (Some(window), Some(name)) = (app.get_webview_window("main"), name) {
                window.set_title(&name)?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the app could not start");
}
