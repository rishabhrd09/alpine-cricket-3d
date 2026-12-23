// A release build on Windows would otherwise open a console window behind the game.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    alpine_cricket_3d_lib::run();
}
