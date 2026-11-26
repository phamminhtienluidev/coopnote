//! Lõi nghiệp vụ của coopnote — **không** phụ thuộc Tauri, không GUI, không network.
//!
//! Nhờ vậy unit test chạy được ở mọi nơi (kể cả CI không có WebView2), và UI có thể
//! thay (React → native) mà lõi không đổi.

pub mod assets;
pub mod auth;
pub mod error;
pub mod git;
pub mod index;
pub mod markdown;
pub mod settings;
pub mod vault;

pub use error::{AppError, Result};
