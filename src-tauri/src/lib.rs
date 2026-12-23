//! Desktop shell for Alpine Cricket 3D: one window that shows the web build, a fullscreen switch and a folder for saved
//! games. Everything else is the game itself, the same files a browser gets.
//!
//! `tauri.conf.json` cannot hold comments, so the reasons behind its less obvious lines are kept here.
//!
//! * `create: false`: the window is built in [`run`], which adds what the file has no words for.
//! * `useHttpsScheme`: Windows serves the page from `https://tauri.localhost`, a secure context, which `getUserMedia`
//!   insists on. It is also the origin that settings are stored under, so changing it later would lose them.
//! * `browserAcceleratorKeys`: without it F5 would reload the page in the middle of an over and Ctrl+F open a search box.
//! * `additionalBrowserArgs` replaces the web view's own arguments on Windows, so the first two are those defaults over
//!   again. The third asks for the discrete graphics card in laptops that have two.
//! * `csp`: `wasm-unsafe-eval`, `blob:` scripts and the two https hosts belong to the pose tracker behind webcam batting.
//!   It ships with the desktop builds; the hosts are only a fallback for a build made without it.
//! * `dangerousDisableAssetCspModification` for `style-src`: Tauri would add a nonce, and with a nonce present browsers
//!   ignore `unsafe-inline`, which the scoreboard needs for its inline styles. Scripts keep their nonces and hashes.
//! * `withGlobalTauri`: the page reaches the commands below through `window.__TAURI__.core.invoke`, with no package to
//!   install. What it may call is decided by `capabilities/default.json`, not by this.
//! * `signingIdentity: "-"`: an ad-hoc signature, so that builds made without a certificate still carry the camera
//!   entitlement. The `APPLE_SIGNING_IDENTITY` variable overrides it.
//! * `wix.upgradeCode` ties later installers to earlier ones. It must never change.

mod profiles;

use tauri::{
    webview::{PermissionKind, PermissionResponse, WebviewWindowBuilder},
    Url, WebviewWindow,
};

/// F11 everywhere and Ctrl+Cmd+F on macOS. The keys are caught in the page, ahead of the game, because that is the one
/// place where every platform's web view delivers them.
const FULLSCREEN_KEYS: &str = r#"
addEventListener('keydown', (event) => {
  const macShortcut = event.metaKey && event.ctrlKey && event.key.toLowerCase() === 'f';
  if (event.key !== 'F11' && !macShortcut) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  if (event.repeat) return;
  if (document.fullscreenElement) document.exitFullscreen();
  else window.__TAURI__.core.invoke('toggle_fullscreen').catch(console.error);
}, true);
"#;

pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            profiles::save_profile,
            profiles::load_profile,
            toggle_fullscreen
        ])
        .setup(|app| {
            let window = app.config().app.windows[0].clone();
            WebviewWindowBuilder::from_config(app.handle(), &window)?
                .initialization_script(FULLSCREEN_KEYS)
                .on_navigation(is_game)
                .on_permission_request(|_, kind| answer(kind))
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the game window could not be opened");
}

/// Switches the window in or out of fullscreen and returns the new state.
#[tauri::command(async)]
fn toggle_fullscreen(window: WebviewWindow) -> tauri::Result<bool> {
    let fullscreen = !window.is_fullscreen()?;
    window.set_fullscreen(fullscreen)?;
    Ok(fullscreen)
}

/// The window has no address bar and no back button: a link that replaced the game would leave the player stranded.
fn is_game(url: &Url) -> bool {
    let host = url.host_str();
    url.scheme() == "tauri"
        || host == Some("tauri.localhost")
        || (cfg!(dev) && host == Some("localhost"))
}

/// The game asks for the camera itself, on a screen that explains why, and macOS and Windows keep their own switch for it,
/// so a third question from the web view would only be noise. Whatever the game has no use for is refused.
fn answer(kind: PermissionKind) -> PermissionResponse {
    match kind {
        PermissionKind::Camera | PermissionKind::Autoplay | PermissionKind::PointerLock => {
            PermissionResponse::Allow
        }
        _ => PermissionResponse::Deny,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_game_may_fill_the_window() {
        let allowed = |url: &str| is_game(&Url::parse(url).unwrap());
        assert!(allowed("tauri://localhost/index.html"));
        assert!(allowed("https://tauri.localhost/"));
        assert!(!allowed("https://example.com/"));
        assert!(!allowed("https://tauri.localhost.example.com/"));
        assert!(!allowed("file:///etc/passwd"));
    }

    #[test]
    fn the_camera_is_the_only_sensor_granted() {
        let granted = |kind| matches!(answer(kind), PermissionResponse::Allow);
        assert!(granted(PermissionKind::Camera));
        assert!(!granted(PermissionKind::Microphone));
        assert!(!granted(PermissionKind::Geolocation));
        assert!(!granted(PermissionKind::DisplayCapture));
    }
}
