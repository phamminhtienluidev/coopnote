use std::fmt;

/// Lỗi trả về cho UI. Luôn serialize thành { code, message, hint } để UI
/// không phải đoán cách hiển thị.
#[derive(Debug)]
pub enum AppError {
    NoVault,
    Io(std::io::Error),
    InvalidPath(String),
    NotFound(String),
    Unsupported(String),
    Database(String),
    /// File đã bị sửa bên ngoài app trong lúc đang mở → không ghi đè.
    Conflict(String),
    /// Sai thông tin đăng nhập / token hết hiệu lực (backend trả 401).
    Auth(String),
    /// Backend chặn vì quá nhiều lần thử (429).
    RateLimited,
    /// Không kết nối được backend.
    Network(String),
    /// Dữ liệu gửi lên không hợp lệ (backend trả 400/422).
    InvalidInput(String),
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            AppError::NoVault => "no_vault",
            AppError::Io(_) => "io",
            AppError::InvalidPath(_) => "invalid_path",
            AppError::NotFound(_) => "not_found",
            AppError::Unsupported(_) => "unsupported",
            AppError::Database(_) => "db",
            AppError::Conflict(_) => "conflict",
            AppError::Auth(_) => "auth",
            AppError::RateLimited => "rate_limited",
            AppError::Network(_) => "network",
            AppError::InvalidInput(_) => "invalid_input",
        }
    }

    pub fn hint(&self) -> Option<&'static str> {
        match self {
            AppError::NoVault => Some("Mở một thư mục vault trước khi thao tác."),
            AppError::InvalidPath(_) => Some("Đường dẫn phải nằm trong vault, không dùng '..'."),
            AppError::Io(_) => Some("Kiểm tra quyền ghi và dung lượng ổ đĩa."),
            AppError::NotFound(_) => None,
            AppError::Unsupported(_) => None,
            AppError::Database(_) => Some("Index có thể bị hỏng — xoá và dựng lại."),
            AppError::Conflict(_) => Some(
                "File đã bị sửa bên ngoài app. Chọn Tải bản trên đĩa hoặc Ghi đè bằng bản của bạn.",
            ),
            AppError::Auth(_) => Some("Kiểm tra lại email/mật khẩu."),
            AppError::RateLimited => Some("Thử lại sau ít phút."),
            AppError::Network(_) => Some("Kiểm tra kết nối mạng tới server coopnote."),
            AppError::InvalidInput(_) => None,
        }
    }
}

impl fmt::Display for AppError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            AppError::NoVault => write!(f, "chưa mở vault"),
            AppError::Io(e) => write!(f, "lỗi I/O: {e}"),
            AppError::InvalidPath(p) => write!(f, "đường dẫn không hợp lệ: {p}"),
            AppError::NotFound(p) => write!(f, "không tìm thấy: {p}"),
            AppError::Unsupported(what) => write!(f, "chưa hỗ trợ: {what}"),
            AppError::Database(e) => write!(f, "lỗi database: {e}"),
            AppError::Conflict(p) => write!(f, "file đã bị sửa bên ngoài: {p}"),
            AppError::Auth(code) => write!(f, "đăng nhập thất bại: {code}"),
            AppError::RateLimited => write!(f, "quá nhiều lần thử, tạm khoá"),
            AppError::Network(e) => write!(f, "lỗi mạng: {e}"),
            AppError::InvalidInput(what) => write!(f, "dữ liệu không hợp lệ: {what}"),
        }
    }
}

impl std::error::Error for AppError {}

impl From<std::io::Error> for AppError {
    fn from(e: std::io::Error) -> Self {
        match e.kind() {
            std::io::ErrorKind::NotFound => AppError::NotFound(e.to_string()),
            _ => AppError::Io(e),
        }
    }
}

impl serde::Serialize for AppError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let mut st = s.serialize_struct("AppError", 3)?;
        st.serialize_field("code", self.code())?;
        st.serialize_field("message", &self.to_string())?;
        st.serialize_field("hint", &self.hint())?;
        st.end()
    }
}

pub type Result<T> = std::result::Result<T, AppError>;
