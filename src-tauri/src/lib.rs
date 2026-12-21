// Copyright (C) 2026 Joshua Walderbach
// SPDX-License-Identifier: GPL-3.0-or-later
// Additional terms under GPL version 3 section 7(b) apply. See NOTICE.

use tauri::Manager;

/// The label of the app's one window, as declared in tauri.conf.json.
const MAIN_WINDOW_LABEL: &str = "main";

/// The title for the app's window: the product name from the one definition.
fn window_title(config: &tauri::Config) -> Option<&str> {
    config.product_name.as_deref()
}

/// Starts the app and opens its window.
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // The product name is defined once, as `productName` in tauri.conf.json.
            // The window title is read from it here, so the name is never repeated.
            let title = window_title(app.config()).map(str::to_owned);
            if let (Some(window), Some(title)) = (app.get_webview_window(MAIN_WINDOW_LABEL), title)
            {
                window.set_title(&title)?;
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the app could not start");
}

#[cfg(test)]
mod tests {
    use super::{window_title, MAIN_WINDOW_LABEL};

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

    /// The window title is the product name from the one definition.
    #[test]
    fn the_window_title_is_the_product_name() {
        let raw = include_str!("../tauri.conf.json");
        let json: serde_json::Value = serde_json::from_str(raw).expect("the config is JSON");
        let config: tauri::Config = serde_json::from_str(raw).expect("the config is valid");

        let name = json["productName"]
            .as_str()
            .expect("the config has a product name");

        assert!(!name.trim().is_empty());
        assert_eq!(window_title(&config), Some(name));
    }

    /// The config must not carry its own window title, which would be a second
    /// copy of the name.
    #[test]
    fn the_config_does_not_repeat_the_name_as_a_window_title() {
        let config: tauri::Config =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("the config is valid");

        for window in &config.app.windows {
            assert_eq!(window.title, "", "window {}", window.label);
        }
    }
}
