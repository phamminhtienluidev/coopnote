use crate::error::{AppError, Result};

/// Bọc nơi lưu token. ADR-005: token chỉ nằm trong OS keyring, không bao giờ
/// trong file config hay log. Trait này cho phép test chạy không cần keyring
/// (CI không có Credential Manager).
pub trait SecretStore: Send + Sync {
    fn set(&self, key: &str, secret: &str) -> Result<()>;
    fn get(&self, key: &str) -> Result<Option<String>>;
    fn delete(&self, key: &str) -> Result<()>;
}

#[derive(Default)]
pub struct MemoryStore {
    inner: std::sync::Mutex<std::collections::HashMap<String, String>>,
}

impl MemoryStore {
    pub fn new() -> Self {
        Self::default()
    }
}

impl SecretStore for MemoryStore {
    fn set(&self, key: &str, secret: &str) -> Result<()> {
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| AppError::Unsupported("secret store bị poison".into()))?;
        guard.insert(key.to_string(), secret.to_string());
        Ok(())
    }

    fn get(&self, key: &str) -> Result<Option<String>> {
        let guard = self
            .inner
            .lock()
            .map_err(|_| AppError::Unsupported("secret store bị poison".into()))?;
        Ok(guard.get(key).cloned())
    }

    fn delete(&self, key: &str) -> Result<()> {
        let mut guard = self
            .inner
            .lock()
            .map_err(|_| AppError::Unsupported("secret store bị poison".into()))?;
        guard.remove(key);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_set_get_delete() {
        let store = MemoryStore::new();
        assert!(store.get("github").expect("get empty").is_none());

        store.set("github", "ghu_secret").expect("set");
        assert_eq!(
            store.get("github").expect("get").as_deref(),
            Some("ghu_secret")
        );

        store.delete("github").expect("delete");
        assert!(store.get("github").expect("get after delete").is_none());
    }

    #[test]
    fn overwrites_existing_value() {
        let store = MemoryStore::new();
        store.set("k", "v1").expect("set 1");
        store.set("k", "v2").expect("set 2");
        assert_eq!(store.get("k").expect("get").as_deref(), Some("v2"));
    }
}
