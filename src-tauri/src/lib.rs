// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

use tauri::Manager;

/// The label of the app's one window, as declared in tauri.conf.json.
const MAIN_WINDOW_LABEL: &str = "main";

/// Starts the app and opens its window.
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // The product name is defined once, as `productName` in tauri.conf.json.
            // The window title is read from it here, so the name is never repeated.
            let name = app.config().product_name.clone();
            if let (Some(window), Some(name)) = (app.get_webview_window(MAIN_WINDOW_LABEL), name) {
                window.set_title(&name)?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the app could not start");
}

#[cfg(test)]
mod tests {
    use super::MAIN_WINDOW_LABEL;

    /// The app sets the title of the window with this label when it starts.
    /// If the config stops declaring that window, the title is never set.
    #[test]
    fn the_config_declares_the_main_window() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("the config is JSON");

        let labels: Vec<&str> = config["app"]["windows"]
            .as_array()
            .expect("the config lists windows")
            .iter()
            .filter_map(|window| window["label"].as_str())
            .collect();

        assert_eq!(labels, [MAIN_WINDOW_LABEL]);
    }
}
